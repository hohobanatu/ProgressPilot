import { AnalyzerEngine, type EngineOptions } from './engine.js';
import type { PpOutput } from './types.js';
import { parseEvent } from './validate.js';

export type IncrementalOptions = EngineOptions;

/**
 * Incremental pp@1 analyzer. Events are validated and applied one at a time;
 * no event history is retained. Call snapshot() for the current advisory
 * result. After an InvalidInputError, discard the analyzer instance.
 */
export class IncrementalAnalyzer {
  private readonly engine: AnalyzerEngine;
  private prevT = 0;
  private count = 0;

  constructor(nowMs: number, options: IncrementalOptions = {}) {
    this.engine = new AnalyzerEngine(nowMs, options);
  }

  get eventCount(): number {
    return this.count;
  }

  push(raw: unknown): void {
    const event = parseEvent(raw, this.engine.nowMs, this.prevT);
    this.engine.pushValidated(event);
    this.prevT = event.t;
    this.count += 1;
  }

  snapshot(): PpOutput {
    return this.engine.snapshot();
  }
}
