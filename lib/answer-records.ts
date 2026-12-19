import type { Answer, Room } from "./types";

/** Different room generations must never reuse a submission path. */
export function answerRoundId(room: Pick<Room, "createdAt" | "index">) {
  return String(room.createdAt) + "-" + room.index;
}

export type AnswerRecord = Answer & {
  playerId: string;
  index: number;
};

function validRecord(value: unknown): value is AnswerRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Partial<AnswerRecord>;
  return (
    typeof record.playerId === "string" &&
    record.playerId.length > 0 &&
    Number.isInteger(record.index) &&
    (record.index as number) >= 0 &&
    Number.isInteger(record.choice) &&
    (record.choice as number) >= 0 &&
    (record.choice as number) <= 3 &&
    Number.isInteger(record.points) &&
    (record.points as number) >= 0 &&
    (record.points as number) <= 1000 &&
    typeof record.correct === "boolean" &&
    typeof record.at === "number" &&
    Number.isFinite(record.at) &&
    record.at >= 0
  );
}

/**
 * Materialize immutable current-round submissions without double-counting scores.
 * Metadata writers must persist the answer map and accumulated scores together.
 * Earlier rounds are finalized before the room index advances.
 */
export function mergeAnswerRecords(room: Room, records: readonly unknown[]): Room {
  const merged = structuredClone(room);
  if (room.answerStorage !== "separate" || room.phase === "lobby" || !Array.isArray(records))
    return merged;

  const key = String(room.index);
  let answers = merged.answers[key];
  for (const value of records) {
    if (
      !validRecord(value) ||
      value.index !== room.index ||
      !Object.hasOwn(merged.players, value.playerId) ||
      (answers && Object.hasOwn(answers, value.playerId))
    ) continue;

    if (!answers) answers = merged.answers[key] = {};
    const { choice, points, correct, at } = value;
    // defineProperty also handles valid, own UID keys such as "__proto__" safely.
    Object.defineProperty(answers, value.playerId, {
      value: { choice, points, correct, at },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    merged.players[value.playerId].score += points;
  }

  const playerIds = Object.keys(merged.players);
  if (
    merged.phase === "question" &&
    playerIds.length > 0 &&
    answers &&
    playerIds.every((id) => Object.hasOwn(answers, id))
  ) merged.phase = "reveal";
  return merged;
}
