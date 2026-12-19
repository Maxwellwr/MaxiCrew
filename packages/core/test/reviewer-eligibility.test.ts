import { describe, expect, it } from "vitest";

import type { RoleAssignment } from "../src/contracts";
import {
  completeSyntheticImplementation,
  createHarness,
  executorAssignment,
  reviewerAssignment,
} from "./support/fixtures";

describe("reviewer eligibility", () => {
  it("pauses without a reviewer and retries after assignments are replaced", async () => {
    const harness = createHarness({ assignments: [executorAssignment] });
    await completeSyntheticImplementation(harness);

    const paused = await harness.coordinator.requestReview(harness.taskId);
    expect(paused.status).toBe("paused");
    expect(paused.blockers).toEqual([{ code: "reviewer_unavailable" }]);
    expect(harness.runtime.requests).toHaveLength(1);

    harness.coordinator.replaceRoleAssignments([
      executorAssignment,
      reviewerAssignment,
    ]);
    const running = await harness.coordinator.requestReview(harness.taskId);
    expect(running.status).toBe("review_running");
    expect(running.blockers).toEqual([]);
    expect(harness.runtime.requests).toHaveLength(2);
  });

  it("rejects the implementation actor as reviewer", async () => {
    const sameActor: RoleAssignment = {
      roleId: "reviewer",
      actorId: executorAssignment.actorId,
      modelFamily: "family-b",
    };
    const harness = createHarness({
      assignments: [executorAssignment, sameActor],
    });
    await completeSyntheticImplementation(harness);

    const paused = await harness.coordinator.requestReview(harness.taskId);
    expect(paused.status).toBe("paused");
    expect(paused.blockers).toEqual([{ code: "reviewer_unavailable" }]);
    expect(harness.runtime.requests).toHaveLength(1);
  });

  it("allows a different actor from the same family by default", async () => {
    const sameFamily: RoleAssignment = {
      ...reviewerAssignment,
      modelFamily: executorAssignment.modelFamily,
    };
    const harness = createHarness({
      assignments: [executorAssignment, sameFamily],
    });
    await completeSyntheticImplementation(harness);

    const running = await harness.coordinator.requestReview(harness.taskId);
    expect(running.status).toBe("review_running");
  });

  it("pauses for the same family when policy requires distinct families", async () => {
    const sameFamily: RoleAssignment = {
      ...reviewerAssignment,
      modelFamily: executorAssignment.modelFamily,
    };
    const harness = createHarness({
      assignments: [executorAssignment, sameFamily],
      requireDistinctModelFamily: true,
    });
    await completeSyntheticImplementation(harness);

    const paused = await harness.coordinator.requestReview(harness.taskId);
    expect(paused.status).toBe("paused");
    expect(paused.blockers).toEqual([{ code: "reviewer_unavailable" }]);
    expect(harness.runtime.requests).toHaveLength(1);
  });

  it("rejects every recorded implementation actor, not only the latest", async () => {
    const secondExecutor: RoleAssignment = {
      roleId: "executor",
      actorId: "actor-second-executor",
      modelFamily: "family-c",
    };
    const harness = createHarness();
    await completeSyntheticImplementation(harness, "head-1");
    await harness.coordinator.requestReview(harness.taskId);
    harness.coordinator.completeReview(
      harness.taskId,
      "run-2",
      "changes_requested",
      ["repair required"],
    );

    harness.coordinator.replaceRoleAssignments([secondExecutor]);
    await completeSyntheticImplementation(harness, "head-2");

    harness.coordinator.replaceRoleAssignments([
      secondExecutor,
      {
        roleId: "reviewer",
        actorId: executorAssignment.actorId,
        modelFamily: "family-b",
      },
    ]);
    const paused = await harness.coordinator.requestReview(harness.taskId);
    expect(paused.status).toBe("paused");
    expect(paused.blockers).toEqual([{ code: "reviewer_unavailable" }]);
    expect(harness.runtime.requests.map((request) => request.stage)).toEqual([
      "implementation",
      "review",
      "repair",
    ]);
  });
});
