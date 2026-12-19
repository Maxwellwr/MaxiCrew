import { describe, expect, it } from "vitest";

import type {
  CheckEvidence,
  CreateTaskInput,
  Run,
  TaskSnapshot,
} from "../src/contracts";
import { CoordinatorError, TaskCoordinator } from "../src/coordinator";
import {
  completeSyntheticImplementation,
  createHarness,
  executorAssignment,
  reviewerAssignment,
  roles,
} from "./support/fixtures";
import { InMemoryRuntime } from "./support/in-memory-runtime";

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

describe("coordinator transition integrity", () => {
  it("rejects invalid and duplicate task definitions without replacing state", () => {
    const harness = createHarness();
    const before = clone(harness);
    const invalidInputs: CreateTaskInput[] = [
      { id: "", acceptanceCriteria: ["criterion"], baseRevision: "base-1" },
      { id: "empty-criteria", acceptanceCriteria: [], baseRevision: "base-1" },
      { id: "blank-criterion", acceptanceCriteria: [""], baseRevision: "base-1" },
      { id: "empty-base", acceptanceCriteria: ["criterion"], baseRevision: "" },
      {
        id: "empty-check",
        acceptanceCriteria: ["criterion"],
        baseRevision: "base-1",
        requiredChecks: [""],
      },
      {
        id: "duplicate-checks",
        acceptanceCriteria: ["criterion"],
        baseRevision: "base-1",
        requiredChecks: ["unit", "unit"],
      },
    ];

    for (const input of invalidInputs) {
      expectSyncError(() => harness.coordinator.createTask(input), "invalid_input");
    }
    expectSyncError(
      () => harness.coordinator.createTask({
        id: "task-1",
        acceptanceCriteria: ["replacement"],
        baseRevision: "another-base",
      }),
      "duplicate_task",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("rejects unknown tasks and runs without mutation", async () => {
    const harness = createHarness();
    const before = clone(harness);
    expectSyncError(() => harness.coordinator.getTask("missing"), "task_not_found");
    await expectAsyncError(
      () => harness.coordinator.startImplementation("missing"),
      "task_not_found",
    );
    expectSyncError(
      () => harness.coordinator.completeImplementation(
        harness.taskId,
        "missing-run",
        "head-1",
        [],
      ),
      "run_not_found",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("rejects a run owned by another task", async () => {
    const harness = createHarness();
    harness.coordinator.createTask({
      id: "task-2",
      acceptanceCriteria: ["other task"],
      baseRevision: "base-2",
    });
    await harness.coordinator.startImplementation(harness.taskId);
    const taskOneBefore = clone(harness);
    const taskTwoBefore = structuredClone(harness.coordinator.getTask("task-2"));

    expectSyncError(
      () => harness.coordinator.completeImplementation(
        "task-2",
        "run-1",
        "head-2",
        [],
      ),
      "run_mismatch",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(taskOneBefore);
    expect(harness.coordinator.getTask("task-2")).toEqual(taskTwoBefore);
  });

  it("rejects invalid states, repeated completion and wrong run stages", async () => {
    const early = createHarness();
    const earlyBefore = clone(early);
    await expectAsyncError(
      () => early.coordinator.requestReview(early.taskId),
      "invalid_state",
    );
    expect(early.coordinator.getTask(early.taskId)).toEqual(earlyBefore);

    const harness = createHarness();
    await harness.coordinator.startImplementation(harness.taskId);
    let before = clone(harness);
    await expectAsyncError(
      () => harness.coordinator.startImplementation(harness.taskId),
      "invalid_state",
    );
    expectSyncError(
      () => harness.coordinator.completeReview(
        harness.taskId,
        "run-1",
        "approved",
        [],
      ),
      "run_mismatch",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);

    harness.coordinator.completeImplementation(
      harness.taskId,
      "run-1",
      "head-1",
      [],
    );
    before = clone(harness);
    expectSyncError(
      () => harness.coordinator.completeImplementation(
        harness.taskId,
        "run-1",
        "head-2",
        [],
      ),
      "invalid_state",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);

    await harness.coordinator.requestReview(harness.taskId);
    before = clone(harness);
    await expectAsyncError(
      () => harness.coordinator.requestReview(harness.taskId),
      "invalid_state",
    );
    expectSyncError(
      () => harness.coordinator.completeImplementation(
        harness.taskId,
        "run-2",
        "head-2",
        [],
      ),
      "run_mismatch",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("rejects stale, foreign and duplicate external evidence atomically", async () => {
    const harness = createHarness({ requiredChecks: ["unit"] });
    await completeSyntheticImplementation(harness);
    await harness.coordinator.requestReview(harness.taskId);
    harness.coordinator.completeReview(harness.taskId, "run-2", "approved", []);
    const before = clone(harness);

    for (const evidence of [
      externalCheck({ taskId: "other-task" }),
      externalCheck({ baseRevision: "other-base" }),
      externalCheck({ headRevision: "other-head" }),
    ]) {
      expectSyncError(
        () => harness.coordinator.reportChecks(harness.taskId, [evidence]),
        "evidence_mismatch",
      );
      expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
    }
    expectSyncError(
      () => harness.coordinator.reportChecks(harness.taskId, [
        externalCheck({ id: "evidence-a" }),
        externalCheck({ id: "evidence-b" }),
      ]),
      "invalid_input",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);

    harness.coordinator.reportChecks(harness.taskId, [externalCheck()]);
    const accepted = clone(harness);
    expectSyncError(
      () => harness.coordinator.reportChecks(harness.taskId, [externalCheck()]),
      "duplicate_evidence",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(accepted);
  });

  it("rejects duplicate runtime handles without adding a run", async () => {
    const harness = createHarness();
    await completeSyntheticImplementation(harness);
    await harness.coordinator.requestReview(harness.taskId);
    harness.coordinator.completeReview(
      harness.taskId,
      "run-2",
      "changes_requested",
      ["repair"],
    );
    harness.runtime.forceNextHandle("run-1");
    const before = clone(harness);

    await expectAsyncError(
      () => harness.coordinator.startImplementation(harness.taskId),
      "duplicate_run",
    );
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("propagates runtime start failures while preserving stable state", async () => {
    const harness = createHarness();
    await completeSyntheticImplementation(harness);
    await harness.coordinator.requestReview(harness.taskId);
    harness.coordinator.completeReview(
      harness.taskId,
      "run-2",
      "changes_requested",
      ["repair"],
    );
    const failure = new Error("synthetic runtime failure");
    harness.runtime.failNext(failure);
    const before = clone(harness);

    await expect(
      harness.coordinator.startImplementation(harness.taskId),
    ).rejects.toBe(failure);
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
  });

  it("validates role assignments before replacing the available set", async () => {
    const invalidAssignments = [
      { roleId: "", actorId: "actor", modelFamily: "family" },
      { roleId: "executor", actorId: "", modelFamily: "family" },
      { roleId: "executor", actorId: "actor", modelFamily: "" },
      { roleId: "unknown", actorId: "actor", modelFamily: "family" },
    ];
    const harness = createHarness();
    const before = clone(harness);
    for (const assignment of invalidAssignments) {
      expectSyncError(
        () => harness.coordinator.replaceRoleAssignments([assignment]),
        "invalid_input",
      );
      expectSyncError(
        () => new TaskCoordinator({
          runtime: new InMemoryRuntime(),
          roles,
          assignments: [assignment],
        }),
        "invalid_input",
      );
    }
    expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);

    const running = await harness.coordinator.startImplementation(harness.taskId);
    expect(running.status).toBe("implementation_running");
  });

  it("isolates returned snapshots from internal state", async () => {
    const harness = createHarness();
    await harness.coordinator.startImplementation(harness.taskId);
    const snapshot = harness.coordinator.getTask(harness.taskId);
    (snapshot as { currentHead: string }).currentHead = "corrupted-head";
    (snapshot.runs as Run[]).pop();
    snapshot.blockers = [{ code: "reviewer_unavailable" }];

    expect(harness.coordinator.getTask(harness.taskId)).toMatchObject({
      currentHead: "base-1",
      status: "implementation_running",
      runs: [{ id: "run-1", status: "running" }],
      blockers: [],
    });
  });
});
