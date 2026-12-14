// Experimental Rogue Echo 2.0 countdown adapter. The app snapshot is the
// source of truth; the remote only accepts key presses, with no ACK/state.
// Keep this separate from the existing stopwatch command derivation.
import { RogueTimerCommand, rogueTimerNumpadCode, type RogueTimerCommandCode } from '@boardsesh/ble-protocol/rogue-timer';
import { isLiveSessionTimerSnapshot, type SessionTimerSnapshot } from './snapshot';

type CountdownSnapshot = Exclude<SessionTimerSnapshot, { status: 'off' }> & { targetSeconds: number };
export type RogueCountdownCommand =
  | { kind: 'countdown'; deadlineMs: number }
  | { kind: 'countdownHold'; seconds: number };

export function hasRogueCountdown(snapshot: SessionTimerSnapshot | null): snapshot is CountdownSnapshot {
  return snapshot !== null && snapshot.status !== 'off' && snapshot.targetSeconds !== null;
}

function countdownState(snapshot: CountdownSnapshot): RogueCountdownCommand {
  const target = snapshot.targetSeconds;
  if (snapshot.status === 'paused') {
    return { kind: 'countdownHold', seconds: Math.max(0, target - snapshot.frozenElapsedSeconds) };
  }
  if (snapshot.status === 'waiting') {
    return { kind: 'countdownHold', seconds: target };
  }
  if (isLiveSessionTimerSnapshot(snapshot) && snapshot.deadlineMs !== null) {
    return { kind: 'countdown', deadlineMs: snapshot.deadlineMs };
  }
  return { kind: 'countdownHold', seconds: target };
}

// Compare the actual display state, not the tick's origin. A fresh crew
// deadline is just as valid as a local one. Reconnect also restores the
// current deadline instead of restarting a full rest.
export function deriveRogueCountdownCommand(
  prev: SessionTimerSnapshot | null,
  next: SessionTimerSnapshot,
): RogueCountdownCommand | null {
  if (!hasRogueCountdown(next)) return null;
  const command = countdownState(next);
  if (!hasRogueCountdown(prev)) return command;
  const previous = countdownState(prev);
  if (command.kind === 'countdown' && previous.kind === 'countdown' &&
      command.deadlineMs === previous.deadlineMs) return null;
  if (command.kind === 'countdownHold' && previous.kind === 'countdownHold' &&
      command.seconds === previous.seconds) return null;
  return command;
}

// Echo 2.0 Quick Start Guide, page 2: DOWN, SET, MMSS, SET, START/STOP.
// https://assets.roguefitness.com/image/upload/v1740757326/Rogue_Echo_Timer_2.0_Quick_Start_Guide_aeiin3.pdf
// +10 preparation countdown must be disabled manually on original hardware;
// it is a blind toggle and cannot safely be inferred from BLE.
// EXIT before programming is intended to leave the prior mode/setup.
// Actual BLE mode transitions and the warm-up toggle need hardware QA.
export const ROGUE_COUNTDOWN_PREFIX: readonly RogueTimerCommandCode[] = [
  RogueTimerCommand.EXIT, RogueTimerCommand.ARROW_DOWN, RogueTimerCommand.SET,
];
export function rogueCountdownValue(command: RogueCountdownCommand, nowMs: number, leadMs: number): number {
  const seconds = command.kind === 'countdown'
    ? Math.ceil((command.deadlineMs - nowMs - leadMs) / 1000)
    : Math.ceil(command.seconds);
  return Math.max(0, Math.min(99 * 60 + 59, seconds));
}
export function rogueCountdownSuffix(seconds: number, start: boolean): RogueTimerCommandCode[] {
  const value = Math.max(0, Math.min(5999, Math.floor(seconds)));
  const digits = String(Math.floor(value / 60)).padStart(2, '0') +
    String(value % 60).padStart(2, '0');
  return [
    ...Array.from(digits, (digit) => rogueTimerNumpadCode(Number(digit))),
    RogueTimerCommand.SET,
    ...(start && value > 0 ? [RogueTimerCommand.OK] : []),
  ];
}
