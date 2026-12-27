export type AgentStatus = 'waiting' | 'working' | 'needs-you' | 'done' | 'failed' | 'skipped' | 'stopped';
export type MissionStatus = 'planning' | 'draft' | 'running' | 'review' | 'done' | 'stopped' | 'failed';

export interface Ask {
  type: 'command' | 'fetch' | 'question' | 'budget';
  text: string;
}
export interface AgentSpec {
  id: string;
  role: string;
  task: string;
  deps: string[];
  /** Empty means the mission's model. */
  provider: string;
  position?: { x: number; y: number };
}
export interface Agent extends AgentSpec {
  kind: 'worker' | 'reviewer';
  status: AgentStatus;
  used: number;
  turns: number;
  result?: string;
  error?: string;
  ask?: Ask;
  live?: string;
}
export interface MissionEvent {
  t: number;
  agent?: string;
  type: 'status' | 'tool' | 'note' | 'info' | 'error';
  text: string;
  status?: AgentStatus;
  detail?: string;
}
export interface Note { t: number; from: string; text: string }
export interface Mission {
  id: number;
  goal: string;
  status: MissionStatus;
  provider: string;
  budget: number;
  used: number;
  projectPath: string;
  allowWeb: boolean;
  allowCommands: boolean;
  review: boolean;
  round: number;
  agents: Agent[];
  notes: Note[];
  events: MissionEvent[];
  result?: string;
  error?: string;
  changed: number;
  outputPath?: string;
  createdAt: number;
}
export interface FileChange {
  path: string;
  kind: 'added' | 'modified' | 'deleted';
  /** Unified-style lines, each starting with "+", "-", " " or "@". */
  diff: string[];
  binary: boolean;
}
export interface ProviderInfo {
  id: string;
  model: string;
  limit: number;
  used: number;
  requests: number;
  errors: number;
}
export interface Meta {
  providers: ProviderInfo[];
  sandbox: 'docker' | 'host' | 'off';
  search: boolean;
}
