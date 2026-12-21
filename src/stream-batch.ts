import { createReadStream, statSync } from 'node:fs';
import { analyze } from './analyze.js';
import { InvalidInputError } from './errors.js';
import { withinJsonDepth } from './json.js';

const MAX_STREAM_LINE_BYTES = 1024 * 1024;
const MAX_STREAM_LINES = 100000;

type WriteLine = (value: unknown) => void;

/**
 * Streaming JSONL batch runner. Memory is bounded by the largest accepted
 * line, not by file size. Invalid records are reported without stopping later
 * records; after an I/O failure the partial output is retained and exit 2 is
 * returned.
 */
export async function runStreamBatch(file: string, writeLine: WriteLine): Promise<number> {
  try {
    if (!statSync(file).isFile()) {
      writeLine({ error: 'IO_OR_INTERNAL' });
      return 2;
    }
  } catch {
    writeLine({ error: 'IO_OR_INTERNAL' });
    return 2;
  }

  const stream = createReadStream(file);
  let exitCode = 0;
  let lineNumber = 1;
  let parts: Buffer[] = [];
  let size = 0;
  let tooLong = false;
  let pending = false;

  const handleLine = (raw: string | null): boolean => {
    if (lineNumber > MAX_STREAM_LINES) return false;
    if (raw === null) {
      writeLine({ line: lineNumber, error: 'INVALID_INPUT' });
      if (exitCode === 0) exitCode = 3;
      lineNumber += 1;
      return true;
    }
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    try {
      if (!withinJsonDepth(line)) throw new InvalidInputError();
      const input: unknown = JSON.parse(line);
      writeLine({ line: lineNumber, output: analyze(input) });
    } catch (error) {
      if (error instanceof InvalidInputError || error instanceof SyntaxError) {
        writeLine({ line: lineNumber, error: 'INVALID_INPUT' });
        if (exitCode === 0) exitCode = 3;
      } else {
        writeLine({ line: lineNumber, error: 'IO_OR_INTERNAL' });
        exitCode = 2;
      }
    }
    lineNumber += 1;
    return true;
  };

  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(0x0a, start);
        const end = newline === -1 ? chunk.length : newline;
        const segment = chunk.subarray(start, end);
        if (!tooLong) {
          if (size + segment.length > MAX_STREAM_LINE_BYTES) {
            tooLong = true;
            parts = [];
            size = 0;
          } else {
            parts.push(segment);
            size += segment.length;
          }
        }
        if (segment.length > 0) pending = true;
        if (newline === -1) break;

        const raw = tooLong ? null : Buffer.concat(parts, size).toString('utf8');
        if (!handleLine(raw)) {
          stream.destroy();
          writeLine({ error: 'INVALID_INPUT' });
          return 3;
        }
        parts = [];
        size = 0;
        tooLong = false;
        pending = false;
        start = newline + 1;
      }
    }

    if (pending || tooLong) {
      const raw = tooLong ? null : Buffer.concat(parts, size).toString('utf8');
      if (!handleLine(raw)) {
        writeLine({ error: 'INVALID_INPUT' });
        return 3;
      }
    }
  } catch {
    writeLine({ error: 'IO_OR_INTERNAL' });
    return 2;
  }

  return exitCode;
}
