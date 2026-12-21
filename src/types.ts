export type Schema = 'pp@1';

export type WaitReason = 'approval' | 'job' | 'external';

export interface WaitStartEvent {
  t: number;
  kind: 'wait_start';
  id: string;
  reason: WaitReason;
}

export interface WaitEndEvent {
  t: number;
  kind: 'wait_end';
  id: string;
}

export interface ReadEvent {
  t: number;
  kind: 'read';
  file: string;
  rev: string;
  lo: number;
  hi: number;
}

export interface SearchEvent {
  t: number;
  kind: 'search';
  topic: string;
  novel: boolean;
}

export interface PollEvent {
  t: number;
  kind: 'poll';
  job: string;
  state: string;
}

export interface ProgressEvent {
  t: number;
  kind: 'progress';
}

export interface ChangeEvent {
  t: number;
  kind: 'change';
  artifact: string;
  rev: string;
}

export interface VerifyEvent {
  t: number;
  kind: 'verify';
  artifact: string;
  rev: string;
  check: string;
  pass: boolean;
}

export interface ClaimEvent {
  t: number;
  kind: 'claim';
  artifact: string;
  rev: string;
  check: string;
  pass: boolean;
}

export interface CompactEvent {
  t: number;
  kind: 'compact';
}

export interface FinishEvent {
  t: number;
  kind: 'finish';
}

export type PpEvent =
  | WaitStartEvent
  | WaitEndEvent
  | ReadEvent
  | SearchEvent
  | PollEvent
  | ProgressEvent
  | ChangeEvent
  | VerifyEvent
  | ClaimEvent
  | CompactEvent
  | FinishEvent;

export interface PpInput {
  schema: Schema;
  nowMs: number;
  events: PpEvent[];
}

export type PpFlag =
  | 'contradiction'
  | 'unsupported'
  | 'repeat_reads'
  | 'stagnant_search'
  | 'excessive_polling'
  | 'exploration_limit';

export type PpAction =
  | 'wait_user'
  | 'wait_external'
  | 'reconcile'
  | 'done'
  | 'await_event'
  | 'change_strategy'
  | 'continue';

export interface PpOutput {
  schema: Schema;
  elapsedMs: number;
  waitingMs: number;
  activeMs: number;
  repeatReads: number;
  partialReads: number;
  contradictions: number;
  unsupported: number;
  investigations: number;
  flags: PpFlag[];
  action: PpAction;
}
