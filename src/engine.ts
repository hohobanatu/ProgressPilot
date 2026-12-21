import { invalid } from './errors.js';
import { IntervalSet, type Coverage } from './intervals.js';
import type {
  PpAction,
  PpEvent,
  PpFlag,
  PpOutput,
  WaitReason,
} from './types.js';

interface FileState {
  rev: string;
  ranges: IntervalSet;
}

interface VerifyResult {
  rev: string;
  pass: boolean;
}

interface ArtifactState {
  changeRev: string | null;
  verifies: Map<string, VerifyResult>;
}

export interface EngineOptions {
  maxEvents?: number;
  maxIntervals?: number;
}

export type ClaimObservation = 'supported' | 'unsupported' | 'contradiction';

export interface EngineObservation {
  index: number;
  event: PpEvent;
  coverage: Coverage | null;
  claim: ClaimObservation | null;
  investigationReset: boolean;
  newFlags: PpFlag[];
  clearedFlags: PpFlag[];
}

const EXPLORATION_LIMIT = 15;
const REPEAT_READ_LIMIT = 3;
const STAGNANT_SEARCH_LIMIT = 3;
const EXCESSIVE_POLL_LIMIT = 4;
const DEFAULT_MAX_EVENTS = 100000;
const DEFAULT_MAX_INTERVALS = 100000;

/**
 * Stateful pp@1 transition engine. It retains derived state, never event
 * history, and is shared by batch analysis, incremental analysis, and
 * explanation generation.
 */
export class AnalyzerEngine {
  readonly nowMs: number;
  private readonly maxEvents: number;
  private readonly maxIntervals: number;
  private readonly files = new Map<string, FileState>();
  private readonly artifacts = new Map<string, ArtifactState>();
  private readonly jobs = new Map<string, string>();
  private readonly waitIds = new Set<string>();

  private waitingMs = 0;
  private repeatReads = 0;
  private partialReads = 0;
  private contradictions = 0;
  private unsupported = 0;
  private investigation = 0;
  private repeatCount = 0;
  private stagnantSearch = false;
  private excessivePolling = false;

  private searchRunTopic: string | null = null;
  private searchRunCount = 0;
  private pollRunJob: string | null = null;
  private pollRunState: string | null = null;
  private pollRunCount = 0;

  private openWaitId: string | null = null;
  private openWaitReason: WaitReason | null = null;
  private openWaitStart = 0;
  private finished = false;

  private eventCount = 0;
  private firstEventT: number | null = null;
  private prevT = 0;
  private resetObserved = false;

  constructor(nowMs: number, options: EngineOptions = {}) {
    if (typeof nowMs !== 'number' || !Number.isSafeInteger(nowMs) || nowMs < 0) invalid();
    const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    const maxIntervals = options.maxIntervals ?? DEFAULT_MAX_INTERVALS;
    if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) invalid();
    if (!Number.isSafeInteger(maxIntervals) || maxIntervals < 1) invalid();
    this.nowMs = nowMs;
    this.maxEvents = maxEvents;
    this.maxIntervals = maxIntervals;
  }

  pushValidated(ev: PpEvent, observe = false): EngineObservation {
    if (this.eventCount >= this.maxEvents) invalid();
    if (ev.t > this.nowMs || (this.eventCount > 0 && ev.t < this.prevT)) invalid();
    if (this.finished) invalid();
    if (
      this.openWaitId !== null &&
      (ev.kind !== 'wait_end' || ev.id !== this.openWaitId)
    ) {
      invalid();
    }
    if (ev.kind === 'wait_end' && this.openWaitId === null) invalid();
    if (ev.kind === 'wait_start' && this.waitIds.has(ev.id)) invalid();

    const beforeFlags = observe ? this.currentFlags() : [];
    const index = this.eventCount;
    if (index === 0) this.firstEventT = ev.t;
    this.prevT = ev.t;
    this.eventCount += 1;
    this.resetObserved = false;

    let coverage: Coverage | null = null;
    let claim: ClaimObservation | null = null;
    const kind = ev.kind;

    if (kind !== 'search' || ev.novel) {
      this.searchRunTopic = null;
      this.searchRunCount = 0;
    }
    if (kind !== 'poll') {
      this.pollRunJob = null;
      this.pollRunState = null;
      this.pollRunCount = 0;
    }

    switch (kind) {
      case 'wait_start': {
        this.waitIds.add(ev.id);
        this.openWaitId = ev.id;
        this.openWaitReason = ev.reason;
        this.openWaitStart = ev.t;
        break;
      }
      case 'wait_end': {
        if (this.openWaitId === null) invalid();
        this.waitingMs += ev.t - this.openWaitStart;
        this.openWaitId = null;
        this.openWaitReason = null;
        break;
      }
      case 'read': {
        this.investigation += 1;
        let fs = this.files.get(ev.file);
        if (fs === undefined || fs.rev !== ev.rev) {
          fs = { rev: ev.rev, ranges: new IntervalSet() };
          this.files.set(ev.file, fs);
        }
        coverage = fs.ranges.coverage(ev.lo, ev.hi);
        if (coverage === 'full') {
          this.repeatReads += 1;
          this.repeatCount += 1;
        } else if (coverage === 'partial') {
          this.partialReads += 1;
        }
        fs.ranges.add(ev.lo, ev.hi);
        if (fs.ranges.size > this.maxIntervals) invalid();
        break;
      }
      case 'search': {
        if (ev.novel) {
          this.resetInvestigation();
        } else {
          this.investigation += 1;
          if (this.searchRunTopic === ev.topic) {
            this.searchRunCount += 1;
          } else {
            this.searchRunTopic = ev.topic;
            this.searchRunCount = 1;
          }
          if (this.searchRunCount >= STAGNANT_SEARCH_LIMIT) this.stagnantSearch = true;
        }
        break;
      }
      case 'poll': {
        const last = this.jobs.get(ev.job);
        if (last === undefined || last !== ev.state) {
          this.jobs.set(ev.job, ev.state);
          this.resetInvestigation();
        } else {
          this.investigation += 1;
        }
        if (this.pollRunJob === ev.job && this.pollRunState === ev.state) {
          this.pollRunCount += 1;
        } else {
          this.pollRunJob = ev.job;
          this.pollRunState = ev.state;
          this.pollRunCount = 1;
        }
        if (this.pollRunCount >= EXCESSIVE_POLL_LIMIT) this.excessivePolling = true;
        break;
      }
      case 'progress': {
        this.resetInvestigation();
        break;
      }
      case 'change': {
        this.resetInvestigation();
        let art = this.artifacts.get(ev.artifact);
        if (art === undefined) {
          art = { changeRev: null, verifies: new Map() };
          this.artifacts.set(ev.artifact, art);
        }
        art.changeRev = ev.rev;
        art.verifies.clear();
        this.files.delete(ev.artifact);
        break;
      }
      case 'verify': {
        this.resetInvestigation();
        let art = this.artifacts.get(ev.artifact);
        if (art === undefined) {
          art = { changeRev: null, verifies: new Map() };
          this.artifacts.set(ev.artifact, art);
        }
        art.verifies.set(ev.check, { rev: ev.rev, pass: ev.pass });
        break;
      }
      case 'claim': {
        const art = this.artifacts.get(ev.artifact);
        const latest = art?.verifies.get(ev.check);
        if (latest === undefined) {
          this.unsupported += 1;
          claim = 'unsupported';
        } else if (latest.rev !== ev.rev) {
          this.unsupported += 1;
          claim = 'unsupported';
        } else if (
          art !== undefined &&
          art.changeRev !== null &&
          art.changeRev !== ev.rev
        ) {
          this.unsupported += 1;
          claim = 'unsupported';
        } else if (latest.pass !== ev.pass) {
          this.contradictions += 1;
          claim = 'contradiction';
        } else {
          claim = 'supported';
        }
        break;
      }
      case 'compact': {
        for (const fs of this.files.values()) fs.ranges.clear();
        break;
      }
      case 'finish': {
        this.finished = true;
        break;
      }
    }

    const afterFlags = observe ? this.currentFlags() : [];
    return {
      index,
      event: ev,
      coverage,
      claim,
      investigationReset: this.resetObserved,
      newFlags: observe
        ? afterFlags.filter((flag) => !beforeFlags.includes(flag))
        : [],
      clearedFlags: observe
        ? beforeFlags.filter((flag) => !afterFlags.includes(flag))
        : [],
    };
  }

  snapshot(): PpOutput {
    const waitingMs =
      this.waitingMs +
      (this.openWaitId === null ? 0 : this.nowMs - this.openWaitStart);
    const elapsedMs = this.firstEventT === null ? 0 : this.nowMs - this.firstEventT;
    const flags = this.currentFlags();

    let action: PpAction;
    if (this.openWaitId !== null && this.openWaitReason === 'approval') {
      action = 'wait_user';
    } else if (this.openWaitId !== null) {
      action = 'wait_external';
    } else if (this.contradictions > 0 || this.unsupported > 0) {
      action = 'reconcile';
    } else if (this.finished) {
      action = 'done';
    } else if (this.excessivePolling) {
      action = 'await_event';
    } else if (flags.length > 0) {
      action = 'change_strategy';
    } else {
      action = 'continue';
    }

    return {
      schema: 'pp@1',
      elapsedMs,
      waitingMs,
      activeMs: elapsedMs - waitingMs,
      repeatReads: this.repeatReads,
      partialReads: this.partialReads,
      contradictions: this.contradictions,
      unsupported: this.unsupported,
      investigations: this.investigation,
      flags,
      action,
    };
  }

  private resetInvestigation(): void {
    this.investigation = 0;
    this.repeatCount = 0;
    this.stagnantSearch = false;
    this.excessivePolling = false;
    this.resetObserved = true;
  }

  private currentFlags(): PpFlag[] {
    const flags: PpFlag[] = [];
    if (this.contradictions > 0) flags.push('contradiction');
    if (this.unsupported > 0) flags.push('unsupported');
    if (this.repeatCount >= REPEAT_READ_LIMIT) flags.push('repeat_reads');
    if (this.stagnantSearch) flags.push('stagnant_search');
    if (this.excessivePolling) flags.push('excessive_polling');
    if (this.investigation >= EXPLORATION_LIMIT) flags.push('exploration_limit');
    flags.sort();
    return flags;
  }
}
