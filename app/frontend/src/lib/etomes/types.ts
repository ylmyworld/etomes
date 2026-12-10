export interface ProjectFile {
  path: string;
  content: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated: boolean;
}

export type FileChangeStatus = 'added' | 'modified' | 'removed';
export type DiffLineType = 'context' | 'add' | 'remove';

export interface FileChange {
  path: string;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  lines: { type: DiffLineType; content: string }[];
  truncated?: boolean;
}

export interface ChangeSummary {
  files: FileChange[];
  additions: number;
  deletions: number;
}

export interface AppVersion {
  id: number;
  appId: number;
  html: string;
  files: ProjectFile[];
  brief: string | null;
  prompt: string;
  iteration: number;
  label: string;
  createdAt: string;
  usage?: TokenUsage;
  changes?: ChangeSummary | null;
}

/** Where a project's code lives: Etomes cloud, a local directory, or a remote server / WSL path. */
export type ProjectMode = 'online' | 'local' | 'remote';

/** Approval level for local / remote projects: ask every time, auto-approve safe ops, or full access. */
export type ModePermission = 'manual' | 'auto' | 'full';

export const PERMISSION_LABELS: Record<ModePermission, string> = {
  manual: '手动审批',
  auto: '自动审批',
  full: '完全访问',
};

export interface ModeConfig {
  mode: ProjectMode;
  workdir: string;
  remoteHost: string;
  permission: ModePermission;
  /** Remote sync agent connection (browser-only, never sent to the backend). */
  agentUrl?: string;
  agentToken?: string;
  /** Browser directory handle picked in local mode; lets us write files directly. Not persisted. */
  dirHandle?: FileSystemDirectoryHandle | null;
}

export const DEFAULT_MODE: ModeConfig = { mode: 'online', workdir: '', remoteHost: '', permission: 'manual' };

export const MODE_LABELS: Record<ProjectMode, string> = {
  online: '线上模式',
  local: '本地模式',
  remote: '远程模式',
};

export interface AppRecord {
  id: number;
  title: string;
  prompt: string;
  favorite: boolean;
  folderId: number | null;
  mode?: ProjectMode;
  workdir?: string;
  remoteHost?: string;
  latestIteration: number;
  latestLabel: string;
  createdAt: string;
  updatedAt: string;
  latestVersion?: AppVersion | null;
}

export interface FolderRecord {
  id: number;
  name: string;
  createdAt: string;
}

export interface Attachment {
  name: string;
  content: string;
}

export interface PromptContext {
  id: string;
  kind: 'quote' | 'element';
  label: string;
  content: string;
}

export interface RunRequest {
  prompt: string;
  references?: string[];
  attachments?: Attachment[];
  contexts?: PromptContext[];
  mode?: 'plan' | 'build';
  expert?: string | null;
  skills?: string[];
  /** Chosen once when the project is created; ignored on later iterations. */
  projectMode?: ModeConfig;
}

export interface ConnectorRecord {
  id: number;
  provider: string;
  account: string | null;
  connectedAt: string | null;
}

export type VersionRating = 'up' | 'down' | null;
export type VersionSource = 'ai' | 'restore' | 'edit';

export interface PlanStep {
  index: number;
  title: string;
  done: boolean;
}

export interface TestResult {
  name: string;
  passed: boolean;
  message: string;
}

/** Persisted explanation of one AI build: thinking, step plan, implementation notes and test results. */
export interface VersionReport {
  thinking: string;
  plan: { title: string; done: boolean }[];
  summary: string;
  tests: TestResult[];
  testsPassed: boolean | null;
}

export interface VersionMeta {
  id: number;
  iteration: number;
  label: string;
  prompt: string;
  brief?: string | null;
  createdAt: string;
  usage: TokenUsage;
  changeStats: { files: number; additions: number; deletions: number } | null;
  durationMs: number | null;
  rating: VersionRating;
  source: VersionSource | null;
  report?: VersionReport | null;
}

export type AgentRole = 'mike' | 'alex';

export interface AgentStep {
  id: string;
  type: 'activity' | 'tool' | 'warning';
  text: string;
  detail?: string;
}

export type TimelineItem =
  | {
      kind: 'user';
      id: string;
      content: string;
      references: string[];
      attachments: string[];
      contexts?: string[];
    }
  | { kind: 'activity'; id: string; content: string }
  | {
      kind: 'agent';
      id: string;
      role: AgentRole;
      content: string;
      streaming: boolean;
      failed?: boolean;
      steps: AgentStep[];
      /** Stored report fields; when absent they are parsed live from `content`. */
      thinking?: string;
      plan?: PlanStep[];
      summary?: string;
      tests?: TestResult[];
      testing?: boolean;
      /** Set when the user paused generation; the run can continue from `step`. */
      paused?: { resumeId: string; step: number };
      resumed?: boolean;
    }
  | {
      kind: 'confirm';
      id: string;
      status: 'pending' | 'accepted' | 'revised' | 'cancelled';
      revision?: string;
    }
  | { kind: 'error'; id: string; content: string }
  | { kind: 'version'; id: string; meta: VersionMeta };

export type ConfirmResult = { accepted: true; revision?: undefined } | { accepted: false; revision: string };

export interface ProjectState {
  appId: number | null;
  versionId: number | null;
  iteration: number;
  label: string;
  title: string;
  brief: string | null;
  files: ProjectFile[];
  changes: ChangeSummary | null;
  usage: TokenUsage | null;
}

export const EMPTY_PROJECT: ProjectState = {
  appId: null,
  versionId: null,
  iteration: 0,
  label: '',
  title: '',
  brief: null,
  files: [],
  changes: null,
  usage: null,
};
