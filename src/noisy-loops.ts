import { analyze } from './analyze.js';
import type { PpEvent, PpOutput } from './types.js';
import { parseInput } from './validate.js';

export interface NoisyLoop {
  startIndex: number;
  endIndex: number;
  cycle: PpEvent['kind'][];
  repetitions: number;
  advisory: 'change_strategy';
}

export interface NoisyLoopOutput {
  schema: 'pp@1-noisy-loops@1';
  output: PpOutput;
  loops: NoisyLoop[];
}

const ELIGIBLE_KINDS = new Set(['read', 'search', 'poll']);
const MIN_REPETITIONS = 3;
const MAX_CYCLE_LENGTH = 3;

/** Detects repeated read/search/poll cycles as heuristics, never as proof. */
export function detectNoisyLoops(input: unknown): NoisyLoopOutput {
  const { events } = parseInput(input);
  const loops: NoisyLoop[] = [];
  let index = 0;

  while (index < events.length) {
    const first = events[index] as PpEvent;
    if (!ELIGIBLE_KINDS.has(first.kind)) {
      index += 1;
      continue;
    }

    let matched = false;
    for (
      let length = 1;
      length <= MAX_CYCLE_LENGTH && index + length * MIN_REPETITIONS <= events.length;
      length += 1
    ) {
      const cycle = events
        .slice(index, index + length)
        .map((event) => event.kind);
      let repetitions = 1;
      while (index + (repetitions + 1) * length <= events.length) {
        const matches = events
          .slice(index + repetitions * length, index + (repetitions + 1) * length)
          .every((event, offset) => event.kind === cycle[offset]);
        if (!matches) break;
        repetitions += 1;
      }
      if (repetitions >= MIN_REPETITIONS) {
        const endIndex = index + repetitions * length - 1;
        loops.push({
          startIndex: index,
          endIndex,
          cycle,
          repetitions,
          advisory: 'change_strategy',
        });
        index = endIndex + 1;
        matched = true;
        break;
      }
    }
    if (!matched) index += 1;
  }

  return { schema: 'pp@1-noisy-loops@1', output: analyze(input), loops };
}
