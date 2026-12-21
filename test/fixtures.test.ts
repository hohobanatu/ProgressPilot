import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';

const fixturesDir = fileURLToPath(new URL('../../fixtures/', import.meta.url));
const cliPath = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));

interface Fixture {
  label: string;
  pair?: string;
  input?: unknown;
  raw?: string;
  expect: { exit: number; output: unknown };
}

let dir: string;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'pp-fixtures-'));
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

const files = readdirSync(fixturesDir)
  .filter((file) => file.endsWith('.json'))
  .sort();

describe('deterministic labeled fixtures', () => {
  assert.ok(files.length >= 40, 'expected at least 40 fixture files');
  for (const file of files) {
    it(file, () => {
      const fixture = JSON.parse(
        readFileSync(join(fixturesDir, file), 'utf8'),
      ) as Fixture;
      const content = fixture.raw !== undefined ? fixture.raw : JSON.stringify(fixture.input);
      const path = join(dir, file);
      writeFileSync(path, content, 'utf8');
      const result = spawnSync(process.execPath, [cliPath, 'check', '--input', path], {
        encoding: 'utf8',
      });
      assert.equal(result.status, fixture.expect.exit, `exit code for ${fixture.label}`);
      assert.equal(result.stderr, '', `stderr for ${fixture.label}`);
      assert.equal(
        result.stdout.trim().split('\n').length,
        1,
        `exactly one output line for ${fixture.label}`,
      );
      assert.deepEqual(
        JSON.parse(result.stdout),
        fixture.expect.output,
        `output for ${fixture.label}`,
      );
    });
  }
});
