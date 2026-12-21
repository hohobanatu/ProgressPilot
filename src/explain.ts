import { AnalyzerEngine, type EngineObservation } from './engine.js';
import type { PpOutput } from './types.js';
import { parseInput } from './validate.js';

export interface PpExplanationEntry {
  code: string;
  eventIndex: number;
}

export interface PpExplanation {
  schema: 'pp@1-explain@1';
  output: PpOutput;
  facts: PpExplanationEntry[];
  heuristics: PpExplanationEntry[];
}

function factCode(observation: EngineObservation): string {
  const event = observation.event;
  switch (event.kind) {
    case 'read':
      if (observation.coverage === 'full') return 'fact.read.repeat';
      if (observation.coverage === 'partial') return 'fact.read.partial';
      return 'fact.read.new';
    case 'search':
      return event.novel ? 'fact.search.novel' : 'fact.search.non_novel';
    case 'poll':
      return observation.investigationReset
        ? 'fact.poll.changed'
        : 'fact.poll.unchanged';
    case 'claim':
      return `fact.claim.${observation.claim ?? 'unsupported'}`;
    default:
      return `fact.${event.kind}`;
  }
}

/**
 * Produces the same advisory output as analyze(), plus zero-based event-indexed
 * observations. facts describe event outcomes; heuristics describe flag and
 * action decisions derived from those facts.
 */
export function explain(input: unknown): PpExplanation {
  const { nowMs, events } = parseInput(input);
  const engine = new AnalyzerEngine(nowMs);
  const facts: PpExplanationEntry[] = [];
  const heuristics: PpExplanationEntry[] = [];

  for (const event of events) {
    const observation = engine.pushValidated(event, true);
    facts.push({ code: factCode(observation), eventIndex: observation.index });
    for (const flag of observation.newFlags) {
      heuristics.push({ code: `flag.${flag}`, eventIndex: observation.index });
    }
  }

  const output = engine.snapshot();
  heuristics.push({
    code: `action.${output.action}`,
    eventIndex: events.length === 0 ? -1 : events.length - 1,
  });

  return { schema: 'pp@1-explain@1', output, facts, heuristics };
}
