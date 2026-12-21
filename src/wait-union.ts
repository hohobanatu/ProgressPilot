import { invalid } from './errors.js';
import { isRecord } from './validate.js';

export interface WaitIntervalInput {
  startMs: number | null;
  endMs: number | null;
  openUntilNowMs?: boolean;
}

export type WaitUnknownReason =
  | 'missing_start'
  | 'missing_end'
  | 'ambiguous_end'
  | 'missing_elapsed';

export interface WaitUnionOutput {
  schema: 'pp@1-wait-union@1';
  waitingMs: number | 'unknown';
  activeMs: number | 'unknown';
  knownWaitingMs: number;
  unknownReasons: WaitUnknownReason[];
  intervals: Array<{ startMs: number; endMs: number }>;
}

export interface WaitUnionInput {
  nowMs: number;
  elapsedMs?: number;
  intervals: WaitIntervalInput[];
}

function checkTimestamp(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
  );
}

/** Computes the union of independent wait intervals and marks unknown time explicitly. */
export function unionWaitIntervals(input: unknown): WaitUnionOutput {
  if (!isRecord(input)) invalid();
  const keys = Object.keys(input);
  for (const key of keys) {
    if (!['nowMs', 'elapsedMs', 'intervals'].includes(key)) invalid();
  }
  if (!keys.includes('nowMs') || !keys.includes('intervals')) invalid();
  const nowMs = input.nowMs;
  if (typeof nowMs !== 'number' || !Number.isSafeInteger(nowMs) || nowMs < 0) invalid();
  const elapsedMs = input.elapsedMs;
  if (
    elapsedMs !== undefined &&
    (typeof elapsedMs !== 'number' || !Number.isSafeInteger(elapsedMs) || elapsedMs < 0)
  ) {
    invalid();
  }
  if (!Array.isArray(input.intervals) || input.intervals.length > 100000) invalid();

  const unknownReasons = new Set<WaitUnknownReason>();
  let timeUnknown = false;
  if (elapsedMs === undefined) unknownReasons.add('missing_elapsed');
  const known: Array<{ startMs: number; endMs: number }> = [];

  for (const raw of input.intervals) {
    if (!isRecord(raw)) invalid();
    const intervalKeys = Object.keys(raw);
    for (const key of intervalKeys) {
      if (!['startMs', 'endMs', 'openUntilNowMs'].includes(key)) invalid();
    }
    if (!intervalKeys.includes('startMs') || !intervalKeys.includes('endMs')) invalid();
    const startMs = raw.startMs;
    const endMs = raw.endMs;
    const openValue = raw.openUntilNowMs;
    if (!checkTimestamp(startMs) || !checkTimestamp(endMs)) invalid();
    if (openValue !== undefined && typeof openValue !== 'boolean') invalid();
    const openUntilNowMs = openValue === true;

    if (startMs === null) {
      unknownReasons.add('missing_start');
      timeUnknown = true;
      continue;
    }
    if (openUntilNowMs && endMs !== null) {
      unknownReasons.add('ambiguous_end');
      timeUnknown = true;
      continue;
    }
    let resolvedEnd: number;
    if (openUntilNowMs) {
      resolvedEnd = nowMs;
    } else if (endMs === null) {
      unknownReasons.add('missing_end');
      timeUnknown = true;
      continue;
    } else {
      resolvedEnd = endMs;
    }
    if (startMs > nowMs || resolvedEnd < startMs || resolvedEnd > nowMs) invalid();
    known.push({ startMs, endMs: resolvedEnd });
  }

  known.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: Array<{ startMs: number; endMs: number }> = [];
  for (const interval of known) {
    const last = merged.at(-1);
    if (last !== undefined && interval.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, interval.endMs);
    } else {
      merged.push({ ...interval });
    }
  }
  const knownWaitingMs = merged.reduce(
    (total, interval) => total + interval.endMs - interval.startMs,
    0,
  );
  if (elapsedMs !== undefined && !timeUnknown && elapsedMs < knownWaitingMs) invalid();

  return {
    schema: 'pp@1-wait-union@1',
    waitingMs: timeUnknown ? 'unknown' : knownWaitingMs,
    activeMs:
      !timeUnknown && elapsedMs !== undefined ? elapsedMs - knownWaitingMs : 'unknown',
    knownWaitingMs,
    unknownReasons: [...unknownReasons].sort(),
    intervals: merged,
  };
}
