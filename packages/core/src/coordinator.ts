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
    this.#validateAssignments(options.assignments);
    this.#assignments = [...options.assignments];
  }

  createTask(input: CreateTaskInput): TaskSnapshot {
    const requiredChecks = input.requiredChecks ?? [];
    if (
      !input.id.trim()
      || !input.baseRevision.trim()
      || input.acceptanceCriteria.length === 0
      || input.acceptanceCriteria.some((criterion) => !criterion.trim())
      || requiredChecks.some((checkId) => !checkId.trim())
      || new Set(requiredChecks).size !== requiredChecks.length
    ) {
      throw new CoordinatorError("invalid_input", "Invalid task definition");
    }
    if (this.#tasks.has(input.id)) {
      throw new CoordinatorError("duplicate_task", `Duplicate task: ${input.id}`);
    }

    const task = {
      id: input.id,
      acceptanceCriteria: [...input.acceptanceCriteria],
      baseRevision: input.baseRevision,
      requiredChecks: [...requiredChecks],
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
    this.#validateAssignments(assignments);
    this.#assignments = [...assignments];
  }

  async startImplementation(taskId: string): Promise<TaskSnapshot> {
    const record = this.#requireTask(taskId);
    if (record.status !== "implementation_required") {
      throw new CoordinatorError(
        "invalid_state",
        `Cannot start implementation from ${record.status}`,
      );
    }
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
    if (this.#hasRun(handle.id)) {
      throw new CoordinatorError("duplicate_run", `Duplicate run: ${handle.id}`);
    }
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
    const run = this.#requireRun(record, runId);
    if (run.stage === "review") {
      throw new CoordinatorError("run_mismatch", `Run ${runId} is not an implementation run`);
    }
    if (record.status !== "implementation_running" || run.status !== "running") {
      throw new CoordinatorError(
        "invalid_state",
        `Cannot complete implementation from ${record.status}`,
      );
    }
    if (!headRevision.trim()) {
      throw new CoordinatorError("invalid_input", "A head revision is required");
    }
    if (
      checks.some((check) => !check.checkId.trim())
      || new Set(checks.map((check) => check.checkId)).size !== checks.length
    ) {
      throw new CoordinatorError("invalid_input", "Invalid implementation checks");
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
    const reviewerPaused = record.status === "paused"
      && record.blockers.length === 1
      && record.blockers[0]?.code === "reviewer_unavailable";
    if (record.status !== "review_required" && !reviewerPaused) {
      throw new CoordinatorError(
        "invalid_state",
        `Cannot request review from ${record.status}`,
      );
    }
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

    const request: StartRunRequest = {
      task: record.task,
      assignment,
      stage: "review",
      baseRevision: record.task.baseRevision,
      startRevision: record.currentHead,
    };
    const handle = await this.#runtime.startRun(request);
    if (this.#hasRun(handle.id)) {
      throw new CoordinatorError("duplicate_run", `Duplicate run: ${handle.id}`);
    }
    record.blockers = [];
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
    const run = this.#requireRun(record, runId);
    if (run.stage !== "review") {
      throw new CoordinatorError("run_mismatch", `Run ${runId} is not a review run`);
    }
    if (record.status !== "review_running" || run.status !== "running") {
      throw new CoordinatorError(
        "invalid_state",
        `Cannot complete review from ${record.status}`,
      );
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
    if (
      record.status !== "review_required"
      && record.status !== "paused"
      && record.status !== "accepted"
    ) {
      throw new CoordinatorError(
        "invalid_state",
        `Cannot report checks from ${record.status}`,
      );
    }
    if (new Set(checks.map((check) => check.checkId)).size !== checks.length) {
      throw new CoordinatorError("invalid_input", "Duplicate checks in report");
    }
    for (const check of checks) {
      if (!check.id.trim() || !check.checkId.trim() || !check.sourceRunId.trim()) {
        throw new CoordinatorError("invalid_input", "Invalid check evidence");
      }
      if (
        check.taskId !== taskId
        || check.baseRevision !== record.task.baseRevision
        || check.headRevision !== record.currentHead
      ) {
        throw new CoordinatorError(
          "evidence_mismatch",
          "Check evidence does not match the current task revision",
        );
      }
      if (record.checkEvidence.some((evidence) => evidence.id === check.id)) {
        throw new CoordinatorError(
          "duplicate_evidence",
          `Duplicate evidence: ${check.id}`,
        );
      }
    }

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
    const { implementationAssignments: _internal, ...snapshot } = this.#requireTask(taskId);
    return structuredClone(snapshot);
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

  #requireRun(record: TaskRecord, runId: string): Run {
    const run = record.runs.find((candidate) => candidate.id === runId);
    if (run) {
      return run;
    }
    for (const candidate of this.#tasks.values()) {
      if (candidate.runs.some((run) => run.id === runId)) {
        throw new CoordinatorError(
          "run_mismatch",
          `Run ${runId} belongs to another task`,
        );
      }
    }
    throw new CoordinatorError("run_not_found", `Unknown run: ${runId}`);
  }

  #hasRun(runId: string): boolean {
    return [...this.#tasks.values()].some((record) =>
      record.runs.some((run) => run.id === runId)
    );
  }

  #validateAssignments(assignments: readonly RoleAssignment[]): void {
    for (const assignment of assignments) {
      if (
        !assignment.roleId.trim()
        || !assignment.actorId.trim()
        || !assignment.modelFamily.trim()
        || !this.#roles.some((role) => role.id === assignment.roleId)
      ) {
        throw new CoordinatorError("invalid_input", "Invalid role assignment");
      }
    }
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
