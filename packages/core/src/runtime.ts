import type { RoleAssignment, RunStage, Task } from "./contracts";

export interface StartRunRequest {
  task: Task;
  assignment: RoleAssignment;
  stage: RunStage;
  baseRevision: string;
  startRevision: string;
}

export interface RunHandle {
  id: string;
}

export interface RuntimePort {
  startRun(request: StartRunRequest): Promise<RunHandle>;
}
