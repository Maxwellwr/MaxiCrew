import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { devNull } from "node:os";
import { isAbsolute, join } from "node:path";
import type {
  CleanupResult,
  CreateWorktreeInput,
  DiffResult,
  OwnedWorktree,
} from "./contracts";
import { GitError } from "./errors";
import { parseWorktreeList } from "./porcelain";
import {
  runGit,
  type CommandRunner,
} from "./process";

export class LocalGitWorktreeManager {
  readonly #owned = new Map<string, OwnedWorktree>();
  readonly #idGenerator: () => string;
  readonly #runner: CommandRunner;

  constructor(options: {
    idGenerator?: () => string;
    runner?: CommandRunner;
  } = {}) {
    this.#idGenerator = options.idGenerator ?? randomUUID;
    this.#runner = options.runner ?? runGit;
  }

  async createWorktree(input: CreateWorktreeInput): Promise<OwnedWorktree> {
    if (input.trust !== "trusted") {
      throw new GitError("invalid_trust", "Explicit repository trust is required");
    }
    if (!input.taskId.trim() || !input.baseRevision.trim()) {
      throw new GitError("invalid_input", "Task and base revision are required");
    }
    if (!isAbsolute(input.worktreesRoot)) {
      throw new GitError("invalid_input", "Worktrees root must be absolute");
    }

    const repositoryResult = await this.#runner({
      cwd: input.repositoryPath,
      args: ["rev-parse", "--show-toplevel"],
    });
    const repositoryRoot = realpathSync(repositoryResult.stdout.toString("utf8").trim());
    let baseRevision: string;
    try {
      const base = await this.#runner({
        cwd: repositoryRoot,
        args: [
          "rev-parse",
          "--verify",
          "--end-of-options",
          `${input.baseRevision}^{commit}`,
        ],
      });
      baseRevision = base.stdout.toString("utf8").trim();
    } catch (error) {
      throw new GitError("invalid_base", "Base revision does not resolve to a commit", {
        cause: error,
      });
    }

    mkdirSync(input.worktreesRoot, { recursive: true });
    const root = realpathSync(input.worktreesRoot);
    const id = this.#idGenerator();
    if (!id.trim()) {
      throw new GitError("invalid_input", "Generated worktree ID must not be empty");
    }
    const readable = input.taskId.trim().replace(/[^a-zA-Z0-9._-]+/g, "-");
    const path = join(root, `${readable}-${id}`);
    const branch = `maxicrew/${readable}-${id}`;
    if (existsSync(path)) {
      throw new GitError("invalid_input", "Worktree destination already exists");
    }

    await this.#runner({
      cwd: repositoryRoot,
      args: [
        "-c",
        `core.hooksPath=${devNull}`,
        "-c",
        "core.fsmonitor=false",
        "worktree",
        "add",
        "-b",
        branch,
        "--",
        path,
        baseRevision,
      ],
    });
    const owned: OwnedWorktree = {
      path,
      repositoryRoot,
      branch,
      baseRevision,
    };
    this.#owned.set(path, owned);
    return { ...owned };
  }

  async collectDiff(_worktreePath: string): Promise<DiffResult> {
    throw new GitError("not_implemented", "Not implemented");
  }

  async removeWorktree(_worktreePath: string): Promise<CleanupResult> {
    throw new GitError("not_implemented", "Not implemented");
  }

  protected async listWorktrees(repositoryRoot: string) {
    const result = await this.#runner({
      cwd: repositoryRoot,
      args: ["worktree", "list", "--porcelain", "-z"],
    });
    return parseWorktreeList(result.stdout);
  }
}
