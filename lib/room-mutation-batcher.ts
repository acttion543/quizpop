import type { Room } from "./types";

export type RoomMutation = (room: Room | null) => unknown;
export type MutationOutcome = { ok: true; value: unknown } | { ok: false; error: unknown };

export function applyRoomMutations(initial: Room | null, mutations: readonly RoomMutation[]) {
  let room = structuredClone(initial), changed = false;
  const outcomes: MutationOutcome[] = [];
  for (const mutate of mutations) {
    const candidate = structuredClone(room);
    try {
      const value = mutate(candidate);
      if (candidate) {
        candidate.revision = (candidate.revision || 0) + 1;
        changed = true;
      }
      room = candidate;
      outcomes.push({ ok: true, value });
    } catch (error) {
      outcomes.push({ ok: false, error });
    }
  }
  return { room, changed, outcomes };
}

type Job = { mutate: RoomMutation; resolve: (value: unknown) => void; reject: (error: unknown) => void };
type Queue = { jobs: Job[]; running: boolean; timer?: ReturnType<typeof setTimeout> };

/** Coalesces local metadata writes. Firestore still arbitrates across instances. */
export class RoomMutationBatcher {
  private queues = new Map<string, Queue>();
  constructor(
    private commit: (pin: string, mutations: RoomMutation[]) => Promise<MutationOutcome[]>,
    private delayMs = 12,
  ) {}
  enqueue<T>(pin: string, mutate: (room: Room | null) => T): Promise<T> {
    let queue = this.queues.get(pin);
    if (!queue) {
      queue = { jobs: [], running: false };
      this.queues.set(pin, queue);
    }
    const current = queue;
    const promise = new Promise<T>((resolve, reject) => current.jobs.push({
      mutate, resolve: (value) => resolve(value as T), reject,
    }));
    if (!current.running && !current.timer) this.schedule(pin, current);
    return promise;
  }
  private schedule(pin: string, queue: Queue) {
    queue.timer = setTimeout(() => { queue.timer = undefined; void this.flush(pin, queue); }, this.delayMs);
  }
  private async flush(pin: string, queue: Queue) {
    queue.running = true;
    const jobs = queue.jobs.splice(0, 100);
    try {
      const outcomes = await this.commit(pin, jobs.map((job) => job.mutate));
      if (outcomes.length !== jobs.length) throw new Error("Mutation batch result mismatch");
      outcomes.forEach((outcome, index) => {
        if (outcome.ok) jobs[index].resolve(outcome.value);
        else jobs[index].reject(outcome.error);
      });
    } catch (error) {
      jobs.forEach((job) => job.reject(error));
    } finally {
      queue.running = false;
      if (queue.jobs.length) this.schedule(pin, queue);
      else this.queues.delete(pin);
    }
  }
}
