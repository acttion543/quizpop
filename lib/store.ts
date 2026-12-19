import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Room } from "./types";
import { assertActive, GameError, submitAnswer } from "./engine";
import { answerRoundId, mergeAnswerRecords, type AnswerRecord } from "./answer-records";
import { applyRoomMutations, RoomMutationBatcher } from "./room-mutation-batcher";

export function isConfigured() {
  return !!(
    process.env.FIREBASE_PROJECT_ID &&
    ((process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) ||
      process.env.FIRESTORE_EMULATOR_HOST ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS)
  );
}
export function database() {
  if (!isConfigured())
    throw new GameError(
      "ยังไม่ได้เชื่อม Firebase — ทดลองเล่นคนเดียวก่อนได้ หรือตั้งค่าตาม README",
      503,
    );
  if (!getApps().length)
    initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID,
      ...(process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY
        ? { credential: cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
          }) }
        : {}),
    });
  return getFirestore();
}
const roomRef = (pin: string) => database().collection("quizpopRooms").doc(pin);
const needsAnswers = (room: Room) => room.answerStorage === "separate" && room.phase !== "lobby";
// Scope by room generation as PINs can be reused after expired room deletion.
const submissionsCollection = (room: Room) => roomRef(room.pin).collection("rounds")
  .doc(answerRoundId(room)).collection("submissions");

export async function readRoom(pin: string): Promise<Room | null> {
  const doc = await roomRef(pin).get();
  return doc.exists ? doc.data() as Room : null;
}
export async function hydrateRoom(room: Room): Promise<Room> {
  if (!needsAnswers(room)) return room;
  const records = await submissionsCollection(room).get();
  return mergeAnswerRecords(room, records.docs.map((doc) => doc.data()));
}
export async function createRoom(room: Room) {
  try {
    await roomRef(room.pin).create({ ...room, deleteAfter: new Date(room.expiresAt) });
  } catch (error) {
    if ((error as { code?: number }).code === 6) return false;
    throw error;
  }
  return true;
}

const mutations = new RoomMutationBatcher(async (pin, operations) =>
  database().runTransaction(async (tx) => {
    const ref = roomRef(pin);
    const snap = await tx.get(ref);
    let room = snap.exists ? snap.data() as Room : null;
    if (room && needsAnswers(room)) {
      const records = await tx.get(submissionsCollection(room));
      room = mergeAnswerRecords(room, records.docs.map((doc) => doc.data()));
    }
    const applied = applyRoomMutations(room, operations);
    if (applied.changed && applied.room)
      tx.set(ref, { ...applied.room, deleteAfter: new Date(applied.room.expiresAt) });
    return applied.outcomes;
  }),
);
export function mutateRoom<T>(pin: string, fn: (room: Room | null) => T) {
  return mutations.enqueue(pin, fn);
}

/** Only this player's immutable submission is written; no shared score counter. */
export async function submitRoomAnswer(pin: string, playerId: string, choice: unknown, index: unknown) {
  return database().runTransaction(async (tx) => {
    const ref = roomRef(pin);
    const snap = await tx.get(ref);
    const room = snap.exists ? snap.data() as Room : null;
    assertActive(room, Date.now());
    if (!Object.hasOwn(room.players, playerId))
      throw new GameError("กรุณาเข้าร่วมห้องก่อน", 403);
    if (room.answerStorage !== "separate") {
      submitAnswer(room, playerId, choice, index, Date.now());
      room.revision = (room.revision || 0) + 1;
      tx.set(ref, { ...room, deleteAfter: new Date(room.expiresAt) });
      return { room };
    }
    if (!Number.isInteger(index) || index !== room.index)
      throw new GameError("คำถามเปลี่ยนแล้ว กรุณาลองอีกครั้ง", 409);
    const answerRef = submissionsCollection(room)
      .doc(Buffer.from(playerId).toString("base64url"));
    const existing = await tx.get(answerRef);
    if (existing.exists) throw new GameError("คุณตอบข้อนี้แล้ว", 409);
    // Engine validates phase, deadline, choice and server-calculated points.
    submitAnswer(room, playerId, choice, index, Date.now());
    const answer: AnswerRecord = {
      ...room.answers[String(index)][playerId], playerId, index: index as number,
    };
    tx.create(answerRef, { ...answer, deleteAfter: new Date(room.expiresAt) });
    return { answer: { index: answer.index, choice: answer.choice } };
  });
}

type Watcher = { next: (room: Room | null) => void; error: (error: Error) => void };
type SharedWatch = { listeners: Set<Watcher>; latest?: Room | null; stop: () => void };
const watches = new Map<string, SharedWatch>();

/** One metadata/query listener per room per instance, shared by authenticated SSE clients. */
export function watchRoom(pin: string, next: Watcher["next"], error: Watcher["error"]) {
  let shared = watches.get(pin);
  if (!shared) {
    const listeners = new Set<Watcher>();
    const state: SharedWatch = { listeners, stop: () => {} };
    watches.set(pin, state);
    shared = state;
    let metadata: Room | null = null;
    let records: unknown[] = [];
    let queryRound: string | null = null, ready = false, generation = 0;
    let stopAnswers: (() => void) | undefined;
    const fail = (cause: Error) => { for (const listener of [...listeners]) listener.error(cause); };
    const emit = () => {
      if (metadata && needsAnswers(metadata) && !ready) return;
      state.latest = metadata ? mergeAnswerRecords(metadata, records) : null;
      for (const listener of [...listeners]) listener.next(state.latest);
    };
    const stopMetadata = roomRef(pin).onSnapshot((doc) => {
      metadata = doc.exists ? doc.data() as Room : null;
      const round = metadata && needsAnswers(metadata) ? answerRoundId(metadata) : null;
      if (round !== queryRound) {
        generation++;
        stopAnswers?.(); stopAnswers = undefined;
        records = []; ready = round === null; queryRound = round;
        state.latest = undefined;
        if (round !== null) {
          const current = generation;
          stopAnswers = submissionsCollection(metadata!).onSnapshot((answers) => {
            if (current !== generation) return;
            records = answers.docs.map((answer) => answer.data());
            ready = true; emit();
          }, fail);
        }
      } else if (round === null) ready = true;
      emit();
    }, fail);
    state.stop = () => { generation++; stopMetadata(); stopAnswers?.(); };
  }
  const watcher = { next, error };
  shared.listeners.add(watcher);
  if (shared.latest !== undefined) next(shared.latest);
  return () => {
    shared!.listeners.delete(watcher);
    if (!shared!.listeners.size) { shared!.stop(); watches.delete(pin); }
  };
}
export async function rateLimit(key: string, limit: number, windowMs: number) {
  const db = database();
  await db.runTransaction(async (tx) => {
    const ref = db.collection("quizpopLimits").doc(key);
    const snap = await tx.get(ref);
    const old = snap.data(), now = Date.now();
    const current = old && old.resetAt > now ? old : { count: 0, resetAt: now + windowMs };
    if (current.count >= limit)
      throw new GameError("ทำรายการบ่อยเกินไป ลองใหม่ภายหลังนะ", 429);
    tx.set(ref, {
      count: current.count + 1, resetAt: current.resetAt,
      deleteAfter: new Date(current.resetAt),
    });
  });
}
