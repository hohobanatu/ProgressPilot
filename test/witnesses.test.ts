import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyze } from '../src/index.js';

function run(events: unknown[], nowMs: number) {
  return analyze({ schema: 'pp@1', nowMs, events });
}

describe('mandatory witnesses', () => {
  it('1a: open approval wait => wait_user, activeMs=0, flags empty', () => {
    const out = run([{ t: 0, kind: 'wait_start', id: 'w', reason: 'approval' }], 12540000);
    assert.equal(out.action, 'wait_user');
    assert.equal(out.activeMs, 0);
    assert.deepEqual(out.flags, []);
    assert.equal(out.waitingMs, 12540000);
    assert.equal(out.elapsedMs, 12540000);
  });

  it('1b: closed wait + finish => done, activeMs=1000', () => {
    const out = run(
      [
        { t: 0, kind: 'wait_start', id: 'w', reason: 'approval' },
        { t: 12540000, kind: 'wait_end', id: 'w' },
        { t: 12541000, kind: 'finish' },
      ],
      12541000,
    );
    assert.equal(out.action, 'done');
    assert.equal(out.activeMs, 1000);
    assert.equal(out.waitingMs, 12540000);
  });

  it('2: reads [1,10],[6,15],[1,15],compact,[1,15] => partial=1 repeat=1 investigations=4', () => {
    const out = run(
      [
        { t: 1, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 10 },
        { t: 2, kind: 'read', file: 'f', rev: 'v1', lo: 6, hi: 15 },
        { t: 3, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 15 },
        { t: 4, kind: 'compact' },
        { t: 5, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 15 },
      ],
      100,
    );
    assert.equal(out.partialReads, 1);
    assert.equal(out.repeatReads, 1);
    assert.equal(out.investigations, 4);
  });

  it('3a: four identical polls => await_event', () => {
    const out = run(
      [1, 2, 3, 4].map((t) => ({ t, kind: 'poll', job: 'j', state: 'running' })),
      10,
    );
    assert.equal(out.action, 'await_event');
    assert.deepEqual(out.flags, ['excessive_polling']);
  });

  it('3b: changed state next => continue', () => {
    const out = run(
      [
        ...[1, 2, 3, 4].map((t) => ({ t, kind: 'poll', job: 'j', state: 'running' })),
        { t: 5, kind: 'poll', job: 'j', state: 'done' },
      ],
      10,
    );
    assert.equal(out.action, 'continue');
    assert.deepEqual(out.flags, []);
    assert.equal(out.investigations, 0);
  });

  it('3c: three identical unsuccessful searches => change_strategy', () => {
    const out = run(
      [1, 2, 3].map((t) => ({ t, kind: 'search', topic: 'x', novel: false })),
      10,
    );
    assert.equal(out.action, 'change_strategy');
    assert.deepEqual(out.flags, ['stagnant_search']);
  });

  it('4a: verify false then claim true => reconcile, contradictions=1', () => {
    const out = run(
      [
        { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
        { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      ],
      10,
    );
    assert.equal(out.action, 'reconcile');
    assert.equal(out.contradictions, 1);
    assert.equal(out.unsupported, 0);
  });

  it('4b: intervening change => unsupported=1, contradictions=0', () => {
    const out = run(
      [
        { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
        { t: 2, kind: 'change', artifact: 'a', rev: 'r' },
        { t: 3, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      ],
      10,
    );
    assert.equal(out.action, 'reconcile');
    assert.equal(out.unsupported, 1);
    assert.equal(out.contradictions, 0);
  });

  it('5a: fifteen distinct reads => exploration_limit', () => {
    const events = Array.from({ length: 15 }, (_, i) => ({
      t: i + 1,
      kind: 'read',
      file: `f${i}`,
      rev: 'v1',
      lo: 1,
      hi: 10,
    }));
    const out = run(events, 100);
    assert.deepEqual(out.flags, ['exploration_limit']);
    assert.equal(out.action, 'change_strategy');
    assert.equal(out.investigations, 15);
  });

  it('5b: long silent gap alone triggers nothing', () => {
    const out = run(
      [
        { t: 0, kind: 'read', file: 'a', rev: 'v1', lo: 1, hi: 10 },
        { t: 1000000, kind: 'read', file: 'b', rev: 'v1', lo: 1, hi: 10 },
      ],
      1000000,
    );
    assert.deepEqual(out.flags, []);
    assert.equal(out.action, 'continue');
  });

  it('5c: invalid inputs are rejected', () => {
    assert.throws(() =>
      run([{ t: 1, kind: 'wait_end', id: 'x' }], 10),
    );
    assert.throws(() =>
      run(
        [
          { t: 1, kind: 'wait_start', id: 'a', reason: 'job' },
          { t: 2, kind: 'wait_start', id: 'b', reason: 'job' },
        ],
        10,
      ),
    );
    assert.throws(() =>
      run([{ t: 1, kind: 'finish' }, { t: 2, kind: 'progress' }], 10),
    );
    assert.throws(() =>
      run([{ t: 1, kind: 'progress', extra: true }], 10),
    );
  });
});
