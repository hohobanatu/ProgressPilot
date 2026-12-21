import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analyze,
  analyzeScopes,
  detectNoisyLoops,
  InvalidInputError,
  toOtelLogs,
  unionWaitIntervals,
} from '../src/index.js';

const read = (t: number, file = 'f') => ({
  t,
  kind: 'read',
  file,
  rev: 'v1',
  lo: 1,
  hi: 10,
});

describe('scoped isolation', () => {
  it('keeps identical file histories independent across scopes', () => {
    const scopeA = { task: 't', generation: 'g1', workspace: 'w', actor: 'a' };
    const scopeB = { task: 't', generation: 'g1', workspace: 'w', actor: 'b' };
    const events = [read(1)];
    const result = analyzeScopes({
      schema: 'pp@1-scopes@1',
      nowMs: 100,
      scopes: [
        { ...scopeA, events },
        { ...scopeB, events },
      ],
    });
    assert.equal(result.results.length, 2);
    for (const resultEntry of result.results) {
      assert.equal(resultEntry.output.repeatReads, 0);
      assert.equal(resultEntry.output.investigations, 1);
      assert.deepEqual(
        resultEntry.output,
        analyze({ schema: 'pp@1', nowMs: 100, events }),
      );
    }
  });

  it('rejects duplicate scopes and invalid scope identifiers', () => {
    const scope = { task: 't', generation: 'g', workspace: 'w', actor: 'a', events: [] };
    assert.throws(
      () =>
        analyzeScopes({
          schema: 'pp@1-scopes@1',
          nowMs: 100,
          scopes: [scope, scope],
        }),
      InvalidInputError,
    );
    assert.throws(
      () =>
        analyzeScopes({
          schema: 'pp@1-scopes@1',
          nowMs: 100,
          scopes: [{ ...scope, actor: 'not valid' }],
        }),
      InvalidInputError,
    );
  });

  it('enforces the scope count limit', () => {
    const scopes = Array.from({ length: 1001 }, (_, index) => ({
      task: `t${index}`,
      generation: 'g',
      workspace: 'w',
      actor: 'a',
      events: [],
    }));
    assert.throws(
      () => analyzeScopes({ schema: 'pp@1-scopes@1', nowMs: 100, scopes }),
      InvalidInputError,
    );
  });
});

describe('noisy-loop detection', () => {
  it('detects alternating tool cycles and preserves advisory output', () => {
    const events = [
      read(1, 'a'),
      { t: 2, kind: 'search', topic: 'x', novel: true },
      read(3, 'b'),
      { t: 4, kind: 'search', topic: 'x', novel: true },
      read(5, 'c'),
      { t: 6, kind: 'search', topic: 'x', novel: true },
    ];
    const input = { schema: 'pp@1', nowMs: 100, events };
    const result = detectNoisyLoops(input);
    assert.deepEqual(result.output, analyze(input));
    assert.deepEqual(result.loops, [
      {
        startIndex: 0,
        endIndex: 5,
        cycle: ['read', 'search'],
        repetitions: 3,
        advisory: 'change_strategy',
      },
    ]);
  });

  it('breaks cycles on non-tool events and detects single-kind loops', () => {
    const broken = detectNoisyLoops({
      schema: 'pp@1',
      nowMs: 100,
      events: [
        read(1),
        { t: 2, kind: 'search', topic: 'x', novel: true },
        { t: 3, kind: 'progress' },
        read(4),
        { t: 5, kind: 'search', topic: 'x', novel: true },
        read(6),
        { t: 7, kind: 'search', topic: 'x', novel: true },
      ],
    });
    assert.deepEqual(broken.loops, []);

    const polls = detectNoisyLoops({
      schema: 'pp@1',
      nowMs: 100,
      events: [1, 2, 3, 4].map((t) => ({ t, kind: 'poll', job: 'j', state: 's' })),
    });
    assert.equal(polls.loops.length, 1);
    assert.deepEqual(polls.loops[0]?.cycle, ['poll']);
    assert.equal(polls.loops[0]?.repetitions, 4);
  });
});

describe('OpenTelemetry log export', () => {
  it('exports deterministic nanosecond timestamps and signal attributes', () => {
    const input = {
      schema: 'pp@1',
      nowMs: 10,
      events: [
        read(1),
        { t: 2, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
        { t: 3, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      ],
    };
    const result = toOtelLogs(input);
    assert.equal(result.schema, 'pp@1-otel-logs@1');
    assert.equal(result.resource.attributes['service.name'], 'progresspilot');
    assert.equal(result.logRecords[0]?.timeUnixNano, '1000000');
    assert.equal(result.logRecords[0]?.eventName, 'fact.read.new');
    assert.deepEqual(result.logRecords[0]?.attributes, {
      'pp.event_index': 0,
      'pp.signal': 'fact',
    });
    assert.ok(result.logRecords.some((record) => record.attributes['pp.signal'] === 'heuristic'));
    assert.doesNotThrow(() => JSON.stringify(result));
  });
});

describe('wait interval union', () => {
  it('counts overlapping intervals by union rather than sum', () => {
    const result = unionWaitIntervals({
      nowMs: 200,
      elapsedMs: 200,
      intervals: [
        { startMs: 0, endMs: 100 },
        { startMs: 50, endMs: 150 },
      ],
    });
    assert.equal(result.waitingMs, 150);
    assert.equal(result.activeMs, 50);
    assert.equal(result.knownWaitingMs, 150);
    assert.deepEqual(result.intervals, [{ startMs: 0, endMs: 150 }]);
    assert.deepEqual(result.unknownReasons, []);

    const adjacent = unionWaitIntervals({
      nowMs: 200,
      elapsedMs: 200,
      intervals: [
        { startMs: 0, endMs: 100 },
        { startMs: 100, endMs: 150 },
      ],
    });
    assert.deepEqual(adjacent.intervals, [{ startMs: 0, endMs: 150 }]);
    assert.equal(adjacent.waitingMs, 150);
  });

  it('supports open intervals and explicit unknown timestamps', () => {
    const open = unionWaitIntervals({
      nowMs: 200,
      elapsedMs: 200,
      intervals: [{ startMs: 100, endMs: null, openUntilNowMs: true }],
    });
    assert.equal(open.waitingMs, 100);
    assert.equal(open.activeMs, 100);

    const missing = unionWaitIntervals({
      nowMs: 100,
      elapsedMs: 100,
      intervals: [
        { startMs: null, endMs: 50 },
        { startMs: 10, endMs: 20 },
      ],
    });
    assert.equal(missing.waitingMs, 'unknown');
    assert.equal(missing.activeMs, 'unknown');
    assert.equal(missing.knownWaitingMs, 10);
    assert.deepEqual(missing.unknownReasons, ['missing_start']);

    const ambiguous = unionWaitIntervals({
      nowMs: 100,
      intervals: [{ startMs: 0, endMs: 10, openUntilNowMs: true }],
    });
    assert.deepEqual(ambiguous.unknownReasons, ['ambiguous_end', 'missing_elapsed']);

    const noElapsed = unionWaitIntervals({ nowMs: 100, intervals: [] });
    assert.equal(noElapsed.waitingMs, 0);
    assert.equal(noElapsed.activeMs, 'unknown');
    assert.deepEqual(noElapsed.unknownReasons, ['missing_elapsed']);
  });

  it('rejects inconsistent intervals', () => {
    assert.throws(
      () => unionWaitIntervals({ nowMs: 100, intervals: [{ startMs: 20, endMs: 10 }] }),
      InvalidInputError,
    );
  });
});
