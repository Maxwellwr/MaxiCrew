import { describe, expect, it } from "vitest";

import type { CheckEvidence } from "../src/contracts";
import {
  completeSyntheticImplementation,
  createHarness,
  executorAssignment,
} from "./support/fixtures";

function externalCheck(
  id: string,
  checkId: string,
  status: CheckEvidence["status"],
): CheckEvidence {
  return {
    id,
    checkId,
    sourceRunId: "external-check-run-1",
    taskId: "task-1",
    baseRevision: "base-1",
    headRevision: "head-1",
    status,
  };
}

async function approveWithChecks(harness: ReturnType<typeof createHarness>) {
  await harness.coordinator.requestReview(harness.taskId);
  return harness.coordinator.completeReview(
    harness.taskId,
    "run-2",
    "approved",
    [],
  );
}

describe("check evidence", () => {
  it("pauses for a missing required check and accepts replacement evidence", async () => {
    const harness = createHarness({ requiredChecks: ["unit", "lint"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "passed" },
    ]);

    const paused = await approveWithChecks(harness);
    expect(paused.status).toBe("paused");
    expect(paused.blockers).toEqual([
      { code: "check_missing", checkId: "lint" },
    ]);

    const accepted = harness.coordinator.reportChecks(harness.taskId, [
      externalCheck("evidence-lint-passed", "lint", "passed"),
    ]);
    expect(accepted.status).toBe("accepted");
    expect(accepted.blockers).toEqual([]);
    expect(accepted.checkEvidence).toHaveLength(2);
  });

  it("never treats unavailable as passed and resumes on a later pass", async () => {
    const harness = createHarness({ requiredChecks: ["unit", "lint"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "passed" },
      { checkId: "lint", status: "unavailable" },
    ]);

    const paused = await approveWithChecks(harness);
    expect(paused.status).toBe("paused");
    expect(paused.blockers).toEqual([
      { code: "check_unavailable", checkId: "lint" },
    ]);

    const accepted = harness.coordinator.reportChecks(harness.taskId, [
      externalCheck("evidence-lint-rerun", "lint", "passed"),
    ]);
    expect(accepted.status).toBe("accepted");
    expect(accepted.checkEvidence.map((evidence) => evidence.status)).toEqual([
      "passed",
      "unavailable",
      "passed",
    ]);
  });

  it("gives failed checks precedence over unavailable checks", async () => {
    const harness = createHarness({ requiredChecks: ["unit", "lint"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "failed" },
      { checkId: "lint", status: "unavailable" },
    ]);

    const result = await approveWithChecks(harness);
    expect(result.status).toBe("implementation_required");
    expect(result.blockers).toEqual([
      { code: "check_failed", checkId: "unit" },
    ]);
  });

  it("keeps old check evidence out of the current head", async () => {
    const harness = createHarness({ requiredChecks: ["unit", "lint"] });
    await completeSyntheticImplementation(harness, "head-1", [
      { checkId: "unit", status: "passed" },
      { checkId: "lint", status: "passed" },
    ]);
    await approveWithChecks(harness);

    const changed = harness.coordinator.recordHeadRevision(
      harness.taskId,
      "head-2",
      executorAssignment,
    );
    expect(changed.status).toBe("review_required");
    expect(changed.currentCheckEvidenceIds).toEqual({});
    expect(changed.checkEvidence).toHaveLength(2);
    expect(changed.checkEvidence.every((evidence) =>
      evidence.headRevision === "head-1"
    )).toBe(true);
  });
});
