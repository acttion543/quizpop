import type { PublicRoom } from "./types";
export function applyAnswerReceipt(
  current: PublicRoom | null,
  receipt: { pin: string; index: number; playerId: string | null; choice: number; serverNow: number },
): PublicRoom | null {
  if (!current || current.pin !== receipt.pin || current.index !== receipt.index ||
      current.playerId !== receipt.playerId || current.hasAnswered || current.phase === "lobby")
    return null;
  return { ...current, hasAnswered: true, myChoice: receipt.choice,
    serverNow: Math.max(current.serverNow, receipt.serverNow) };
}
const phaseOrder = { lobby: 0, question: 1, reveal: 2, finished: 3 };
export function shouldAcceptSnapshot(
  next: PublicRoom,
  previous: PublicRoom | null,
) {
  if (!previous || next.pin !== previous.pin) return true;
  const nextRevision = next.revision || 0,
    previousRevision = previous.revision || 0;
  if (nextRevision < previousRevision) return false;
  if (previous.phase === "finished" && next.phase !== "finished") return false;
  if (next.index !== previous.index) return next.index > previous.index;
  // Separate submission writes do not bump the room metadata revision.
  if (next.answered < previous.answered) return false;
  if (previous.hasAnswered && (!next.hasAnswered || next.myChoice !== previous.myChoice)) return false;
  if (phaseOrder[next.phase] !== phaseOrder[previous.phase])
    return phaseOrder[next.phase] > phaseOrder[previous.phase];
  if (nextRevision > previousRevision) return true;
  return next.serverNow >= previous.serverNow;
}
