import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { analyze, explain } from '../src/index.js';

const fixturesDir = fileURLToPath(new URL('../../fixtures/', import.meta.url));

interface Fixture {
  label: string;
  input?: unknown;
  expect: { exit: number };
}

const positiveFixtures = readdirSync(fixturesDir)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => JSON.parse(readFileSync(join(fixturesDir, file), 'utf8')) as Fixture)
  .filter((fixture) => fixture.expect.exit === 0 && fixture.input !== undefined);

describe('explanation API', () => {
  for (const fixture of positiveFixtures) {
    it(`preserves batch output for ${fixture.label}`, () => {
      assert.deepEqual(explain(fixture.input).output, analyze(fixture.input));
    });
  }

  it('separates facts from heuristics with event indices', () => {
    const input = {
      schema: 'pp@1',
      nowMs: 10,
      events: [
        { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
        { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      ],
    };
    const result = explain(input);
    assert.equal(result.schema, 'pp@1-explain@1');
    assert.deepEqual(result.facts, [
      { code: 'fact.verify', eventIndex: 0 },
      { code: 'fact.claim.contradiction', eventIndex: 1 },
    ]);
    assert.ok(
      result.heuristics.some(
        (entry) => entry.code === 'flag.contradiction' && entry.eventIndex === 1,
      ),
    );
    assert.deepEqual(result.heuristics.at(-1), {
      code: 'action.reconcile',
      eventIndex: 1,
    });
  });

  it('classifies read coverage and handles empty input', () => {
    const reads = explain({
      schema: 'pp@1',
      nowMs: 100,
      events: [
        { t: 1, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 10 },
        { t: 2, kind: 'read', file: 'f', rev: 'v1', lo: 6, hi: 15 },
        { t: 3, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 15 },
      ],
    });
    assert.deepEqual(
      reads.facts.map((entry) => entry.code),
      ['fact.read.new', 'fact.read.partial', 'fact.read.repeat'],
    );

    const empty = explain({ schema: 'pp@1', nowMs: 0, events: [] });
    assert.deepEqual(empty.facts, []);
    assert.deepEqual(empty.heuristics, [{ code: 'action.continue', eventIndex: -1 }]);
  });
});
