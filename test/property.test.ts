import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyze, InvalidInputError } from '../src/index.js';
import type { PpAction, PpFlag } from '../src/types.js';
import { Rng } from './helpers.js';
import { naiveAnalyze } from './naive.js';

const FILES = ['f', 'g', '__proto__', 'constructor'];
const REVS = ['r1', 'r2'];
const TOPICS = ['alpha', 'beta'];
const JOBS: Array<[string, string]> = [
  ['j1', 'running'],
  ['j1', 'done'],
  ['j2', 'running'],
];
const ARTIFACTS = ['a', 'b'];
const CHECKS = ['c1', 'c2'];

function generateValidInput(rng: Rng): { schema: string; nowMs: number; events: unknown[] } {
  const nowMs = 100000 + rng.int(100000);
  const events: Array<Record<string, unknown>> = [];
  let t = rng.int(10);
  let waitCounter = 0;
  let openWait: string | null = null;
  const target = rng.int(40);
  for (let i = 0; i < target; i += 1) {
    t += rng.int(100);
    if (t > nowMs) break;
    if (openWait !== null) {
      events.push({ t, kind: 'wait_end', id: openWait });
      openWait = null;
      continue;
    }
    const kind = rng.pick([
      'read',
      'read',
      'read',
      'search',
      'search',
      'poll',
      'poll',
      'progress',
      'change',
      'verify',
      'claim',
      'compact',
      'wait_start',
      'finish',
    ]);
    switch (kind) {
      case 'read': {
        const lo = 1 + rng.int(50);
        events.push({
          t,
          kind,
          file: rng.pick(FILES),
          rev: rng.pick(REVS),
          lo,
          hi: lo + rng.int(20),
        });
        break;
      }
      case 'search':
        events.push({ t, kind, topic: rng.pick(TOPICS), novel: rng.bool() });
        break;
      case 'poll': {
        const [job, state] = rng.pick(JOBS);
        events.push({ t, kind, job, state });
        break;
      }
      case 'progress':
      case 'compact':
        events.push({ t, kind });
        break;
      case 'change':
        events.push({ t, kind, artifact: rng.pick(ARTIFACTS), rev: rng.pick(REVS) });
        break;
      case 'verify':
      case 'claim':
        events.push({
          t,
          kind,
          artifact: rng.pick(ARTIFACTS),
          rev: rng.pick(REVS),
          check: rng.pick(CHECKS),
          pass: rng.bool(),
        });
        break;
      case 'wait_start': {
        waitCounter += 1;
        const id = `w${waitCounter}`;
        events.push({ t, kind, id, reason: rng.pick(['approval', 'job', 'external']) });
        openWait = id;
        break;
      }
      case 'finish':
        events.push({ t, kind });
        return { schema: 'pp@1', nowMs, events };
    }
  }
  return { schema: 'pp@1', nowMs, events };
}

const ACTIONS: readonly PpAction[] = [
  'wait_user',
  'wait_external',
  'reconcile',
  'done',
  'await_event',
  'change_strategy',
  'continue',
];
const FLAGS: readonly PpFlag[] = [
  'contradiction',
  'unsupported',
  'repeat_reads',
  'stagnant_search',
  'excessive_polling',
  'exploration_limit',
];

describe('property tests (seeded)', () => {
  it('optimized analyzer matches naive reference on random valid inputs', () => {
    let checked = 0;
    for (let seed = 1; seed <= 25; seed += 1) {
      const rng = new Rng(seed * 7919);
      for (let n = 0; n < 40; n += 1) {
        const input = generateValidInput(rng);
        const expected = naiveAnalyze(
          input as unknown as { nowMs: number; events: never[] },
        );
        const actual = analyze(input);
        assert.deepEqual(actual, expected, `seed ${seed} input ${n}`);
        assert.ok(ACTIONS.includes(actual.action));
        for (const flag of actual.flags) assert.ok(FLAGS.includes(flag));
        const sorted = [...actual.flags].sort();
        assert.deepEqual(actual.flags, sorted);
        checked += 1;
      }
    }
    assert.ok(checked >= 1000);
  });

  it('mutated inputs never crash with non-typed errors or hang', () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const rng = new Rng(seed * 104729);
      for (let n = 0; n < 50; n += 1) {
        const input = generateValidInput(rng) as unknown as {
          nowMs: unknown;
          events: Array<Record<string, unknown>>;
        };
        const mutations = 1 + rng.int(3);
        for (let m = 0; m < mutations; m += 1) {
          const target = rng.pick([
            () => {
              input.nowMs = rng.pick([null, 'x', -1, 1.5, Number.MAX_SAFE_INTEGER + 1]);
            },
            () => {
              const objects = input.events.filter(
                (e): e is Record<string, unknown> =>
                  typeof e === 'object' && e !== null && !Array.isArray(e),
              );
              if (objects.length > 0) {
                const event = rng.pick(objects);
                const field = rng.pick(['t', 'kind', 'file', 'rev', 'lo', 'hi', 'id', 'pass']);
                event[field] = rng.pick([null, 'x', -1, 1.5, {}, []]);
              }
            },
            () => {
              const objects = input.events.filter(
                (e): e is Record<string, unknown> =>
                  typeof e === 'object' && e !== null && !Array.isArray(e),
              );
              if (objects.length > 0) {
                rng.pick(objects).extraKey = true;
              }
            },
            () => {
              input.events.push(
                rng.pick([null, 42, 'x', [], { t: 0, kind: 'bogus' }]) as Record<string, unknown>,
              );
            },
          ]);
          target();
        }
        try {
          const output = analyze(input);
          assert.equal(output.schema, 'pp@1');
          assert.ok(ACTIONS.includes(output.action));
        } catch (error) {
          assert.ok(
            error instanceof InvalidInputError,
            `expected InvalidInputError, got ${String(error)}`,
          );
        }
      }
    }
  });
});
