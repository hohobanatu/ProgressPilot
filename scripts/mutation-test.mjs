// Mutation testing: applies deliberate bugs to a scratch copy of src/ and
// verifies the test suite catches each one. Writes artifacts/mutation-results.json.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const work = join(tmpdir(), `pp-mutation-${process.pid}`);
const artifacts = join(root, 'artifacts');
mkdirSync(artifacts, { recursive: true });

const mutations = [
  {
    name: 'repeat-reads threshold 3 -> 4',
    file: 'src/analyze.ts',
    find: 'const REPEAT_READ_LIMIT = 3;',
    replace: 'const REPEAT_READ_LIMIT = 4;',
  },
  {
    name: 'excessive-polling threshold 4 -> 3',
    file: 'src/analyze.ts',
    find: 'const EXCESSIVE_POLL_LIMIT = 4;',
    replace: 'const EXCESSIVE_POLL_LIMIT = 3;',
  },
  {
    name: 'stagnant-search threshold 3 -> 2',
    file: 'src/analyze.ts',
    find: 'const STAGNANT_SEARCH_LIMIT = 3;',
    replace: 'const STAGNANT_SEARCH_LIMIT = 2;',
  },
  {
    name: 'exploration-limit threshold 15 -> 16',
    file: 'src/analyze.ts',
    find: 'const EXPLORATION_LIMIT = 15;',
    replace: 'const EXPLORATION_LIMIT = 16;',
  },
  {
    name: 'open wait interval off-by-one',
    file: 'src/analyze.ts',
    find: 'waitingMs += nowMs - openWaitStart;',
    replace: 'waitingMs += nowMs - openWaitStart - 1;',
  },
  {
    name: 'activeMs ignores waiting time',
    file: 'src/analyze.ts',
    find: 'activeMs: elapsedMs - waitingMs,',
    replace: 'activeMs: elapsedMs,',
  },
  {
    name: 'claim contradiction comparison inverted',
    file: 'src/analyze.ts',
    find: '} else if (latest.pass !== ev.pass) {',
    replace: '} else if (latest.pass === ev.pass) {',
  },
  {
    name: 'revision change keeps old read ranges',
    file: 'src/analyze.ts',
    find: 'if (fs === undefined || fs.rev !== ev.rev) {',
    replace: 'if (fs === undefined) {',
  },
  {
    name: 'compact resets investigation counter',
    file: 'src/analyze.ts',
    find: 'for (const fs of files.values()) fs.ranges.clear();',
    replace: 'for (const fs of files.values()) fs.ranges.clear();\n        investigation = 0;',
  },
  {
    name: 'change does not invalidate verify evidence',
    file: 'src/analyze.ts',
    find: 'art.verifies.clear();',
    replace: '',
  },
  {
    name: 'flags not sorted',
    file: 'src/analyze.ts',
    find: 'flags.sort();',
    replace: '',
  },
  {
    name: 'interval adjacency not merged',
    file: 'src/intervals.ts',
    find: 'if (pred !== null && pred.hi + 1 >= nLo) {',
    replace: 'if (pred !== null && pred.hi >= nLo) {',
  },
];

for (const entry of ['package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json', 'tsconfig.test.json']) {
  cpSync(join(root, entry), join(work, entry));
}
for (const dir of ['src', 'test', 'fixtures']) {
  cpSync(join(root, dir), join(work, dir), { recursive: true });
}
symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), 'dir');

const results = [];
for (const mutation of mutations) {
  const path = join(work, mutation.file);
  const original = readFileSync(path, 'utf8');
  const occurrences = original.split(mutation.find).length - 1;
  if (occurrences !== 1) {
    results.push({ ...mutation, caught: false, error: `pattern occurs ${occurrences} times` });
    continue;
  }
  writeFileSync(path, original.replace(mutation.find, mutation.replace), 'utf8');
  const run = spawnSync('npm', ['test'], { cwd: work, encoding: 'utf8' });
  const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  const failed = /# fail [1-9]/.test(output);
  const failingTests = [...output.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  results.push({
    name: mutation.name,
    file: mutation.file,
    caught: failed,
    exitCode: run.status,
    failingTests: failingTests.slice(0, 10),
  });
  writeFileSync(path, original, 'utf8');
  console.log(`${failed ? 'CAUGHT' : 'SURVIVED'}: ${mutation.name}`);
}

rmSync(work, { recursive: true, force: true });

const survived = results.filter((r) => !r.caught);
const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  total: results.length,
  caught: results.length - survived.length,
  survived: survived.length,
  results,
};
writeFileSync(join(artifacts, 'mutation-results.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`mutation testing: ${report.caught}/${report.total} caught`);
if (survived.length > 0) {
  console.log(`survived: ${survived.map((s) => s.name).join('; ')}`);
  process.exit(1);
}
