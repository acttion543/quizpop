import test from "node:test";
import assert from "node:assert/strict";
import { answerRoundId, mergeAnswerRecords, type AnswerRecord } from "../lib/answer-records";
import { publicRoom } from "../lib/engine";
import type { Room } from "../lib/types";

function fixture(): Room {
  return {
    pin: "123456",
    title: "Separate submissions",
    hostHash: "private-host",
    answerStorage: "separate",
    questions: [
      { text: "First", options: ["A", "B", "C", "D"], correct: 1, seconds: 20 },
      { text: "Second", options: ["A", "B", "C", "D"], correct: 1, seconds: 20 },
    ],
    phase: "question",
    index: 0,
    startedAt: 1000,
    createdAt: 0,
    expiresAt: 999999,
    players: {
      a: { id: "a", name: "Alice", avatar: "A", keyHash: "private-a", score: 1000, joinedAt: 0 },
      b: { id: "b", name: "Bob", avatar: "B", keyHash: "private-b", score: 500, joinedAt: 0 },
    },
    answers: {},
  };
}
function record(playerId = "a", overrides: Partial<AnswerRecord> = {}): AnswerRecord {
  return { playerId, index: 0, choice: 1, correct: true, points: 900, at: 5000, ...overrides };
}

test("merge materializes a submission into a clone without mutating the room or record", () => {
  const room = fixture(), entry = record();
  const before = structuredClone(room), entryBefore = structuredClone(entry);
  const merged = mergeAnswerRecords(room, [entry]);
  assert.notEqual(merged, room);
  assert.deepEqual(room, before);
  assert.deepEqual(entry, entryBefore);
  assert.deepEqual(merged.answers["0"].a, { choice: 1, correct: true, points: 900, at: 5000 });
  assert.equal(merged.players.a.score, 1900);
  assert.equal(merged.phase, "question");
});

test("repeated records and repeated materialization count a participant's answer only once", () => {
  const first = mergeAnswerRecords(fixture(), [record(), record()]);
  const repeated = mergeAnswerRecords(first, [record(), record("a", { points: 999, choice: 2 })]);
  assert.deepEqual(repeated, first);
  assert.equal(repeated.players.a.score, 1900);
});

test("scores and correctness remain private until every participant has answered", () => {
  const merged = mergeAnswerRecords(fixture(), [record()]);
  const visible = publicRoom(merged, false, "a", 6000);
  assert.equal(visible.phase, "question");
  assert.equal(visible.question?.correct, undefined);
  assert.equal(visible.myChoice, 1);
  assert.equal(visible.hasAnswered, true);
  assert.equal(visible.myAnswer, null);
  assert.equal(visible.players.find((p) => p.id === "a")?.score, 1000);
  assert.equal(visible.players.find((p) => p.id === "b")?.score, 500);
  assert.deepEqual(visible.distribution, [0, 0, 0, 0]);
});

test("the last distinct participant reveals the current question with scores exactly once", () => {
  const merged = mergeAnswerRecords(fixture(), [
    record(),
    record("b", { choice: 0, correct: false, points: 0 }),
  ]);
  assert.equal(merged.phase, "reveal");
  const visible = publicRoom(merged, false, "a", 6000);
  assert.equal(visible.answered, 2);
  assert.equal(visible.question?.correct, 1);
  assert.equal(visible.players.find((p) => p.id === "a")?.score, 1900);
  assert.equal(visible.players.find((p) => p.id === "b")?.score, 500);
  assert.deepEqual(visible.distribution, [1, 1, 0, 0]);
});

test("only the current round is merged and earlier finalized answers are unchanged", () => {
  const room = fixture();
  room.index = 1;
  room.answers["0"] = { a: { choice: 1, correct: true, points: 800, at: 2000 } };
  const before = structuredClone(room);
  const merged = mergeAnswerRecords(room, [
    record("a"), record("b", { index: 2 }), record("a", { index: 1, at: 30000 }),
  ]);
  assert.deepEqual(merged.answers["0"], before.answers["0"]);
  assert.equal(merged.players.a.score, 1900);
  assert.equal(merged.players.b.score, 500);
  assert.equal(merged.index, 1);
  assert.deepEqual(room, before);
});

test("answers already persisted with metadata are not added to accumulated scores again", () => {
  const room = fixture();
  room.answers["0"] = { a: { choice: 1, correct: true, points: 900, at: 5000 } };
  room.players.a.score = 1900;
  const merged = mergeAnswerRecords(room, [record(), record("b", { points: 850 })]);
  assert.equal(merged.players.a.score, 1900);
  assert.equal(merged.players.b.score, 1350);
  assert.equal(merged.phase, "reveal");
  assert.deepEqual(mergeAnswerRecords(merged, [record(), record("b", { points: 850 })]), merged);
});

test("invalid records and unknown or prototype-inherited player IDs are ignored", () => {
  const room = fixture();
  const invalid: unknown[] = [
    null, undefined, true, 17, "record", [],
    record("outsider"), record("__proto__"), record("constructor"),
    record("a", { index: -1 }), record("a", { index: 1 }),
    record("a", { choice: -1 }), record("a", { choice: 4 }), record("a", { choice: 1.5 }),
    record("a", { points: -1 }), record("a", { points: 1001 }),
    record("a", { points: .5 }), record("a", { points: NaN }), record("a", { points: Infinity }),
    record("a", { at: NaN }), record("a", { at: Infinity }), record("a", { at: -1 }),
    { ...record(), playerId: 17 }, { ...record(), index: "0" },
    { ...record(), correct: "true" }, { ...record(), at: "5000" },
  ];
  assert.deepEqual(mergeAnswerRecords(room, invalid), room);
});

test("legacy rooms and lobby metadata remain unchanged", () => {
  const legacy = fixture();
  delete legacy.answerStorage;
  assert.deepEqual(mergeAnswerRecords(legacy, [record(), record("b")]), legacy);
  const lobby = fixture();
  lobby.phase = "lobby";
  assert.deepEqual(mergeAnswerRecords(lobby, [record(), record("b")]), lobby);
});

test("reveal and finished phases accept unmaterialized current records without regressing phase", () => {
  for (const phase of ["reveal", "finished"] as const) {
    const room = fixture();
    room.phase = phase;
    const merged = mergeAnswerRecords(room, [record()]);
    assert.equal(merged.phase, phase);
    assert.equal(merged.index, room.index);
    assert.equal(merged.players.a.score, 1900);
    assert.deepEqual(mergeAnswerRecords(merged, [record()]), merged);
  }
});

test("empty rooms and unknown preexisting answer keys do not trigger an early reveal", () => {
  const empty = fixture();
  empty.players = {};
  assert.equal(mergeAnswerRecords(empty, []).phase, "question");
  const room = fixture();
  room.answers["0"] = { outsider: { choice: 1, correct: true, points: 900, at: 5000 } };
  assert.equal(mergeAnswerRecords(room, [record()]).phase, "question");
});

test("submission paths separate questions and recreated rooms with the same PIN", () => {
  const room = fixture();
  assert.notEqual(answerRoundId(room), answerRoundId({ ...room, index: 1 }));
  assert.notEqual(answerRoundId(room), answerRoundId({ ...room, createdAt: 5000 }));
  assert.equal(answerRoundId(room), answerRoundId(structuredClone(room)));
});
