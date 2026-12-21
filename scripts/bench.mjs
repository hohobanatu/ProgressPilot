// Deterministic benchmarks for the pp@1 analyzer and CLI.
// Writes artifacts/bench-results.json with raw timings, RSS, versions, counts.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, IncrementalAnalyzer } from '../dist/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = join(root, 'artifacts');
mkdirSync(artifacts, { recursive: true });

class Rng {
  constructor(seed) {
    this.state = seed >>> 0;
  }
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(m) {
    return Math.floor(this.next() * m);
  }
  pick(items) {
    return items[this.int(items.length)];
  }
}

function mixedInput(n, seed) {
  const rng = new Rng(seed);
  const events = [];
  let t = 0;
  for (let i = 0; i < n; i += 1) {
    t += rng.int(10);
    const kind = rng.pick(['read', 'read', 'search', 'poll', 'progress', 'verify', 'claim']);
    if (kind === 'read') {
      const lo = 1 + rng.int(10000);
      events.push({ t, kind, file: rng.pick(['a', 'b', 'c']), rev: 'v1', lo, hi: lo + rng.int(50) });
    } else if (kind === 'search') {
      events.push({ t, kind, topic: rng.pick(['x', 'y']), novel: rng.int(2) === 0 });
    } else if (kind === 'poll') {
      events.push({ t, kind, job: 'j', state: rng.pick(['s1', 's2']) });
    } else if (kind === 'progress') {
      events.push({ t, kind });
    } else {
      events.push({
        t,
        kind,
        artifact: 'art',
        rev: 'r1',
        check: 'c',
        pass: rng.int(2) === 0,
      });
    }
  }
  return { schema: 'pp@1', nowMs: t + 1000, events };
}

function disjointInput(n) {
  const events = [];
  for (let i = 0; i < n; i += 1) {
    events.push({ t: i, kind: 'read', file: 'f', rev: 'v1', lo: i * 3 + 1, hi: i * 3 + 2 });
  }
  return { schema: 'pp@1', nowMs: n + 1000, events };
}

function overlappingInput(n) {
  const events = [];
  for (let i = 0; i < n; i += 1) {
    events.push({ t: i, kind: 'read', file: 'f', rev: 'v1', lo: 1 + (i % 1000), hi: 2000 + (i % 1000) });
  }
  return { schema: 'pp@1', nowMs: n + 1000, events };
}

const workloads = [
  ['mixed', mixedInput],
  ['disjoint-ranges-one-file', disjointInput],
  ['overlapping-ranges-one-file', overlappingInput],
];
const sizes = [1000, 10000, 100000];
const runs = 3;

const results = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  cpus: (await import('node:os')).cpus().length,
  runs,
  benchmarks: [],
};

for (const [name, make] of workloads) {
  for (const size of sizes) {
    const input = make(size, 42);
    analyze(input); // warmup
    const timings = [];
    let output;
    for (let r = 0; r < runs; r += 1) {
      const start = performance.now();
      output = analyze(input);
      timings.push(Number((performance.now() - start).toFixed(3)));
    }
    const entry = {
      workload: name,
      events: size,
      timingsMs: timings,
      rssBytes: process.memoryUsage().rss,
      heapUsedBytes: process.memoryUsage().heapUsed,
      output: {
        investigations: output.investigations,
        repeatReads: output.repeatReads,
        partialReads: output.partialReads,
        flags: output.flags,
        action: output.action,
      },
    };
    results.benchmarks.push(entry);
    console.log(
      `${name} n=${size}: ${timings.join(', ')} ms, rss=${entry.rssBytes} bytes`,
    );
  }
}

// Incremental API benchmark with batch-parity verification.
const incrementalInput = disjointInput(100000);
const incrementalTimings = [];
let incrementalMatchesBatch = true;
for (let r = 0; r < runs; r += 1) {
  const incremental = new IncrementalAnalyzer(incrementalInput.nowMs);
  const start = performance.now();
  for (const event of incrementalInput.events) incremental.push(event);
  const output = incremental.snapshot();
  incrementalTimings.push(Number((performance.now() - start).toFixed(3)));
  incrementalMatchesBatch =
    incrementalMatchesBatch &&
    JSON.stringify(output) === JSON.stringify(analyze(incrementalInput));
}
results.incremental = {
  workload: 'disjoint-ranges-one-file',
  events: 100000,
  timingsMs: incrementalTimings,
  matchesBatch: incrementalMatchesBatch,
  rssBytes: process.memoryUsage().rss,
};
console.log(`incremental disjoint n=100000: ${JSON.stringify(incrementalTimings)}`);

// End-to-end CLI benchmark on the largest disjoint workload.
const big = disjointInput(100000);
const inputPath = join(tmpdir(), `pp-bench-${process.pid}.json`);
writeFileSync(inputPath, JSON.stringify(big), 'utf8');
const cliTimings = [];
for (let r = 0; r < runs; r += 1) {
  const start = performance.now();
  const result = spawnSync(process.execPath, [join(root, 'dist/cli.js'), 'check', '--input', inputPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  cliTimings.push({
    wallMs: Number((performance.now() - start).toFixed(3)),
    exitCode: result.status,
    stdoutBytes: result.stdout.length,
  });
}
results.cli = { workload: 'disjoint-ranges-one-file', events: 100000, runs: cliTimings };
console.log(`cli disjoint n=100000: ${JSON.stringify(cliTimings)}`);

writeFileSync(join(artifacts, 'bench-results.json'), `${JSON.stringify(results, null, 2)}\n`);
console.log(`wrote ${join(artifacts, 'bench-results.json')}`);
