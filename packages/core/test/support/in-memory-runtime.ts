import type {
  RunHandle,
  RuntimePort,
  StartRunRequest,
} from "../../src/runtime";

export class InMemoryRuntime implements RuntimePort {
  readonly requests: StartRunRequest[] = [];
  #nextHandleId: string | undefined;
  #nextError: Error | undefined;

  forceNextHandle(id: string): void {
    this.#nextHandleId = id;
  }

  failNext(error: Error): void {
    this.#nextError = error;
  }

  async startRun(request: StartRunRequest): Promise<RunHandle> {
    this.requests.push(structuredClone(request));
    if (this.#nextError) {
      const error = this.#nextError;
      this.#nextError = undefined;
      throw error;
    }

    const id = this.#nextHandleId ?? `run-${this.requests.length}`;
    this.#nextHandleId = undefined;
    return { id };
  }
}
