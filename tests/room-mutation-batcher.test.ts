import test from "node:test";
import assert from "node:assert/strict";
import { applyRoomMutations, RoomMutationBatcher } from "../lib/room-mutation-batcher";
import { addPlayer, advance } from "../lib/engine";
import type { Room } from "../lib/types";
const fixture = (): Room => ({
  pin: "123456", title: "Test", hostHash: "", phase: "lobby", index: 0, startedAt: 0,
  createdAt: 0, expiresAt: 999999, players: {}, answers: {},
  questions: [{ text: "Q", options: ["A", "B", "C", "D"], correct: 0, seconds: 20 }],
});
test("50 simultaneous joins share a commit, retain all players, and enforce capacity", async () => {
  let room = fixture(), commits = 0;
  const batcher = new RoomMutationBatcher(async (_, mutations) => {
    commits++;
    const applied = applyRoomMutations(room, mutations);
    room = applied.room!;
    return applied.outcomes;
  });
  await Promise.all(Array.from({length: 50}, (_, i) =>
    batcher.enqueue("123456", (r) => addPlayer(r!, String(i), "", "Player " + i, "A", 1))));
  assert.equal(commits, 1);
  assert.equal(Object.keys(room.players).length, 50);
  assert.equal(room.revision, 50);
  await assert.rejects(batcher.enqueue("123456", (r) => addPlayer(r!, "extra", "", "Extra", "A", 1)));
  assert.equal(Object.keys(room.players).length, 50);
});
test("a failed mutation rolls back its own changes while other mutations commit", () => {
  const room = fixture();
  const applied = applyRoomMutations(room, [
    (r) => { r!.title = "Should roll back"; throw new Error("Rejected"); },
    (r) => addPlayer(r!, "a", "", "Alice", "A", 1),
  ]);
  assert.equal(applied.outcomes[0].ok, false);
  assert.equal(applied.outcomes[1].ok, true);
  assert.equal(applied.room!.title, "Test");
  assert.equal(applied.room!.revision, 1);
  assert.deepEqual(room, fixture());
});
test("join and host start retain order, rejecting a subsequent late join", () => {
  const result = applyRoomMutations(fixture(), [
    (r) => addPlayer(r!, "a", "", "Alice", "A", 1),
    (r) => advance(r!, 2),
    (r) => addPlayer(r!, "b", "", "Bob", "A", 3),
  ]);
  assert.deepEqual(result.outcomes.map((o) => o.ok), [true, true, false]);
  assert.equal(result.room!.phase, "question");
  assert.equal(Object.keys(result.room!.players).length, 1);
});
test("callers wait for commit and all reject if the transaction fails", async () => {
  let rejectCommit!: (reason: Error) => void;
  const batcher = new RoomMutationBatcher(() => new Promise((_, reject) => { rejectCommit = reject; }), 0);
  let settled = false;
  const first = batcher.enqueue("123456", () => 1).finally(() => { settled = true; });
  const second = batcher.enqueue("123456", () => 2);
  const done = Promise.allSettled([first, second]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(settled, false);
  rejectCommit(new Error("Commit failed"));
  const outcomes = await done;
  assert.ok(outcomes.every((o) => o.status === "rejected"));
});
