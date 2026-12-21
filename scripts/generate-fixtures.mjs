// Generates deterministic labeled fixtures with paired negatives and boundary
// cases into fixtures/. Expected outputs are hand-computed from the pp@1
// contract, not copied from implementation output.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
mkdirSync(new URL('../fixtures/', import.meta.url), { recursive: true });

const base = {
  schema: 'pp@1',
  elapsedMs: 0,
  waitingMs: 0,
  activeMs: 0,
  repeatReads: 0,
  partialReads: 0,
  contradictions: 0,
  unsupported: 0,
  investigations: 0,
  flags: [],
  action: 'continue',
};
const out = (overrides) => ({ ...base, ...overrides });
const invalid = { exit: 3, output: { error: 'INVALID_INPUT' } };
const ok = (output) => ({ exit: 0, output });

const pp = (nowMs, events) => ({ schema: 'pp@1', nowMs, events });
const read = (t, file, lo, hi, rev = 'v1') => ({ t, kind: 'read', file, rev, lo, hi });

const fixtures = [
  {
    label: 'empty-input',
    input: pp(0, []),
    expect: ok(out({})),
  },
  {
    label: 'read-basic',
    input: pp(100, [read(1, 'f', 1, 10)]),
    expect: ok(out({ elapsedMs: 99, activeMs: 99, investigations: 1 })),
  },
  {
    label: 'witness1-open-approval',
    input: pp(12540000, [{ t: 0, kind: 'wait_start', id: 'w', reason: 'approval' }]),
    expect: ok(
      out({ elapsedMs: 12540000, waitingMs: 12540000, activeMs: 0, action: 'wait_user' }),
    ),
  },
  {
    label: 'witness1-closed-finish',
    input: pp(12541000, [
      { t: 0, kind: 'wait_start', id: 'w', reason: 'approval' },
      { t: 12540000, kind: 'wait_end', id: 'w' },
      { t: 12541000, kind: 'finish' },
    ]),
    expect: ok(
      out({ elapsedMs: 12541000, waitingMs: 12540000, activeMs: 1000, action: 'done' }),
    ),
  },
  {
    label: 'witness2-reads-compact',
    input: pp(100, [
      read(1, 'f', 1, 10),
      read(2, 'f', 6, 15),
      read(3, 'f', 1, 15),
      { t: 4, kind: 'compact' },
      read(5, 'f', 1, 15),
    ]),
    expect: ok(
      out({ elapsedMs: 99, activeMs: 99, repeatReads: 1, partialReads: 1, investigations: 4 }),
    ),
  },
  {
    label: 'witness3-four-polls',
    input: pp(
      10,
      [1, 2, 3, 4].map((t) => ({ t, kind: 'poll', job: 'j', state: 'running' })),
    ),
    expect: ok(
      out({
        elapsedMs: 9,
        activeMs: 9,
        investigations: 3,
        flags: ['excessive_polling'],
        action: 'await_event',
      }),
    ),
  },
  {
    label: 'witness3-changed-poll',
    input: pp(10, [
      ...[1, 2, 3, 4].map((t) => ({ t, kind: 'poll', job: 'j', state: 'running' })),
      { t: 5, kind: 'poll', job: 'j', state: 'done' },
    ]),
    expect: ok(out({ elapsedMs: 9, activeMs: 9 })),
  },
  {
    label: 'witness3-three-searches',
    input: pp(
      10,
      [1, 2, 3].map((t) => ({ t, kind: 'search', topic: 'x', novel: false })),
    ),
    expect: ok(
      out({
        elapsedMs: 9,
        activeMs: 9,
        investigations: 3,
        flags: ['stagnant_search'],
        action: 'change_strategy',
      }),
    ),
  },
  {
    label: 'witness4-contradiction',
    input: pp(10, [
      { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
      { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
    ]),
    expect: ok(
      out({
        elapsedMs: 9,
        activeMs: 9,
        contradictions: 1,
        flags: ['contradiction'],
        action: 'reconcile',
      }),
    ),
  },
  {
    label: 'witness4-unsupported',
    input: pp(10, [
      { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
      { t: 2, kind: 'change', artifact: 'a', rev: 'r' },
      { t: 3, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
    ]),
    expect: ok(
      out({
        elapsedMs: 9,
        activeMs: 9,
        unsupported: 1,
        flags: ['unsupported'],
        action: 'reconcile',
      }),
    ),
  },
  {
    label: 'witness5-exploration-limit',
    input: pp(
      100,
      Array.from({ length: 15 }, (_, i) => read(i + 1, `f${i}`, 1, 10)),
    ),
    expect: ok(
      out({
        elapsedMs: 99,
        activeMs: 99,
        investigations: 15,
        flags: ['exploration_limit'],
        action: 'change_strategy',
      }),
    ),
  },
  {
    label: 'long-silent-gap',
    input: pp(1000000, [read(0, 'a', 1, 10), read(1000000, 'b', 1, 10)]),
    expect: ok(out({ elapsedMs: 1000000, activeMs: 1000000, investigations: 2 })),
  },
  {
    label: 'repeat-reads-flag',
    input: pp(100, [read(1, 'f', 1, 10), read(2, 'f', 1, 10), read(3, 'f', 1, 10), read(4, 'f', 1, 10)]),
    expect: ok(
      out({
        elapsedMs: 99,
        activeMs: 99,
        repeatReads: 3,
        investigations: 4,
        flags: ['repeat_reads'],
        action: 'change_strategy',
      }),
    ),
  },
  {
    label: 'revision-rollover',
    input: pp(100, [read(1, 'f', 1, 10, 'v1'), read(2, 'f', 1, 10, 'v2'), read(3, 'f', 1, 10, 'v1')]),
    expect: ok(out({ elapsedMs: 99, activeMs: 99, investigations: 3 })),
  },
  {
    label: 'supported-claim',
    input: pp(100, [
      { t: 1, kind: 'change', artifact: 'a', rev: 'r1' },
      { t: 2, kind: 'verify', artifact: 'a', rev: 'r1', check: 'c', pass: true },
      { t: 3, kind: 'claim', artifact: 'a', rev: 'r1', check: 'c', pass: true },
    ]),
    expect: ok(out({ elapsedMs: 99, activeMs: 99 })),
  },
  {
    label: 'prototype-like-identifiers',
    input: pp(100, [
      read(1, '__proto__', 1, 10, 'constructor'),
      { t: 2, kind: 'poll', job: 'prototype', state: 'hasOwnProperty' },
      { t: 3, kind: 'change', artifact: '__proto__', rev: 'constructor' },
      read(4, '__proto__', 1, 10, 'constructor'),
    ]),
    expect: ok(out({ elapsedMs: 99, activeMs: 99, investigations: 1 })),
  },
  {
    label: 'multiple-waits',
    input: pp(200, [
      { t: 10, kind: 'wait_start', id: 'a', reason: 'approval' },
      { t: 20, kind: 'wait_end', id: 'a' },
      read(30, 'f', 1, 10),
      { t: 40, kind: 'wait_start', id: 'b', reason: 'job' },
      { t: 50, kind: 'wait_end', id: 'b' },
    ]),
    expect: ok(out({ elapsedMs: 190, waitingMs: 20, activeMs: 170, investigations: 1 })),
  },
  {
    label: 'boundary-lines',
    input: pp(100, [read(1, 'f', 1, 10000000), read(2, 'f', 1, 10000000)]),
    expect: ok(out({ elapsedMs: 99, activeMs: 99, repeatReads: 1, investigations: 2 })),
  },
  {
    label: 'finish-precedence-reconcile',
    input: pp(100, [
      { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
      { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      { t: 3, kind: 'finish' },
    ]),
    expect: ok(
      out({
        elapsedMs: 99,
        activeMs: 99,
        contradictions: 1,
        flags: ['contradiction'],
        action: 'reconcile',
      }),
    ),
  },
  {
    label: 'flags-sorted',
    input: pp(100, [
      { t: 1, kind: 'search', topic: 'x', novel: false },
      { t: 2, kind: 'search', topic: 'x', novel: false },
      { t: 3, kind: 'search', topic: 'x', novel: false },
      { t: 4, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
    ]),
    expect: ok(
      out({
        elapsedMs: 99,
        activeMs: 99,
        unsupported: 1,
        investigations: 3,
        flags: ['stagnant_search', 'unsupported'],
        action: 'reconcile',
      }),
    ),
  },
  // Paired negatives: each mutates the named positive fixture's input.
  {
    label: 'neg-extra-top-key',
    pair: 'empty-input',
    input: { ...pp(0, []), extra: true },
    expect: invalid,
  },
  {
    label: 'neg-extra-event-key',
    pair: 'read-basic',
    input: pp(100, [{ ...read(1, 'f', 1, 10), extra: 1 }]),
    expect: invalid,
  },
  {
    label: 'neg-unknown-kind',
    pair: 'read-basic',
    input: pp(100, [{ t: 1, kind: 'bogus' }]),
    expect: invalid,
  },
  {
    label: 'neg-unmatched-wait-end',
    pair: 'empty-input',
    input: pp(100, [{ t: 1, kind: 'wait_end', id: 'w' }]),
    expect: invalid,
  },
  {
    label: 'neg-overlapping-waits',
    pair: 'empty-input',
    input: pp(100, [
      { t: 1, kind: 'wait_start', id: 'a', reason: 'job' },
      { t: 2, kind: 'wait_start', id: 'b', reason: 'job' },
    ]),
    expect: invalid,
  },
  {
    label: 'neg-event-during-wait',
    pair: 'read-basic',
    input: pp(100, [
      { t: 1, kind: 'wait_start', id: 'a', reason: 'approval' },
      read(2, 'f', 1, 10),
    ]),
    expect: invalid,
  },
  {
    label: 'neg-duplicate-wait-id',
    pair: 'empty-input',
    input: pp(100, [
      { t: 1, kind: 'wait_start', id: 'a', reason: 'job' },
      { t: 2, kind: 'wait_end', id: 'a' },
      { t: 3, kind: 'wait_start', id: 'a', reason: 'job' },
    ]),
    expect: invalid,
  },
  {
    label: 'neg-event-after-finish',
    pair: 'empty-input',
    input: pp(100, [{ t: 1, kind: 'finish' }, { t: 2, kind: 'progress' }]),
    expect: invalid,
  },
  {
    label: 'neg-finish-during-wait',
    pair: 'empty-input',
    input: pp(100, [
      { t: 1, kind: 'wait_start', id: 'a', reason: 'approval' },
      { t: 2, kind: 'finish' },
    ]),
    expect: invalid,
  },
  {
    label: 'neg-bad-identifier',
    pair: 'read-basic',
    input: pp(100, [read(1, 'a/b', 1, 10)]),
    expect: invalid,
  },
  {
    label: 'neg-long-identifier',
    pair: 'read-basic',
    input: pp(100, [read(1, 'a'.repeat(97), 1, 10)]),
    expect: invalid,
  },
  {
    label: 'neg-lo-gt-hi',
    pair: 'read-basic',
    input: pp(100, [read(1, 'f', 5, 4)]),
    expect: invalid,
  },
  {
    label: 'neg-line-out-of-range',
    pair: 'read-basic',
    input: pp(100, [read(1, 'f', 1, 10000001)]),
    expect: invalid,
  },
  {
    label: 'neg-string-number',
    pair: 'empty-input',
    input: { schema: 'pp@1', nowMs: '100', events: [] },
    expect: invalid,
  },
  {
    label: 'neg-null-field',
    pair: 'read-basic',
    input: pp(100, [read(1, 'f', 1, 10, null)]),
    expect: invalid,
  },
  {
    label: 'neg-decreasing-t',
    pair: 'read-basic',
    input: pp(100, [read(5, 'f', 1, 10), read(4, 'g', 1, 10)]),
    expect: invalid,
  },
  {
    label: 'neg-t-after-now',
    pair: 'read-basic',
    input: pp(100, [read(101, 'f', 1, 10)]),
    expect: invalid,
  },
  {
    label: 'neg-unknown-reason',
    pair: 'empty-input',
    input: pp(100, [{ t: 1, kind: 'wait_start', id: 'w', reason: 'later' }]),
    expect: invalid,
  },
  {
    label: 'neg-malformed-json',
    pair: 'empty-input',
    raw: '{not json',
    expect: invalid,
  },
  {
    label: 'neg-missing-field',
    pair: 'read-basic',
    input: pp(100, [{ t: 1, kind: 'read', file: 'f', rev: 'v1', lo: 1 }]),
    expect: invalid,
  },
  {
    label: 'neg-wrong-schema',
    pair: 'empty-input',
    input: { schema: 'pp@2', nowMs: 100, events: [] },
    expect: invalid,
  },
];

for (const fixture of fixtures) {
  writeFileSync(
    new URL(`../fixtures/${fixture.label}.json`, import.meta.url),
    `${JSON.stringify(fixture, null, 2)}\n`,
    'utf8',
  );
}
console.log(`wrote ${fixtures.length} fixtures to ${root}fixtures/`);
