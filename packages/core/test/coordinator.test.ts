import { describe, expect, it } from "vitest";

import { createHarness } from "./support/fixtures";

describe("TaskCoordinator", () => {
  it("runs implementation and independent review through the in-memory runtime", async () => {
    const { coordinator, runtime, taskId } = createHarness();

    expect(coordinator.getTask(taskId)).toMatchObject({
      status: "implementation_required",
      currentHead: "base-1",
    });

    let snapshot = await coordinator.startImplementation(taskId);
    expect(snapshot).toMatchObject({
      status: "implementation_running",
      runs: [
        {
          id: "run-1",
          stage: "implementation",
          baseRevision: "base-1",
          startRevision: "base-1",
          status: "running",
        },
      ],
    });

    snapshot = coordinator.completeImplementation(taskId, "run-1", "head-1", []);
    expect(snapshot.status).toBe("review_required");
    expect(snapshot.currentHead).toBe("head-1");
    expect(snapshot.runs[0]?.status).toBe("completed");

    snapshot = await coordinator.requestReview(taskId);
    expect(snapshot).toMatchObject({
      status: "review_running",
      runs: [
        { id: "run-1" },
        {
          id: "run-2",
          stage: "review",
          baseRevision: "base-1",
          startRevision: "head-1",
          status: "running",
        },
      ],
    });

    expect(runtime.requests.map((request) => ({
      stage: request.stage,
      startRevision: request.startRevision,
    }))).toEqual([
      { stage: "implementation", startRevision: "base-1" },
      { stage: "review", startRevision: "head-1" },
    ]);

    snapshot = coordinator.completeReview(taskId, "run-2", "approved", []);
    expect(snapshot.status).toBe("accepted");
    expect(snapshot.currentHead).toBe("head-1");
    expect(snapshot.reviewEvidence).toHaveLength(1);
    expect(snapshot.reviewEvidence[0]).toMatchObject({
      runId: "run-2",
      taskId,
      baseRevision: "base-1",
      headRevision: "head-1",
      verdict: "approved",
      findings: [],
    });
    expect(snapshot.currentReviewEvidenceId).toBe(snapshot.reviewEvidence[0]?.id);
  });
});
