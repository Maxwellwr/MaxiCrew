import type {
  CheckEvidence,
  CreateTaskInput,
  ImplementationCheck,
  ReviewEvidence,
  ReviewVerdict,
  Role,
  RoleAssignment,
  Run,
  RunStage,
  Task,
  TaskBlocker,
  TaskSnapshot,
  TaskStatus,
} from "./contracts";
import type { RuntimePort, StartRunRequest } from "./runtime";

interface TaskRecord {
  task: Task;
  status: TaskStatus;
  currentHead: string;
  runs: Run[];
  checkEvidence: CheckEvidence[];
  reviewEvidence: ReviewEvidence[];
  currentReviewEvidenceId: string | null;
  currentCheckEvidenceIds: Map<string, string>;
  blockers: TaskBlocker[];
  implementationAssignments: RoleAssignment[];
}

const checkStatuses = new Set(["passed", "failed", "unavailable"]);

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
    this.#roles = options.roles.map((role) => ({ ...role }));
    this.#validateAssignments(options.assignments);
    this.#assignments = this.#cloneAssignments(options.assignments);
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

    const task: Task = {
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
      currentCheckEvidenceIds: new Map(),
      blockers: [],
      implementationAssignments: [],
    });
    return this.getTask(task.id);
  }

  replaceRoleAssignments(assignments: readonly RoleAssignment[]): void {
    this.#validateAssignments(assignments);
    this.#assignments = this.#cloneAssignments(assignments);
  }

  startImplementation(taskId: string): Promise<TaskSnapshot> {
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
    return this.#startRun(record, assignment, stage);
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
      throw new CoordinatorError(
        "run_mismatch",
        `Run ${runId} is not an implementation run`,
      );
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
      checks.some((check) =>
        !check.checkId.trim() || !checkStatuses.has(check.status)
      )
      || new Set(checks.map((check) => check.checkId)).size !== checks.length
    ) {
      throw new CoordinatorError("invalid_input", "Invalid implementation checks");
    }

    const evidence = checks.map<CheckEvidence>((check) => ({
      id: `check:${runId}:${check.checkId}`,
      checkId: check.checkId,
      sourceRunId: runId,
      taskId,
      baseRevision: record.task.baseRevision,
      headRevision,
      status: check.status,
    }));
    this.#validateNewEvidenceIds(record, evidence.map((item) => item.id));

    run.status = "completed";
    record.currentHead = headRevision;
    record.status = "review_required";
    record.currentReviewEvidenceId = null;
    record.currentCheckEvidenceIds.clear();
    record.blockers = [];
    record.implementationAssignments.push({ ...run.assignment });

    for (const item of evidence) {
      record.checkEvidence.push(item);
      record.currentCheckEvidenceIds.set(item.checkId, item.id);
    }
    return this.getTask(taskId);
  }

  requestReview(taskId: string): Promise<TaskSnapshot> {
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
      return Promise.resolve(this.getTask(taskId));
    }

    return this.#startRun(record, assignment, "review");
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
      throw new CoordinatorError(
        "run_mismatch",
        `Run ${runId} is not a review run`,
      );
    }
    if (record.status !== "review_running" || run.status !== "running") {
      throw new CoordinatorError(
        "invalid_state",
        `Cannot complete review from ${record.status}`,
      );
    }
    if (
      run.baseRevision !== record.task.baseRevision
      || run.startRevision !== record.currentHead
    ) {
      throw new CoordinatorError(
        "revision_mismatch",
        "A review cannot authorize a different revision",
      );
    }

    run.status = "completed";
    const evidence: ReviewEvidence = {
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
    const currentReview = this.#currentReview(record);
    const failedCheckRecovery = record.status === "implementation_required"
      && currentReview?.verdict === "approved";
    if (
      record.status !== "review_required"
      && record.status !== "paused"
      && record.status !== "accepted"
      && !failedCheckRecovery
    ) {
      throw new CoordinatorError(
        "invalid_state",
        `Cannot report checks from ${record.status}`,
      );
    }
    if (
      new Set(checks.map((check) => check.checkId)).size !== checks.length
      || new Set(checks.map((check) => check.id)).size !== checks.length
    ) {
      throw new CoordinatorError("invalid_input", "Duplicate checks or evidence IDs");
    }

    const materialized = checks.map<CheckEvidence>((check) => ({
      id: check.id,
      checkId: check.checkId,
      sourceRunId: check.sourceRunId,
      taskId: check.taskId,
      baseRevision: check.baseRevision,
      headRevision: check.headRevision,
      status: check.status,
    }));
    for (const check of materialized) {
      if (
        !check.id.trim()
        || !check.checkId.trim()
        || !check.sourceRunId.trim()
        || !checkStatuses.has(check.status)
      ) {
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
    }
    this.#validateNewEvidenceIds(record, materialized.map((item) => item.id));

    for (const check of materialized) {
      record.checkEvidence.push(check);
      record.currentCheckEvidenceIds.set(check.checkId, check.id);
    }

    if (currentReview?.verdict === "approved") {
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
    if (
      !authorAssignment
      || !authorAssignment.roleId.trim()
      || !authorAssignment.actorId.trim()
      || !authorAssignment.modelFamily.trim()
      || !this.#roleHasResponsibility(authorAssignment.roleId, "implementation")
    ) {
      throw new CoordinatorError(
        "invalid_input",
        "A valid implementation author assignment is required",
      );
    }

    record.currentHead = headRevision;
    record.implementationAssignments.push({ ...authorAssignment });
    record.currentReviewEvidenceId = null;
    record.currentCheckEvidenceIds.clear();
    record.blockers = [];
    record.status = "review_required";
    return this.getTask(taskId);
  }

  getTask(taskId: string): TaskSnapshot {
    const record = this.#requireTask(taskId);
    const snapshot: TaskSnapshot = {
      task: record.task,
      status: record.status,
      currentHead: record.currentHead,
      runs: record.runs,
      checkEvidence: record.checkEvidence,
      reviewEvidence: record.reviewEvidence,
      currentReviewEvidenceId: record.currentReviewEvidenceId,
      currentCheckEvidenceIds: Object.fromEntries(record.currentCheckEvidenceIds),
      blockers: record.blockers,
    };
    return structuredClone(snapshot);
  }

  async #startRun(
    record: TaskRecord,
    assignment: RoleAssignment,
    stage: RunStage,
  ): Promise<TaskSnapshot> {
    const taskId = record.task.id;
    const baseRevision = record.task.baseRevision;
    const startRevision = record.currentHead;
    const previousStatus = record.status;
    const previousBlockers = structuredClone(record.blockers);
    const request: StartRunRequest = {
      task: structuredClone(record.task),
      assignment: { ...assignment },
      stage,
      baseRevision,
      startRevision,
    };

    record.status = stage === "review"
      ? "review_running"
      : "implementation_running";
    try {
      const handle = await this.#runtime.startRun(request);
      if (!handle || typeof handle.id !== "string" || !handle.id.trim()) {
        throw new CoordinatorError(
          "invalid_handle",
          "The runtime returned an empty run handle",
        );
      }
      if (this.#hasRun(handle.id)) {
        throw new CoordinatorError("duplicate_run", `Duplicate run: ${handle.id}`);
      }

      record.runs.push({
        id: handle.id,
        taskId,
        assignment: { ...assignment },
        stage,
        baseRevision,
        startRevision,
        status: "running",
      });
      record.blockers = [];
      return this.getTask(taskId);
    } catch (error) {
      record.status = previousStatus;
      record.blockers = previousBlockers;
      throw error;
    }
  }

  #applyApprovedReviewDecision(record: TaskRecord): void {
    const currentEvidence = record.task.requiredChecks.map((checkId) =>
      this.#currentCheck(record, checkId)
    );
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

    const blockers: TaskBlocker[] = [];
    for (const [index, checkId] of record.task.requiredChecks.entries()) {
      const evidence = currentEvidence[index];
      if (!evidence) {
        blockers.push({ code: "check_missing", checkId });
      } else if (evidence.status === "unavailable") {
        blockers.push({ code: "check_unavailable", checkId });
      }
    }
    record.blockers = blockers;
    const allPassed = record.task.requiredChecks.every((checkId, index) =>
      currentEvidence[index]?.checkId === checkId
      && currentEvidence[index]?.status === "passed"
    );
    record.status = blockers.length === 0 && allPassed ? "accepted" : "paused";
  }

  #currentReview(record: TaskRecord): ReviewEvidence | undefined {
    return record.reviewEvidence.find((evidence) =>
      evidence.id === record.currentReviewEvidenceId
      && evidence.taskId === record.task.id
      && evidence.baseRevision === record.task.baseRevision
      && evidence.headRevision === record.currentHead
    );
  }

  #currentCheck(record: TaskRecord, checkId: string): CheckEvidence | undefined {
    const evidenceId = record.currentCheckEvidenceIds.get(checkId);
    return record.checkEvidence.find((evidence) =>
      evidence.id === evidenceId
      && evidence.checkId === checkId
      && evidence.taskId === record.task.id
      && evidence.baseRevision === record.task.baseRevision
      && evidence.headRevision === record.currentHead
    );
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

  #validateNewEvidenceIds(record: TaskRecord, ids: readonly string[]): void {
    for (const id of ids) {
      if (record.checkEvidence.some((evidence) => evidence.id === id)) {
        throw new CoordinatorError(
          "duplicate_evidence",
          `Duplicate evidence: ${id}`,
        );
      }
    }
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

  #cloneAssignments(assignments: readonly RoleAssignment[]): RoleAssignment[] {
    return assignments.map((assignment) => ({ ...assignment }));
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
