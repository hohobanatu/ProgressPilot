import { invalid } from './errors.js';
import type { PpEvent, PpInput } from './types.js';

const BAD_ID_CHAR = /[^A-Za-z0-9_.:-]/;

const EVENT_KEYS: Record<string, readonly string[]> = {
  wait_start: ['t', 'kind', 'id', 'reason'],
  wait_end: ['t', 'kind', 'id'],
  read: ['t', 'kind', 'file', 'rev', 'lo', 'hi'],
  search: ['t', 'kind', 'topic', 'novel'],
  poll: ['t', 'kind', 'job', 'state'],
  progress: ['t', 'kind'],
  change: ['t', 'kind', 'artifact', 'rev'],
  verify: ['t', 'kind', 'artifact', 'rev', 'check', 'pass'],
  claim: ['t', 'kind', 'artifact', 'rev', 'check', 'pass'],
  compact: ['t', 'kind'],
  finish: ['t', 'kind'],
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function checkKeys(obj: Record<string, unknown>, expected: readonly string[]): void {
  const keys = Object.keys(obj);
  if (keys.length !== expected.length) invalid();
  for (const key of keys) {
    if (!expected.includes(key)) invalid();
  }
}

export function checkIdentifier(value: unknown): string {
  if (typeof value !== 'string') invalid();
  if (value.length < 1 || value.length > 96) invalid();
  if (BAD_ID_CHAR.test(value)) invalid();
  return value;
}

function checkTimestamp(value: unknown, nowMs: number, prevT: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) invalid();
  if (value < 0 || value > nowMs || value < prevT) invalid();
  return value;
}

function checkLine(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) invalid();
  if (value < 1 || value > 10000000) invalid();
  return value;
}

function checkBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') invalid();
  return value;
}

export function parseEvent(raw: unknown, nowMs: number, prevT: number): PpEvent {
  if (!isRecord(raw)) invalid();
  if (typeof raw.kind !== 'string') invalid();
  const expected = EVENT_KEYS[raw.kind];
  if (expected === undefined) invalid();
  checkKeys(raw, expected);
  const t = checkTimestamp(raw.t, nowMs, prevT);
  switch (raw.kind) {
    case 'wait_start': {
      const reason = raw.reason;
      if (reason !== 'approval' && reason !== 'job' && reason !== 'external') invalid();
      return { t, kind: 'wait_start', id: checkIdentifier(raw.id), reason };
    }
    case 'wait_end':
      return { t, kind: 'wait_end', id: checkIdentifier(raw.id) };
    case 'read': {
      const lo = checkLine(raw.lo);
      const hi = checkLine(raw.hi);
      if (lo > hi) invalid();
      return {
        t,
        kind: 'read',
        file: checkIdentifier(raw.file),
        rev: checkIdentifier(raw.rev),
        lo,
        hi,
      };
    }
    case 'search':
      return {
        t,
        kind: 'search',
        topic: checkIdentifier(raw.topic),
        novel: checkBoolean(raw.novel),
      };
    case 'poll':
      return {
        t,
        kind: 'poll',
        job: checkIdentifier(raw.job),
        state: checkIdentifier(raw.state),
      };
    case 'progress':
      return { t, kind: 'progress' };
    case 'change':
      return {
        t,
        kind: 'change',
        artifact: checkIdentifier(raw.artifact),
        rev: checkIdentifier(raw.rev),
      };
    case 'verify':
    case 'claim': {
      const event = {
        t,
        kind: raw.kind,
        artifact: checkIdentifier(raw.artifact),
        rev: checkIdentifier(raw.rev),
        check: checkIdentifier(raw.check),
        pass: checkBoolean(raw.pass),
      };
      return event;
    }
    case 'compact':
      return { t, kind: 'compact' };
    case 'finish':
      return { t, kind: 'finish' };
    default:
      return invalid();
  }
}

/**
 * Structurally validates an unknown value against the pp@1 contract and
 * returns a fresh, fully typed input object. Throws InvalidInputError on any
 * violation. Semantic timeline rules (waits, finish placement) are enforced
 * by the analyzer.
 */
export function parseInput(input: unknown): PpInput {
  if (!isRecord(input)) invalid();
  checkKeys(input, ['schema', 'nowMs', 'events']);
  if (input.schema !== 'pp@1') invalid();
  const nowMs = input.nowMs;
  if (typeof nowMs !== 'number' || !Number.isSafeInteger(nowMs) || nowMs < 0) invalid();
  if (!Array.isArray(input.events)) invalid();
  if (input.events.length > 100000) invalid();
  const events: PpEvent[] = [];
  let prevT = 0;
  for (const raw of input.events) {
    const event = parseEvent(raw, nowMs, prevT);
    prevT = event.t;
    events.push(event);
  }
  return { schema: 'pp@1', nowMs, events };
}
