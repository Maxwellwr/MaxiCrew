import { describe, expect, it } from "vitest";

import { CoordinatorError } from "../src/coordinator";
import type { RoleAssignment } from "../src/contracts";
import {
  completeSyntheticImplementation,
  createHarness,
  executorAssignment,
  reviewerAssignment,
} from "./support/fixtures";

function expectCoordinatorError(operation: () => unknown, code: string) {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(CoordinatorError);
    expect((error as CoordinatorError).code).toBe(code);
    return;
  }
  throw new Error(`Expected CoordinatorError: ${code}`);
}

async function approveSyntheticTask(harness: ReturnType<typeof createHarness>) {
  await completeSyntheticImplementation(harness, "head-1");
  await harness.coordinator.requestReview(harness.taskId);
  return harness.coordinator.completeReview(
    harness.taskId,
    "run-2",
    "approved",
    [],
  );
}

describe("review evidence freshness", () => {
  it("preserves old approval as history without accepting a new head", async () => {
    const harness = createHarness();
    const approved = await approveSyntheticTask(harness);
    const history = structuredClone(approved.reviewEvidence);
    const externalAuthor: RoleAssignment = {
      roleId: "executor",
      actorId: "actor-external",
      modelFamily: "family-c",
    };

    const changed = harness.coordinator.recordHeadRevision(
      harness.taskId,
      "head-2",
      externalAuthor,
    );
    expect(changed.status).toBe("review_required");
    expect(changed.currentHead).toBe("head-2");
    expect(changed.currentReviewEvidenceId).toBeNull();
    expect(changed.currentCheckEvidenceIds).toEqual({});
    expect(changed.reviewEvidence).toEqual(history);
  });

  it("includes an external head author in reviewer independence", async () => {
    const harness = createHarness();
    await approveSyntheticTask(harness);
    const externalAuthor: RoleAssignment = {
      roleId: "executor",
      actorId: "actor-external",
      modelFamily: "family-c",
    };
    harness.coordinator.recordHeadRevision(
      harness.taskId,
      "head-2",
      externalAuthor,
    );
    harness.coordinator.replaceRoleAssignments([
      executorAssignment,
      { roleId: "reviewer", actorId: "actor-external", modelFamily: "family-b" },
    ]);

    const paused = await harness.coordinator.requestReview(harness.taskId);
    expect(paused.status).toBe("paused");
    expect(paused.blockers).toEqual([{ code: "reviewer_unavailable" }]);

    harness.coordinator.replaceRoleAssignments([
      executorAssignment,
      reviewerAssignment,
    ]);
    const running = await harness.coordinator.requestReview(harness.taskId);
    expect(running.status).toBe("review_running");
  });

  it("rejects empty or unchanged heads without mutating state", async () => {
    const harness = createHarness();
    await approveSyntheticTask(harness);
    const before = structuredClone(harness.coordinator.getTask(harness.taskId));

    for (const head of ["", "head-1"]) {
      expectCoordinatorError(
        () => harness.coordinator.recordHeadRevision(
          harness.taskId,
          head,
          executorAssignment,
        ),
        "invalid_input",
      );
      expect(harness.coordinator.getTask(harness.taskId)).toEqual(before);
    }
  });

  it("rejects head changes during implementation and review runs", async () => {
    const implementationHarness = createHarness();
    await implementationHarness.coordinator.startImplementation(
      implementationHarness.taskId,
    );
    const implementationBefore = structuredClone(
      implementationHarness.coordinator.getTask(implementationHarness.taskId),
    );
    expectCoordinatorError(
      () => implementationHarness.coordinator.recordHeadRevision(
        implementationHarness.taskId,
        "head-2",
        executorAssignment,
      ),
      "invalid_state",
    );
    expect(
      implementationHarness.coordinator.getTask(implementationHarness.taskId),
    ).toEqual(implementationBefore);

    const reviewHarness = createHarness();
    await completeSyntheticImplementation(reviewHarness);
    await reviewHarness.coordinator.requestReview(reviewHarness.taskId);
    const reviewBefore = structuredClone(
      reviewHarness.coordinator.getTask(reviewHarness.taskId),
    );
    expectCoordinatorError(
      () => reviewHarness.coordinator.recordHeadRevision(
        reviewHarness.taskId,
        "head-2",
        executorAssignment,
      ),
      "invalid_state",
    );
    expect(reviewHarness.coordinator.getTask(reviewHarness.taskId)).toEqual(
      reviewBefore,
    );
  });
});
