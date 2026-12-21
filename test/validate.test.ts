import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyze, InvalidInputError } from '../src/index.js';

function input(events: unknown[] = [], nowMs: unknown = 100): Record<string, unknown> {
  return { schema: 'pp@1', nowMs, events };
}

function readEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { t: 1, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 10, ...overrides };
}

const invalidCases: Array<[string, unknown]> = [
  ['null input', null],
  ['number input', 42],
  ['string input', 'x'],
  ['array input', []],
  ['extra top-level key', { ...input(), extra: 1 }],
  ['missing top-level key', { schema: 'pp@1', nowMs: 100 }],
  ['wrong schema', { schema: 'pp@2', nowMs: 100, events: [] }],
  ['null schema', { schema: null, nowMs: 100, events: [] }],
  ['negative nowMs', input([], -1)],
  ['float nowMs', input([], 1.5)],
  ['string nowMs', input([], '100')],
  ['null nowMs', input([], null)],
  ['unsafe nowMs', input([], Number.MAX_SAFE_INTEGER + 1)],
  ['events not array', { schema: 'pp@1', nowMs: 100, events: {} }],
  ['null events', { schema: 'pp@1', nowMs: 100, events: null }],
  [
    'too many events',
    input(Array.from({ length: 100001 }, () => ({ t: 0, kind: 'progress' })), 0),
  ],
  ['null event', input([null])],
  ['array event', input([[]])],
  ['unknown kind', input([{ t: 1, kind: 'unknown' }])],
  ['non-string kind', input([{ t: 1, kind: 1 }])],
  ['extra event key', input([readEvent({ extra: true })])],
  ['missing event field', input([{ t: 1, kind: 'read', file: 'f', rev: 'v1', lo: 1 }])],
  ['null event field', input([readEvent({ rev: null })])],
  ['identifier with slash', input([readEvent({ file: 'a/b' })])],
  ['identifier with space', input([readEvent({ file: 'a b' })])],
  ['empty identifier', input([readEvent({ file: '' })])],
  ['identifier too long', input([readEvent({ file: 'a'.repeat(97) })])],
  ['non-ASCII identifier', input([readEvent({ file: 'f\u00f6' })])],
  ['numeric identifier', input([readEvent({ file: 7 })])],
  ['negative t', input([readEvent({ t: -1 })])],
  ['float t', input([readEvent({ t: 1.5 })])],
  ['string t', input([readEvent({ t: '1' })])],
  ['t after nowMs', input([readEvent({ t: 101 })], 100)],
  [
    'decreasing t',
    input([readEvent({ t: 5 }), readEvent({ t: 4 })]),
  ],
  ['lo zero', input([readEvent({ lo: 0 })])],
  ['hi too large', input([readEvent({ hi: 10000001 })])],
  ['lo greater than hi', input([readEvent({ lo: 5, hi: 4 })])],
  ['float line number', input([readEvent({ lo: 1.5 })])],
  ['non-boolean novel', input([{ t: 1, kind: 'search', topic: 'a', novel: 0 }])],
  ['non-boolean pass', input([{ t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: 'yes' }])],
  ['invalid poll state', input([{ t: 1, kind: 'poll', job: 'j', state: 'not ok' }])],
  ['unknown wait reason', input([{ t: 1, kind: 'wait_start', id: 'w', reason: 'other' }])],
  ['unmatched wait_end', input([{ t: 1, kind: 'wait_end', id: 'w' }])],
  [
    'overlapping waits',
    input([
      { t: 1, kind: 'wait_start', id: 'a', reason: 'job' },
      { t: 2, kind: 'wait_start', id: 'b', reason: 'job' },
    ]),
  ],
  [
    'event during wait',
    input([
      { t: 1, kind: 'wait_start', id: 'a', reason: 'job' },
      readEvent({ t: 2 }),
    ]),
  ],
  [
    'wrong wait_end id during wait',
    input([
      { t: 1, kind: 'wait_start', id: 'a', reason: 'job' },
      { t: 2, kind: 'wait_end', id: 'b' },
    ]),
  ],
  [
    'duplicate wait start id',
    input([
      { t: 1, kind: 'wait_start', id: 'a', reason: 'job' },
      { t: 2, kind: 'wait_end', id: 'a' },
      { t: 3, kind: 'wait_start', id: 'a', reason: 'job' },
    ]),
  ],
  [
    'finish not last',
    input([{ t: 1, kind: 'finish' }, { t: 2, kind: 'progress' }]),
  ],
  [
    'finish during wait',
    input([
      { t: 1, kind: 'wait_start', id: 'a', reason: 'approval' },
      { t: 2, kind: 'finish' },
    ]),
  ],
];

describe('input validation', () => {
  for (const [name, value] of invalidCases) {
    it(`rejects ${name} with typed error`, () => {
      assert.throws(
        () => analyze(value),
        (error: unknown) => {
          assert.ok(error instanceof InvalidInputError, `expected InvalidInputError, got ${error}`);
          assert.equal((error as InvalidInputError).code, 'INVALID_INPUT');
          assert.equal((error as Error).name, 'InvalidInputError');
          return true;
        },
      );
    });
  }

  const validCases: Array<[string, unknown]> = [
    ['empty events', input([], 0)],
    ['max safe nowMs', input([], Number.MAX_SAFE_INTEGER)],
    ['t equals nowMs', input([readEvent({ t: 100 })], 100)],
    [
      'identifier boundary length 96',
      input([readEvent({ file: 'A'.repeat(96), rev: 'aZ0_.:-' })], 100),
    ],
    ['line boundaries', input([readEvent({ lo: 1, hi: 10000000 })])],
    [
      'exactly 100000 events',
      input(Array.from({ length: 100000 }, () => ({ t: 0, kind: 'progress' })), 0),
    ],
    [
      'open wait at end',
      input([{ t: 1, kind: 'wait_start', id: 'w', reason: 'external' }], 100),
    ],
    ['single finish', input([{ t: 1, kind: 'finish' }], 100)],
    ['single compact', input([{ t: 1, kind: 'compact' }], 100)],
    [
      'prototype-like identifiers',
      input([
        readEvent({ file: '__proto__', rev: 'constructor' }),
        { t: 2, kind: 'poll', job: 'prototype', state: 'hasOwnProperty' },
        { t: 3, kind: 'change', artifact: '__proto__', rev: 'constructor' },
      ]),
    ],
  ];

  for (const [name, value] of validCases) {
    it(`accepts ${name}`, () => {
      const output = analyze(value);
      assert.equal(output.schema, 'pp@1');
    });
  }
});
