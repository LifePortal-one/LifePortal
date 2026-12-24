/**
 * Spec 049: the team's board. Tasks move To do → In progress → To be tested by AI → To test →
 * Testing → Done; a failed test sends one back to To do with a bug linked. Only the developer and
 * accounts in the `team` group see any of it.
 */
export const TEAM_TASK_STATUSES = ['todo', 'blocked', 'inProgress', 'aiTest', 'toTest', 'testing', 'done'] as const;
export type TeamTaskStatus = (typeof TEAM_TASK_STATUSES)[number];
export const TEAM_TASK_STATUS_LABELS: Record<TeamTaskStatus, string> = {
  todo: 'To do',
  /** Waiting on something outside the work itself, usually the task in `blockedBy` (owner, 2026-12-04). */
  blocked: 'Blocked',
  inProgress: 'In progress',
  /** LP-217: finished work waits here for an assistant's test before a person's (owner, 2026-12-06). */
  aiTest: 'To be tested by AI',
  toTest: 'To test',
  testing: 'Testing',
  done: 'Done',
};
/**
 * LP-217: what an assistant's test of a task came to. `tested`: it ran the task's checks and they
 * held (the task moves on to To test). `blocked`: it could test with a change to its environment
 * or an answer, named in a comment (the task stays in To be tested by AI). `cannot`: nothing would
 * let it test this (a real phone, a live payment); the task moves on to To test. A task that fails
 * has no verdict: it goes back to To do with a comment.
 */
export const TEAM_AI_VERDICTS = ['tested', 'blocked', 'cannot'] as const;
export type TeamAiVerdict = (typeof TEAM_AI_VERDICTS)[number];
export const TEAM_AI_VERDICT_LABELS: Record<TeamAiVerdict, string> = {
  tested: 'Tested by AI',
  blocked: 'AI testing blocked',
  cannot: 'Can’t be tested by AI',
};
export const TEAM_TASK_KINDS = ['feature', 'bug', 'test', 'chore'] as const;
/** Five priorities, 1 the most urgent (owner, 2026-11-30). A task without one counts as 3. */
export const TEAM_TASK_PRIORITIES = [1, 2, 3, 4, 5] as const;
export type TeamTaskPriority = (typeof TEAM_TASK_PRIORITIES)[number];
export const TEAM_TASK_PRIORITY_LABELS: Record<TeamTaskPriority, string> = {
  1: 'Urgent',
  2: 'High',
  3: 'Normal',
  4: 'Low',
  5: 'Someday',
};
export type TeamTaskKind = (typeof TEAM_TASK_KINDS)[number];

export interface TeamPerson {
  id: string;
  name: string;
}

export interface TeamEpic {
  id: string;
  /** Stable, lowercase: `portal`, `food`. What a roadmap step names. */
  key: string;
  name: string;
  description?: string;
  order: number;
}

/** Where the work behind a task is: one commit, its checks and where it is live. */
export interface TeamTaskCommit {
  sha: string;
  message: string;
  url?: string;
  at: string;
  /** The GitHub Actions run for it. */
  ci?: 'pending' | 'success' | 'failure';
  /** Vercel (the web app), from GitHub's deployment statuses. */
  web?: 'building' | 'ready' | 'failed';
  /** Render (the API), from Render's own deploy list. */
  api?: 'building' | 'live' | 'failed';
  /** LP-174: each GitHub Actions workflow's latest run for this commit; a re-run replaces its earlier attempt. */
  checks?: TeamCommitCheck[];
  /** Vercel's page for the deployment. */
  webUrl?: string;
  /** Render's page for the deploy. */
  apiUrl?: string;
}

/** LP-174: one workflow's latest run for a commit (CI, e2e, integration, android, ios…). */
export interface TeamCommitCheck {
  name: string;
  state: 'pending' | 'success' | 'failure';
  url?: string;
}

/** What the app knew when a bug was reported: never an account's data, only where and on what. */
export interface BugContext {
  path?: string;
  viewport?: string;
  theme?: string;
  userAgent?: string;
  standalone?: boolean;
}

/** LP-513: the screenshot someone chose to send with a report; `url` is a link that expires. */
export interface ReportScreenshot {
  url: string;
  width: number;
  height: number;
}
/** Longest screenshot a report takes, as base64 (the API's requests stop at 2 MB). */
export const REPORT_SCREENSHOT_MAX_LENGTH = 1_600_000;

export interface TeamTaskSummary {
  id: string;
  /** `LP-12`: what a commit message mentions to link itself. */
  ref: string;
  number: number;
  title: string;
  kind: TeamTaskKind;
  status: TeamTaskStatus;
  priority: TeamTaskPriority;
  /** LP-217: how an assistant's test of it ended. Cleared when the task comes back for another test. */
  aiVerdict?: TeamAiVerdict;
  epicId?: string;
  assignee?: TeamPerson;
  updatedAt: string;
  /** The latest commit's state, so a card can show it without opening. */
  latestCommit?: Pick<TeamTaskCommit, 'sha' | 'ci' | 'web' | 'api' | 'checks'>;
  commentCount: number;
  /** What it waits for: the task that unblocks it. When that one is done, this one goes back to To do. */
  blockedBy?: Pick<TeamTaskSummary, 'id' | 'ref' | 'title' | 'status'>;
}

export interface TeamTaskComment {
  id: string;
  author?: TeamPerson;
  /** Written through an assistant connector. */
  viaAssistant?: true;
  text: string;
  createdAt: string;
}

export interface TeamTask extends TeamTaskSummary {
  description: string;
  reporter?: TeamPerson;
  createdAt: string;
  statusChangedAt: string;
  /** The task this bug was found on, and the bugs found on this one. */
  foundIn?: Pick<TeamTaskSummary, 'id' | 'ref' | 'title'>;
  bugs: Pick<TeamTaskSummary, 'id' | 'ref' | 'title' | 'status'>[];
  /** The tasks waiting for this one. */
  blocking: Pick<TeamTaskSummary, 'id' | 'ref' | 'title' | 'status'>[];
  context?: BugContext;
  screenshot?: ReportScreenshot;
  commits: TeamTaskCommit[];
  comments: TeamTaskComment[];
}

export interface TeamBoard {
  epics: TeamEpic[];
  tasks: TeamTaskSummary[];
  people: TeamPerson[];
}

export interface TeamTaskInput {
  title: string;
  description?: string;
  kind?: TeamTaskKind;
  status?: TeamTaskStatus;
  epicId?: string | null;
  assigneeId?: string | null;
  foundInId?: string;
  /** The task this one waits for; null clears it. Setting one moves the task to Blocked. */
  blockedById?: string | null;
  /** null clears it. */
  aiVerdict?: TeamAiVerdict | null;
  context?: BugContext;
}

/** Spec 049: where the board's links to outside services stand. Never a key or a secret. */
export interface TeamIntegrations {
  /**
   * The webhook's full address on the API's own host (Render), never the web app's: the web app
   * reaches the API through a relative `/api`, so only the API knows its address.
   */
  github: { connected: boolean; webhookUrl: string; lastEventAt?: string };
  render: { connected: boolean; serviceId?: string; serviceName?: string; lastCheckedAt?: string; error?: string };
}

/** Per epic, for the roadmap: how far its tasks are. */
export interface EpicProgress {
  total: number;
  done: number;
  /** Waiting for a test (an assistant's or a person's) or being tested. */
  testing: number;
  inProgress: number;
}

/** LP-256: what someone sends from "Report a problem" (the shake or Menu). */
export const FEEDBACK_KINDS = ['problem', 'idea'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const FEEDBACK_MAX_LENGTH = 2000;
/** How many reports one person can send in a day: plenty for honest use, a stop for a script. */
export const FEEDBACK_PER_DAY = 20;

/** One report, as the developer reads it in the feedback inbox. */
export interface FeedbackItem {
  id: string;
  kind: FeedbackKind;
  text: string;
  context?: BugContext;
  screenshot?: ReportScreenshot;
  from: { userId: string; name?: string };
  createdAt: string;
  seenAt?: string;
  /** The board task made from it. */
  taskRef?: string;
}
