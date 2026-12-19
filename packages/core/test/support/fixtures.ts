import type { Role, RoleAssignment } from "../../src/contracts";
import { TaskCoordinator } from "../../src/coordinator";
import { InMemoryRuntime } from "./in-memory-runtime";

export const roles: readonly Role[] = [
  { id: "executor", responsibility: "implementation" },
  { id: "reviewer", responsibility: "review" },
];

export const executorAssignment: RoleAssignment = {
  roleId: "executor",
  actorId: "actor-executor",
  modelFamily: "family-a",
};

export const reviewerAssignment: RoleAssignment = {
  roleId: "reviewer",
  actorId: "actor-reviewer",
  modelFamily: "family-b",
};

export function createHarness(options: {
  assignments?: readonly RoleAssignment[];
  requiredChecks?: readonly string[];
  requireDistinctModelFamily?: boolean;
} = {}) {
  const runtime = new InMemoryRuntime();
  const coordinator = new TaskCoordinator({
    runtime,
    roles,
    assignments: options.assignments ?? [executorAssignment, reviewerAssignment],
  });

  coordinator.createTask({
    id: "task-1",
    acceptanceCriteria: ["complete the synthetic task"],
    baseRevision: "base-1",
    requiredChecks: options.requiredChecks,
    reviewPolicy: {
      requireDistinctModelFamily: options.requireDistinctModelFamily,
    },
  });

  return { coordinator, runtime, taskId: "task-1" };
}
