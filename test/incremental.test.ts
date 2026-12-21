import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { analyze, IncrementalAnalyzer, InvalidInputError } from '../src/index.js';

const fixturesDir = fileURLToPath(new URL('../../fixtures/', import.meta.url));

interface Fixture {
  label: string;
  input?: { nowMs: number; events: unknown[] };
  expect: { exit: number };
}

const positiveFixtures = readdirSync(fixturesDir)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => JSON.parse(readFileSync(join(fixturesDir, file), 'utf8')) as Fixture)
  .filter((fixture) => fixture.expect.exit === 0 && fixture.input !== undefined);

describe('incremental analyzer', () => {
  for (const fixture of positiveFixtures) {
    it(`matches batch analysis for ${fixture.label}`, () => {
      const input = fixture.input as { nowMs: number; events: unknown[] };
      const incremental = new IncrementalAnalyzer(input.nowMs);
      for (const event of input.events) incremental.push(event);
      assert.deepEqual(incremental.snapshot(), analyze(input));
      assert.equal(incremental.eventCount, input.events.length);
    });
  }

  it('supports snapshots without double-counting an open wait', () => {
    const start = { t: 10, kind: 'wait_start', id: 'w', reason: 'approval' };
    const end = { t: 20, kind: 'wait_end', id: 'w' };
    const incremental = new IncrementalAnalyzer(100);
    incremental.push(start);
    assert.deepEqual(
      incremental.snapshot(),
      analyze({ schema: 'pp@1', nowMs: 100, events: [start] }),
    );
    incremental.push(end);
    assert.deepEqual(
      incremental.snapshot(),
      analyze({ schema: 'pp@1', nowMs: 100, events: [start, end] }),
    );
  });

  it('rejects invalid event sequences and decreasing timestamps', () => {
    const unmatched = new IncrementalAnalyzer(100);
    assert.throws(
      () => unmatched.push({ t: 1, kind: 'wait_end', id: 'x' }),
      InvalidInputError,
    );

    const decreasing = new IncrementalAnalyzer(100);
    decreasing.push({ t: 5, kind: 'progress' });
    assert.throws(() => decreasing.push({ t: 4, kind: 'progress' }), InvalidInputError);

    const finished = new IncrementalAnalyzer(100);
    finished.push({ t: 1, kind: 'finish' });
    assert.throws(() => finished.push({ t: 2, kind: 'progress' }), InvalidInputError);
  });

  it('enforces configured event limits and timestamps', () => {
    const limited = new IncrementalAnalyzer(100, { maxEvents: 2 });
    limited.push({ t: 1, kind: 'progress' });
    limited.push({ t: 2, kind: 'progress' });
    assert.throws(() => limited.push({ t: 3, kind: 'progress' }), InvalidInputError);
    assert.throws(() => new IncrementalAnalyzer(-1), InvalidInputError);
  });
});
