import type {
  CheckEvidence,
  CreateTaskInput,
  ImplementationCheck,
  ReviewVerdict,
  Role,
  RoleAssignment,
  Run,
  TaskSnapshot,
} from "./contracts";
import type { RuntimePort, StartRunRequest } from "./runtime";

interface TaskRecord extends TaskSnapshot {
  runs: Run[];
  checkEvidence: CheckEvidence[];
  reviewEvidence: import("./contracts").ReviewEvidence[];
  currentCheckEvidenceIds: Record<string, string>;
  blockers: import("./contracts").TaskBlocker[];
  implementationAssignments: RoleAssignment[];
}

export class CoordinatorError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "CoordinatorError";
  }
}

export class TaskCoordinator {
  readonly #runtime: RuntimePort;
  readonly #roles: Role[];
  #assignments: RoleAssignment[];
  readonly #tasks = new Map<string, TaskRecord>();

  constructor(options: {
    runtime: RuntimePort;
    roles: readonly Role[];
    assignments: readonly RoleAssignment[];
  }) {
    this.#runtime = options.runtime;
    this.#roles = [...options.roles];
    this.#assignments = [...options.assignments];
  }

  createTask(input: CreateTaskInput): TaskSnapshot {
    const task = {
      id: input.id,
      acceptanceCriteria: [...input.acceptanceCriteria],
      baseRevision: input.baseRevision,
      requiredChecks: [...(input.requiredChecks ?? [])],
      reviewPolicy: {
        requireDistinctModelFamily:
          input.reviewPolicy?.requireDistinctModelFamily ?? false,
      },
    };

    this.#tasks.set(task.id, {
      task,
      status: "implementation_required",
      currentHead: task.baseRevision,
      runs: [],
      checkEvidence: [],
      reviewEvidence: [],
      currentReviewEvidenceId: null,
      currentCheckEvidenceIds: {},
      blockers: [],
      implementationAssignments: [],
    });
    return this.getTask(task.id);
  }

  replaceRoleAssignments(assignments: readonly RoleAssignment[]): void {
    this.#assignments = [...assignments];
  }

  async startImplementation(taskId: string): Promise<TaskSnapshot> {
    const record = this.#requireTask(taskId);
    const assignment = this.#assignments.find((candidate) =>
      this.#roleHasResponsibility(candidate.roleId, "implementation"),
    );
    if (!assignment) {
      throw new CoordinatorError(
        "implementation_unavailable",
        "No implementation assignment is available",
      );
    }

    const stage = record.runs.some((run) => run.stage !== "review")
      ? "repair"
      : "implementation";
    const request: StartRunRequest = {
      task: record.task,
      assignment,
      stage,
      baseRevision: record.task.baseRevision,
      startRevision: record.currentHead,
    };
    const handle = await this.#runtime.startRun(request);
    record.runs.push({
      id: handle.id,
      taskId,
      assignment,
      stage,
      baseRevision: record.task.baseRevision,
      startRevision: record.currentHead,
      status: "running",
    });
    record.status = "implementation_running";
    return this.getTask(taskId);
  }

  completeImplementation(
    taskId: string,
    runId: string,
    headRevision: string,
    checks: readonly ImplementationCheck[],
  ): TaskSnapshot {
    const record = this.#requireTask(taskId);
    const run = record.runs.find((candidate) => candidate.id === runId);
    if (!run) {
      throw new CoordinatorError("run_not_found", `Unknown run: ${runId}`);
    }

    run.status = "completed";
    record.currentHead = headRevision;
    record.status = "review_required";
    record.currentReviewEvidenceId = null;
    record.currentCheckEvidenceIds = {};
    record.blockers = [];
    record.implementationAssignments.push(run.assignment);

    for (const check of checks) {
      const evidence: CheckEvidence = {
        id: `check:${runId}:${check.checkId}`,
        checkId: check.checkId,
        sourceRunId: runId,
        taskId,
        baseRevision: record.task.baseRevision,
        headRevision,
        status: check.status,
      };
      record.checkEvidence.push(evidence);
      record.currentCheckEvidenceIds[check.checkId] = evidence.id;
    }
    return this.getTask(taskId);
  }

  async requestReview(taskId: string): Promise<TaskSnapshot> {
    const record = this.#requireTask(taskId);
    const assignment = this.#assignments.find((candidate) => {
      if (!this.#roleHasResponsibility(candidate.roleId, "review")) {
        return false;
      }
      const independentActor = record.implementationAssignments.every(
        (implementation) => implementation.actorId !== candidate.actorId,
      );
      const independentFamily = !record.task.reviewPolicy.requireDistinctModelFamily
        || record.implementationAssignments.every(
          (implementation) => implementation.modelFamily !== candidate.modelFamily,
        );
      return independentActor && independentFamily;
    });
    if (!assignment) {
      record.status = "paused";
      record.blockers = [{ code: "reviewer_unavailable" }];
      return this.getTask(taskId);
    }

    record.blockers = [];
    const request: StartRunRequest = {
      task: record.task,
      assignment,
      stage: "review",
      baseRevision: record.task.baseRevision,
      startRevision: record.currentHead,
    };
    const handle = await this.#runtime.startRun(request);
    record.runs.push({
      id: handle.id,
      taskId,
      assignment,
      stage: "review",
      baseRevision: record.task.baseRevision,
      startRevision: record.currentHead,
      status: "running",
    });
    record.status = "review_running";
    return this.getTask(taskId);
  }

  completeReview(
    taskId: string,
    runId: string,
    verdict: ReviewVerdict,
    findings: readonly string[],
  ): TaskSnapshot {
    const record = this.#requireTask(taskId);
    const run = record.runs.find((candidate) => candidate.id === runId);
    if (!run) {
      throw new CoordinatorError("run_not_found", `Unknown run: ${runId}`);
    }

    run.status = "completed";
    const evidence = {
      id: `review:${runId}`,
      runId,
      taskId,
      baseRevision: record.task.baseRevision,
      headRevision: record.currentHead,
      verdict,
      findings: [...findings],
    };
    record.reviewEvidence.push(evidence);
    record.currentReviewEvidenceId = evidence.id;
    if (verdict === "approved") {
      this.#applyApprovedReviewDecision(record);
    } else {
      record.status = "implementation_required";
    }
    return this.getTask(taskId);
  }

  reportChecks(taskId: string, checks: readonly CheckEvidence[]): TaskSnapshot {
    const record = this.#requireTask(taskId);
    for (const check of checks) {
      record.checkEvidence.push({ ...check });
      record.currentCheckEvidenceIds[check.checkId] = check.id;
    }

    const review = record.reviewEvidence.find(
      (evidence) => evidence.id === record.currentReviewEvidenceId,
    );
    if (review?.verdict === "approved") {
      this.#applyApprovedReviewDecision(record);
    }
    return this.getTask(taskId);
  }

  recordHeadRevision(
    taskId: string,
    headRevision: string,
    authorAssignment: RoleAssignment,
  ): TaskSnapshot {
    const record = this.#requireTask(taskId);
    if (record.status === "implementation_running" || record.status === "review_running") {
      throw new CoordinatorError(
        "invalid_state",
        "Cannot record an external head during an active run",
      );
    }
    if (!headRevision.trim() || headRevision === record.currentHead) {
      throw new CoordinatorError(
        "invalid_input",
        "An external head must be non-empty and different",
      );
    }

    record.currentHead = headRevision;
    record.implementationAssignments.push(authorAssignment);
    record.currentReviewEvidenceId = null;
    record.currentCheckEvidenceIds = {};
    record.blockers = [];
    record.status = "review_required";
    return this.getTask(taskId);
  }

  getTask(taskId: string): TaskSnapshot {
    return this.#requireTask(taskId);
  }

  #applyApprovedReviewDecision(record: TaskRecord): void {
    const currentEvidence = record.task.requiredChecks.map((checkId) => {
      const evidenceId = record.currentCheckEvidenceIds[checkId];
      return record.checkEvidence.find((evidence) => evidence.id === evidenceId);
    });

    const failed = record.task.requiredChecks.filter((checkId, index) =>
      currentEvidence[index]?.status === "failed"
    );
    if (failed.length > 0) {
      record.status = "implementation_required";
      record.blockers = failed.map((checkId) => ({
        code: "check_failed",
        checkId,
      }));
      return;
    }

    const blockers: TaskRecord["blockers"] = [];
    for (const [index, checkId] of record.task.requiredChecks.entries()) {
      const evidence = currentEvidence[index];
      if (!evidence) {
        blockers.push({ code: "check_missing", checkId });
      } else if (evidence.status === "unavailable") {
        blockers.push({ code: "check_unavailable", checkId });
      }
    }
    record.blockers = blockers;
    record.status = blockers.length > 0 ? "paused" : "accepted";
  }

  #requireTask(taskId: string): TaskRecord {
    const record = this.#tasks.get(taskId);
    if (!record) {
      throw new CoordinatorError("task_not_found", `Unknown task: ${taskId}`);
    }
    return record;
  }

  #roleHasResponsibility(
    roleId: string,
    responsibility: Role["responsibility"],
  ): boolean {
    return this.#roles.some((role) =>
      role.id === roleId && role.responsibility === responsibility
    );
  }
}
