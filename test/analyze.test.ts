import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyze } from '../src/index.js';
import type { PpOutput } from '../src/types.js';

function run(events: unknown[], nowMs = 1000): PpOutput {
  return analyze({ schema: 'pp@1', nowMs, events });
}

const read = (t: number, file: string, lo: number, hi: number, rev = 'v1') => ({
  t,
  kind: 'read',
  file,
  rev,
  lo,
  hi,
});

describe('time accounting', () => {
  it('empty input yields zeros and continue', () => {
    assert.deepEqual(run([], 0), {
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
    });
  });

  it('elapsedMs starts at first event t', () => {
    const out = run([read(100, 'f', 1, 10)], 1000);
    assert.equal(out.elapsedMs, 900);
    assert.equal(out.activeMs, 900);
  });

  it('sums multiple closed waits', () => {
    const out = run(
      [
        { t: 10, kind: 'wait_start', id: 'a', reason: 'approval' },
        { t: 20, kind: 'wait_end', id: 'a' },
        read(30, 'f', 1, 10),
        { t: 40, kind: 'wait_start', id: 'b', reason: 'job' },
        { t: 50, kind: 'wait_end', id: 'b' },
      ],
      100,
    );
    assert.equal(out.waitingMs, 20);
    assert.equal(out.elapsedMs, 90);
    assert.equal(out.activeMs, 70);
  });

  it('open wait counts until nowMs', () => {
    const out = run([{ t: 10, kind: 'wait_start', id: 'a', reason: 'external' }], 100);
    assert.equal(out.waitingMs, 90);
    assert.equal(out.activeMs, 0);
    assert.equal(out.action, 'wait_external');
  });

  it('job and external waits both map to wait_external', () => {
    for (const reason of ['job', 'external']) {
      const out = run([{ t: 0, kind: 'wait_start', id: 'w', reason }], 100);
      assert.equal(out.action, 'wait_external');
    }
  });

  it('flags remain visible during waits but action is wait_user', () => {
    const out = run(
      [
        { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
        { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
        { t: 3, kind: 'wait_start', id: 'w', reason: 'approval' },
      ],
      100,
    );
    assert.deepEqual(out.flags, ['contradiction']);
    assert.equal(out.action, 'wait_user');
  });
});

describe('read coverage', () => {
  it('classifies none, partial, full and merges after classification', () => {
    const out = run([
      read(1, 'f', 1, 10),
      read(2, 'f', 6, 15),
      read(3, 'f', 1, 15),
    ]);
    assert.equal(out.partialReads, 1);
    assert.equal(out.repeatReads, 1);
  });

  it('treats adjacent ranges as contiguous coverage', () => {
    const out = run([read(1, 'f', 1, 10), read(2, 'f', 11, 20), read(3, 'f', 1, 20)]);
    assert.equal(out.partialReads, 0);
    assert.equal(out.repeatReads, 1);
  });

  it('drops ranges on revision change even when reverting', () => {
    const out = run([
      read(1, 'f', 1, 10, 'v1'),
      read(2, 'f', 1, 10, 'v2'),
      read(3, 'f', 1, 10, 'v1'),
    ]);
    assert.equal(out.repeatReads, 0);
    assert.equal(out.partialReads, 0);
    assert.equal(out.investigations, 3);
  });

  it('compact clears visibility but not counters', () => {
    const out = run([
      read(1, 'f', 1, 10),
      read(2, 'f', 1, 10),
      { t: 3, kind: 'compact' },
      read(4, 'f', 1, 10),
      read(5, 'f', 1, 10),
    ]);
    assert.equal(out.repeatReads, 2);
    assert.equal(out.investigations, 4);
  });

  it('change drops read ranges only for the matching artifact', () => {
    const out = run([
      read(1, 'f', 1, 10),
      read(2, 'g', 1, 10),
      { t: 3, kind: 'change', artifact: 'f', rev: 'v1' },
      read(4, 'f', 1, 10),
      read(5, 'g', 1, 10),
    ]);
    assert.equal(out.repeatReads, 1);
  });

  it('repeat_reads flag at 3 fully covered reads since reset', () => {
    const out = run([read(1, 'f', 1, 10), read(2, 'f', 1, 10), read(3, 'f', 1, 10), read(4, 'f', 1, 10)]);
    assert.equal(out.repeatReads, 3);
    assert.deepEqual(out.flags, ['repeat_reads']);
    assert.equal(out.action, 'change_strategy');
  });

  it('progress resets the repeat flag but not historical counts', () => {
    const out = run([
      read(1, 'f', 1, 10),
      read(2, 'f', 1, 10),
      read(3, 'f', 1, 10),
      read(4, 'f', 1, 10),
      { t: 5, kind: 'progress' },
    ]);
    assert.equal(out.repeatReads, 3);
    assert.deepEqual(out.flags, []);
    assert.equal(out.investigations, 0);
  });

  it('partial reads never count as repeats', () => {
    const out = run([read(1, 'f', 1, 10), read(2, 'f', 5, 15), read(3, 'f', 7, 20)]);
    assert.equal(out.partialReads, 2);
    assert.equal(out.repeatReads, 0);
    assert.deepEqual(out.flags, []);
  });
});

describe('search and poll streaks', () => {
  it('other event kinds break the search streak', () => {
    const out = run([
      { t: 1, kind: 'search', topic: 'x', novel: false },
      { t: 2, kind: 'search', topic: 'x', novel: false },
      read(3, 'f', 1, 10),
      { t: 4, kind: 'search', topic: 'x', novel: false },
    ]);
    assert.deepEqual(out.flags, []);
  });

  it('a different topic starts a new search streak', () => {
    const out = run([
      { t: 1, kind: 'search', topic: 'a', novel: false },
      { t: 2, kind: 'search', topic: 'b', novel: false },
      { t: 3, kind: 'search', topic: 'a', novel: false },
    ]);
    assert.deepEqual(out.flags, []);
  });

  it('novel search resets investigation and breaks the streak', () => {
    const out = run([
      { t: 1, kind: 'search', topic: 'x', novel: false },
      { t: 2, kind: 'search', topic: 'x', novel: false },
      { t: 3, kind: 'search', topic: 'x', novel: true },
      { t: 4, kind: 'search', topic: 'x', novel: false },
      { t: 5, kind: 'search', topic: 'x', novel: false },
    ]);
    assert.deepEqual(out.flags, []);
    assert.equal(out.investigations, 2);
  });

  it('stagnant_search latch survives non-reset events until investigation reset', () => {
    const duringWait = run(
      [
        { t: 1, kind: 'search', topic: 'x', novel: false },
        { t: 2, kind: 'search', topic: 'x', novel: false },
        { t: 3, kind: 'search', topic: 'x', novel: false },
        { t: 4, kind: 'wait_start', id: 'w', reason: 'job' },
        { t: 5, kind: 'wait_end', id: 'w' },
      ],
      100,
    );
    assert.deepEqual(duringWait.flags, ['stagnant_search']);

    const afterVerify = run(
      [
        { t: 1, kind: 'search', topic: 'x', novel: false },
        { t: 2, kind: 'search', topic: 'x', novel: false },
        { t: 3, kind: 'search', topic: 'x', novel: false },
        { t: 4, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: true },
      ],
      100,
    );
    assert.deepEqual(afterVerify.flags, []);
  });

  it('any other event breaks the poll streak', () => {
    const out = run([
      { t: 1, kind: 'poll', job: 'j', state: 's' },
      { t: 2, kind: 'poll', job: 'j', state: 's' },
      read(3, 'f', 1, 10),
      { t: 4, kind: 'poll', job: 'j', state: 's' },
      { t: 5, kind: 'poll', job: 'j', state: 's' },
    ]);
    assert.deepEqual(out.flags, []);
  });

  it('unchanged poll is tracked per job across intervening events', () => {
    const out = run([
      { t: 1, kind: 'poll', job: 'j', state: 's' },
      read(2, 'f', 1, 10),
      { t: 3, kind: 'poll', job: 'j', state: 's' },
    ]);
    assert.equal(out.investigations, 2);
  });

  it('changed poll resets investigation and clears excessive_polling', () => {
    const out = run([
      { t: 1, kind: 'poll', job: 'j', state: 's' },
      { t: 2, kind: 'poll', job: 'j', state: 's' },
      { t: 3, kind: 'poll', job: 'j', state: 's' },
      { t: 4, kind: 'poll', job: 'j', state: 's' },
      { t: 5, kind: 'poll', job: 'j', state: 'changed' },
    ]);
    assert.deepEqual(out.flags, []);
    assert.equal(out.investigations, 0);
    assert.equal(out.action, 'continue');
  });
});

describe('investigation counter', () => {
  it('exploration_limit at 15 but not 14', () => {
    const fourteen = run(
      Array.from({ length: 14 }, (_, i) => read(i + 1, `f${i}`, 1, 10)),
    );
    assert.deepEqual(fourteen.flags, []);
    const fifteen = run(Array.from({ length: 15 }, (_, i) => read(i + 1, `f${i}`, 1, 10)));
    assert.deepEqual(fifteen.flags, ['exploration_limit']);
  });

  it('claim, compact and wait events leave the counter unchanged', () => {
    const out = run([
      read(1, 'f', 1, 10),
      { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      { t: 3, kind: 'compact' },
      { t: 4, kind: 'wait_start', id: 'w', reason: 'job' },
      { t: 5, kind: 'wait_end', id: 'w' },
    ]);
    assert.equal(out.investigations, 1);
  });

  it('change resets the counter and current search warnings', () => {
    const out = run([
      { t: 1, kind: 'search', topic: 'x', novel: false },
      { t: 2, kind: 'search', topic: 'x', novel: false },
      { t: 3, kind: 'search', topic: 'x', novel: false },
      { t: 4, kind: 'change', artifact: 'a', rev: 'r' },
    ]);
    assert.deepEqual(out.flags, []);
    assert.equal(out.investigations, 0);
  });
});

describe('verify and claim', () => {
  it('claim without any verify is unsupported', () => {
    const out = run([{ t: 1, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true }]);
    assert.equal(out.unsupported, 1);
    assert.equal(out.action, 'reconcile');
  });

  it('verify rev differing from claim rev is unsupported', () => {
    const out = run([
      { t: 1, kind: 'verify', artifact: 'a', rev: 'r1', check: 'c', pass: true },
      { t: 2, kind: 'claim', artifact: 'a', rev: 'r2', check: 'c', pass: true },
    ]);
    assert.equal(out.unsupported, 1);
    assert.equal(out.contradictions, 0);
  });

  it('claim rev differing from most recent change rev is unsupported', () => {
    const out = run([
      { t: 1, kind: 'change', artifact: 'a', rev: 'r1' },
      { t: 2, kind: 'verify', artifact: 'a', rev: 'r2', check: 'c', pass: true },
      { t: 3, kind: 'claim', artifact: 'a', rev: 'r2', check: 'c', pass: true },
    ]);
    assert.equal(out.unsupported, 1);
  });

  it('fully matching claim is supported', () => {
    const out = run([
      { t: 1, kind: 'change', artifact: 'a', rev: 'r1' },
      { t: 2, kind: 'verify', artifact: 'a', rev: 'r1', check: 'c', pass: true },
      { t: 3, kind: 'claim', artifact: 'a', rev: 'r1', check: 'c', pass: true },
    ]);
    assert.equal(out.unsupported, 0);
    assert.equal(out.contradictions, 0);
    assert.deepEqual(out.flags, []);
  });

  it('latest verify result per check wins', () => {
    const out = run([
      { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
      { t: 2, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: true },
      { t: 3, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
    ]);
    assert.equal(out.contradictions, 0);
    assert.equal(out.unsupported, 0);
  });

  it('a later verify cannot erase a historical claim', () => {
    const out = run([
      { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
      { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      { t: 3, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: true },
    ]);
    assert.equal(out.contradictions, 1);
    assert.deepEqual(out.flags, ['contradiction']);
  });

  it('claims do not reset the investigation counter', () => {
    const out = run([
      read(1, 'f', 1, 10),
      { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
    ]);
    assert.equal(out.investigations, 1);
  });
});

describe('action precedence', () => {
  it('reconcile beats done', () => {
    const out = run([
      { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
      { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      { t: 3, kind: 'finish' },
    ]);
    assert.equal(out.action, 'reconcile');
  });

  it('done beats excessive_polling', () => {
    const out = run([
      { t: 1, kind: 'poll', job: 'j', state: 's' },
      { t: 2, kind: 'poll', job: 'j', state: 's' },
      { t: 3, kind: 'poll', job: 'j', state: 's' },
      { t: 4, kind: 'poll', job: 'j', state: 's' },
      { t: 5, kind: 'finish' },
    ]);
    assert.equal(out.action, 'done');
    assert.deepEqual(out.flags, ['excessive_polling']);
  });

  it('await_event beats change_strategy', () => {
    const out = run([
      { t: 1, kind: 'poll', job: 'j', state: 's' },
      { t: 2, kind: 'search', topic: 'x', novel: false },
      { t: 3, kind: 'search', topic: 'x', novel: false },
      { t: 4, kind: 'search', topic: 'x', novel: false },
      { t: 5, kind: 'poll', job: 'j', state: 's' },
      { t: 6, kind: 'poll', job: 'j', state: 's' },
      { t: 7, kind: 'poll', job: 'j', state: 's' },
      { t: 8, kind: 'poll', job: 'j', state: 's' },
    ]);
    assert.deepEqual(out.flags, ['excessive_polling', 'stagnant_search']);
    assert.equal(out.action, 'await_event');
  });

  it('flags are unique and sorted ASCII', () => {
    const out = run([
      { t: 1, kind: 'search', topic: 'x', novel: false },
      { t: 2, kind: 'search', topic: 'x', novel: false },
      { t: 3, kind: 'search', topic: 'x', novel: false },
      { t: 4, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
    ]);
    assert.deepEqual(out.flags, ['stagnant_search', 'unsupported']);
    assert.equal(out.action, 'reconcile');
  });
});
