export type RunStage = "implementation" | "repair" | "review";
export type TaskStatus =
  | "implementation_required"
  | "implementation_running"
  | "review_required"
  | "review_running"
  | "paused"
  | "accepted";
export type CheckStatus = "passed" | "failed" | "unavailable";
export type ReviewVerdict = "approved" | "changes_requested";

export interface Task {
  id: string;
  acceptanceCriteria: readonly string[];
  baseRevision: string;
  requiredChecks: readonly string[];
  reviewPolicy: { requireDistinctModelFamily: boolean };
}

export interface CreateTaskInput {
  id: string;
  acceptanceCriteria: readonly string[];
  baseRevision: string;
  requiredChecks?: readonly string[];
  reviewPolicy?: { requireDistinctModelFamily?: boolean };
}

export interface Role {
  id: string;
  responsibility: "implementation" | "review";
}

export interface RoleAssignment {
  roleId: string;
  actorId: string;
  modelFamily: string;
}

export interface Run {
  id: string;
  taskId: string;
  assignment: RoleAssignment;
  stage: RunStage;
  baseRevision: string;
  startRevision: string;
  status: "running" | "completed";
}

export interface CheckEvidence {
  id: string;
  checkId: string;
  sourceRunId: string;
  taskId: string;
  baseRevision: string;
  headRevision: string;
  status: CheckStatus;
}

export interface ImplementationCheck {
  checkId: string;
  status: CheckStatus;
}

export interface ReviewEvidence {
  id: string;
  runId: string;
  taskId: string;
  baseRevision: string;
  headRevision: string;
  verdict: ReviewVerdict;
  findings: readonly string[];
}

export type TaskBlocker =
  | { code: "reviewer_unavailable" }
  | {
      code: "check_failed" | "check_unavailable" | "check_missing";
      checkId: string;
    };

export interface TaskSnapshot {
  task: Task;
  status: TaskStatus;
  currentHead: string;
  runs: readonly Run[];
  checkEvidence: readonly CheckEvidence[];
  reviewEvidence: readonly ReviewEvidence[];
  currentReviewEvidenceId: string | null;
  currentCheckEvidenceIds: Readonly<Record<string, string>>;
  blockers: readonly TaskBlocker[];
}
