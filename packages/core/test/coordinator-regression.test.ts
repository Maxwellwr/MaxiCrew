import { describe, expect, it } from "vitest";

import type {
  CheckEvidence,
  RoleAssignment,
  TaskSnapshot,
} from "../src/contracts";
import { CoordinatorError } from "../src/coordinator";
import {
  completeSyntheticImplementation,
  createHarness,
  executorAssignment,
  reviewerAssignment,
} from "./support/fixtures";

function expectSyncError(operation: () => unknown, code: string) {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(CoordinatorError);
    expect((error as CoordinatorError).code).toBe(code);
    return;
  }
  throw new Error(`Expected CoordinatorError: ${code}`);
}

async function expectAsyncError(
  operation: () => Promise<unknown>,
  code: string,
) {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(CoordinatorError);
    expect((error as CoordinatorError).code).toBe(code);
    return;
  }
  throw new Error(`Expected CoordinatorError: ${code}`);
}

function clone(harness: ReturnType<typeof createHarness>): TaskSnapshot {
  return structuredClone(harness.coordinator.getTask(harness.taskId));
}

async function approveCurrentHead(harness: ReturnType<typeof createHarness>) {
  await harness.coordinator.requestReview(harness.taskId);
  return harness.coordinator.completeReview(
    harness.taskId,
    "run-2",
    "approved",
    [],
  );
}

function externalCheck(overrides: Partial<CheckEvidence> = {}): CheckEvidence {
  return {
    id: "external-evidence-1",
    checkId: "unit",
    sourceRunId: "external-run-1",
    taskId: "task-1",
    baseRevision: "base-1",
    headRevision: "head-1",
    status: "passed",
    ...overrides,
  };
}

describe("coordinator review regressions", () => {
  it("reserves implementation synchronously and rejects overlapping starts", async () => {
    const harness = createHarness();
    harness.runtime.deferNext();
    const first = harness.coordinator.startImplementation(harness.taskId);

    try {
      await expectAsyncError(
        () => harness.coordinator.startImplementation(harness.taskId),
        "invalid_state",
      );
    } finally {
      harness.runtime.resolveNext("run-1");
    }
    const running = await first;
    expect(running.runs.map((run) => run.id)).toEqual(["run-1"]);
    expect(harness.runtime.requests).toHaveLength(1);
  });

  it("rejects head changes while review start is pending and captures its revision", async () => {
    const harness = createHarness();
    await completeSyntheticImplementation(harness, "head-1");
    harness.runtime.deferNext();
    const pending = harness.coordinator.requestReview(harness.taskId);

    try {
      expectSyncError(
        () => harness.coordinator.recordHeadRevision(
          harness.taskId,
          "head-2",
          executorAssignment,
        ),
        "invalid_state",
      );
    } finally {
      harness.runtime.resolveNext("run-2");
    }
    const running = await pending;
    expect(running.runs[1]?.startRevision).toBe("head-1");
    expect(harness.coordinator.completeReview(
      harness.taskId,
      "run-2",
      "approved",
      [],
    ).status).toBe("accepted");
    expect(harness.coordinator.getTask(harness.taskId).currentHead).toBe("head-1");
  });

  it("rejects empty runtime handles atomically for implementation and review", async () => {
    const implementation = createHarness();
    implementation.runtime.forceNextHandle("");
    const implementationBefore = clone(implementation);
    await expectAsyncError(
      () => implementation.coordinator.startImplementation(implementation.taskId),
      "invalid_handle",
    );
    expect(implementation.coordinator.getTask(implementation.taskId)).toEqual(
      implementationBefore,
    );

    const review = createHarness();
    await completeSyntheticImplementation(review);
    review.runtime.forceNextHandle("   ");
    const reviewBefore = clone(review);
    await expectAsyncError(
      () => review.coordinator.requestReview(review.taskId),
      "invalid_handle",
    );
    expect(review.coordinator.getTask(review.taskId)).toEqual(reviewBefore);
  });

  it("rejects missing, blank and non-implementation external attribution", async () => {
    const harness = createHarness();
    await completeSyntheticImplementation(harness);
    await approveCurrentHead(harness);
    const before = clone(harness);
    const invalidAssignments = [
      { roleId: "executor", actorId: "", modelFamily: "family-c" },
      { roleId: "unknown", actorId: "actor-external", modelFamily: "family-c" },
      { roleId: "reviewer", actorId: "actor-external", modelFamily: "family-c" },
      undefined,
    ];

    for (const assignment of invalidAssignments) {
      expectSyncError(
        () => harness.coordinator.recordHeadRevision(
          harness.taskId,
          "head-2",
          assignment as RoleAssignment,
        ),
        "invalid_input",
      );
      expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
    }
  });

  it("owns constructor assignment history when callers mutate their input", async () => {
    const executor = { ...executorAssignment };
    const reviewer = { ...reviewerAssignment };
    const harness = createHarness({ assignments: [executor, reviewer] });
    await completeSyntheticImplementation(harness);

    executor.actorId = reviewer.actorId;
    const running = await harness.coordinator.requestReview(harness.taskId);
    expect(running.status).toBe("review_running");
    expect(running.runs[0]?.assignment.actorId).toBe("actor-executor");
  });

  it("owns replacement assignments when callers mutate them", async () => {
    const executor = { ...executorAssignment };
    const harness = createHarness({ assignments: [executor] });
    await completeSyntheticImplementation(harness);
    await harness.coordinator.requestReview(harness.taskId);
    const reviewer = { ...reviewerAssignment };
    harness.coordinator.replaceRoleAssignments([executor, reviewer]);

    reviewer.actorId = executor.actorId;
    const running = await harness.coordinator.requestReview(harness.taskId);
    expect(running.status).toBe("review_running");
  });

  it("owns external author attribution when callers mutate it", async () => {
    const harness = createHarness();
    await completeSyntheticImplementation(harness);
    await approveCurrentHead(harness);
    const externalAuthor = {
      roleId: "executor",
      actorId: "actor-external",
      modelFamily: "family-c",
    };
    harness.coordinator.recordHeadRevision(
      harness.taskId,
      "head-2",
      externalAuthor,
    );

    externalAuthor.actorId = reviewerAssignment.actorId;
    const running = await harness.coordinator.requestReview(harness.taskId);
    expect(running.status).toBe("review_running");
  });

  it("isolates coordinator state from runtime request mutation on failure", async () => {
    const executor = { ...executorAssignment };
    const reviewer = { ...reviewerAssignment };
    const harness = createHarness({ assignments: [executor, reviewer] });
    const failure = new Error("synthetic mutating runtime failure");
    harness.runtime.mutateNextRequest((request) => {
      request.task.baseRevision = "mutated-base";
      request.assignment.actorId = "mutated-actor";
    });
    harness.runtime.failNext(failure);
    const before = clone(harness);

    await expect(harness.coordinator.startImplementation(harness.taskId)).rejects.toBe(
      failure,
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
    expect(executor.actorId).toBe("actor-executor");
  });

  it("rejects duplicate evidence IDs within one report", async () => {
    const harness = createHarness({ requiredChecks: ["unit", "lint"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "unavailable" },
      { checkId: "lint", status: "unavailable" },
    ]);
    await approveCurrentHead(harness);
    const before = clone(harness);

    expectSyncError(
      () => harness.coordinator.reportChecks(harness.taskId, [
        externalCheck({ id: "shared-id", checkId: "unit", status: "passed" }),
        externalCheck({ id: "shared-id", checkId: "lint", status: "failed" }),
      ]),
      "invalid_input",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("rejects generated implementation evidence ID collisions before mutation", async () => {
    const harness = createHarness({ requiredChecks: ["unit"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "passed" },
    ]);
    await approveCurrentHead(harness);
    harness.coordinator.recordHeadRevision(
      harness.taskId,
      "head-2",
      executorAssignment,
    );
    harness.coordinator.reportChecks(harness.taskId, [
      externalCheck({
        id: "check:run-4:unit",
        headRevision: "head-2",
      }),
    ]);
    await harness.coordinator.requestReview(harness.taskId);
    harness.coordinator.completeReview(
      harness.taskId,
      "run-3",
      "changes_requested",
      ["repair"],
    );
    await harness.coordinator.startImplementation(harness.taskId);
    const before = clone(harness);

    expectSyncError(
      () => harness.coordinator.completeImplementation(
        harness.taskId,
        "run-4",
        "head-3",
        [{ checkId: "unit", status: "failed" }],
      ),
      "duplicate_evidence",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("accepts a passing rerun after a failed check with current approval", async () => {
    const harness = createHarness({ requiredChecks: ["unit"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "failed" },
    ]);
    await approveCurrentHead(harness);

    const accepted = harness.coordinator.reportChecks(harness.taskId, [
      externalCheck({ id: "passing-rerun", status: "passed" }),
    ]);
    expect(accepted.status).toBe("accepted");
    expect(accepted.checkEvidence.map((evidence) => evidence.status)).toEqual([
      "failed",
      "passed",
    ]);
  });

  it("validates and materializes evidence status before making decisions", async () => {
    const harness = createHarness({ requiredChecks: ["unit"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "unavailable" },
    ]);
    await approveCurrentHead(harness);
    const before = clone(harness);
    expectSyncError(
      () => harness.coordinator.reportChecks(harness.taskId, [
        externalCheck({ status: undefined }),
      ]),
      "invalid_input",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);

    const inheritedFailure = Object.assign(Object.create({ status: "failed" }), {
      id: "inherited-failure",
      checkId: "unit",
      sourceRunId: "external-run-2",
      taskId: "task-1",
      baseRevision: "base-1",
      headRevision: "head-1",
    }) as CheckEvidence;
    const failed = harness.coordinator.reportChecks(harness.taskId, [
      inheritedFailure,
    ]);
    expect(failed.status).toBe("implementation_required");
    expect(failed.blockers).toEqual([{ code: "check_failed", checkId: "unit" }]);
    expect(failed.checkEvidence.at(-1)?.status).toBe("failed");
  });

  it("rejects unsupported implementation check statuses before mutation", async () => {
    const harness = createHarness({ requiredChecks: ["unit"] });
    await harness.coordinator.startImplementation(harness.taskId);
    const before = clone(harness);

    expectSyncError(
      () => harness.coordinator.completeImplementation(
        harness.taskId,
        "run-1",
        "head-1",
        [{ checkId: "unit", status: "unknown" as never }],
      ),
      "invalid_input",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("handles __proto__ as an ordinary opaque check identifier", async () => {
    const harness = createHarness({ requiredChecks: ["__proto__"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "__proto__", status: "failed" },
    ]);

    const result = await approveCurrentHead(harness);
    expect(result.status).toBe("implementation_required");
    expect(result.blockers).toEqual([
      { code: "check_failed", checkId: "__proto__" },
    ]);
    expect(Object.hasOwn(result.currentCheckEvidenceIds, "__proto__")).toBe(true);
  });
});
