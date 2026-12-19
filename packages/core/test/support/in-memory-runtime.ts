import type {
  RunHandle,
  RuntimePort,
  StartRunRequest,
} from "../../src/runtime";

export class InMemoryRuntime implements RuntimePort {
  readonly requests: StartRunRequest[] = [];
  #nextHandleId: string | undefined;
  #nextError: Error | undefined;
  #nextMutation: ((request: StartRunRequest) => void) | undefined;
  #shouldDefer = false;
  #deferred: { resolve: (handle: RunHandle) => void } | undefined;

  forceNextHandle(id: string): void {
    this.#nextHandleId = id;
  }

  failNext(error: Error): void {
    this.#nextError = error;
  }

  mutateNextRequest(mutation: (request: StartRunRequest) => void): void {
    this.#nextMutation = mutation;
  }

  deferNext(): void {
    this.#shouldDefer = true;
  }

  resolveNext(id: string): void {
    if (!this.#deferred) {
      throw new Error("No deferred runtime start");
    }
    this.#deferred.resolve({ id });
    this.#deferred = undefined;
  }

  async startRun(request: StartRunRequest): Promise<RunHandle> {
    this.requests.push(structuredClone(request));
    const mutation = this.#nextMutation;
    this.#nextMutation = undefined;
    mutation?.(request);

    if (this.#nextError) {
      const error = this.#nextError;
      this.#nextError = undefined;
      throw error;
    }

    if (this.#shouldDefer) {
      this.#shouldDefer = false;
      return new Promise<RunHandle>((resolve) => {
        this.#deferred = { resolve };
      });
    }

    const id = this.#nextHandleId ?? `run-${this.requests.length}`;
    this.#nextHandleId = undefined;
    return { id };
  }
}
