import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { analyze } from '../src/index.js';

const cliPath = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));

let dir: string;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'pp-cli-test-'));
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runCli(args: string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });
}

function writeInput(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

describe('CLI', () => {
  it('valid input exits 0 with exactly one compact JSON line', () => {
    const input = {
      schema: 'pp@1',
      nowMs: 100,
      events: [{ t: 1, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 10 }],
    };
    const path = writeInput('valid.json', JSON.stringify(input));
    const result = runCli(['check', '--input', path]);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, `${JSON.stringify(analyze(input))}\n`);
    assert.equal(result.stdout.trim().split('\n').length, 1);
  });

  it('findings still exit 0', () => {
    const input = {
      schema: 'pp@1',
      nowMs: 100,
      events: [
        { t: 1, kind: 'verify', artifact: 'a', rev: 'r', check: 'c', pass: false },
        { t: 2, kind: 'claim', artifact: 'a', rev: 'r', check: 'c', pass: true },
      ],
    };
    const path = writeInput('findings.json', JSON.stringify(input));
    const result = runCli(['check', '--input', path]);
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).action, 'reconcile');
  });

  it('malformed JSON exits 3 with INVALID_INPUT', () => {
    const path = writeInput('malformed.json', '{not json');
    const result = runCli(['check', '--input', path]);
    assert.equal(result.status, 3);
    assert.equal(result.stdout, '{"error":"INVALID_INPUT"}\n');
    assert.equal(result.stderr, '');
  });

  it('invalid input exits 3 with INVALID_INPUT', () => {
    const path = writeInput(
      'invalid.json',
      JSON.stringify({ schema: 'pp@1', nowMs: 5, events: [{ t: 1, kind: 'wait_end', id: 'x' }] }),
    );
    const result = runCli(['check', '--input', path]);
    assert.equal(result.status, 3);
    assert.equal(result.stdout, '{"error":"INVALID_INPUT"}\n');
  });

  it('missing file exits 2 with IO_OR_INTERNAL', () => {
    const result = runCli(['check', '--input', join(dir, 'does-not-exist.json')]);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '{"error":"IO_OR_INTERNAL"}\n');
  });

  it('wrong usage exits 2 with IO_OR_INTERNAL', () => {
    const result = runCli([]);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '{"error":"IO_OR_INTERNAL"}\n');
  });

  it('output contains no stack traces or filesystem paths', () => {
    const path = writeInput('invalid2.json', JSON.stringify({ schema: 'wrong' }));
    const result = runCli(['check', '--input', path]);
    assert.equal(result.status, 3);
    assert.ok(!result.stdout.includes(cliPath));
    assert.ok(!result.stdout.includes(dir));
    assert.ok(!result.stdout.includes('\n    at '));
    assert.ok(!result.stderr.includes('\n    at '));
  });
});
