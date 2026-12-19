import type {
  RunHandle,
  RuntimePort,
  StartRunRequest,
} from "../../src/runtime";

export class InMemoryRuntime implements RuntimePort {
  readonly requests: StartRunRequest[] = [];

  async startRun(request: StartRunRequest): Promise<RunHandle> {
    this.requests.push(structuredClone(request));
    return { id: `run-${this.requests.length}` };
  }
}
