import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { devNull } from "node:os";
import {
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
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

    const root = await this.#validateWorktreesRoot(input.worktreesRoot, repositoryRoot);
    mkdirSync(root, { recursive: true });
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

  async collectDiff(worktreePath: string): Promise<DiffResult> {
    const owned = this.#requireOwned(worktreePath);
    await this.#requireRegistration(owned);
    const headRevision = await this.#head(owned.path);
    const statusBefore = await this.#status(owned.path);
    const result = await this.#runner({
      cwd: owned.path,
      args: [
        "-c",
        "core.fsmonitor=false",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--binary",
        "--full-index",
        owned.baseRevision,
        headRevision,
      ],
    });
    const statusAfter = await this.#status(owned.path);
    const finalHead = await this.#head(owned.path);
    if (finalHead !== headRevision) {
      throw new GitError("worktree_changed", "Worktree head changed during diff collection");
    }

    return {
      worktreePath: owned.path,
      baseRevision: owned.baseRevision,
      headRevision,
      patch: result.stdout,
      clean: statusBefore.length === 0 && statusAfter.length === 0,
    };
  }

  async removeWorktree(worktreePath: string): Promise<CleanupResult> {
    const owned = this.#requireOwned(worktreePath);
    const registration = await this.#requireRegistration(owned);
    if (registration.branch !== owned.branch) {
      throw new GitError("worktree_changed", "Worktree branch changed");
    }
    const headRevision = await this.#head(owned.path);
    if ((await this.#status(owned.path)).length !== 0) {
      throw new GitError("worktree_dirty", "Worktree has uncommitted files");
    }

    await this.#runner({
      cwd: owned.repositoryRoot,
      args: ["worktree", "remove", "--", owned.path],
    });
    this.#owned.delete(owned.path);
    return {
      worktreePath: owned.path,
      branch: owned.branch,
      headRevision,
    };
  }

  async #validateWorktreesRoot(
    inputRoot: string,
    repositoryRoot: string,
  ): Promise<string> {
    let ancestor = inputRoot;
    while (!existsSync(ancestor)) {
      const parent = dirname(ancestor);
      if (parent === ancestor) {
        throw new GitError("invalid_input", "Worktrees root has no existing ancestor");
      }
      ancestor = parent;
    }
    const canonicalAncestor = realpathSync(ancestor);
    const root = resolve(canonicalAncestor, relative(ancestor, inputRoot));
    const registrations = await this.listWorktrees(repositoryRoot);
    const checkouts = [
      repositoryRoot,
      ...registrations.map((registration) => registration.path),
    ];
    if (checkouts.some((checkout) => this.#isSameOrInside(checkout, root))) {
      throw new GitError(
        "invalid_input",
        "Worktrees root must not nest inside a Git checkout",
      );
    }

    try {
      await this.#runner({
        cwd: canonicalAncestor,
        args: ["rev-parse", "--show-toplevel"],
      });
      throw new GitError(
        "invalid_input",
        "Worktrees root must not belong to another Git worktree",
      );
    } catch (error) {
      if (error instanceof GitError && error.code === "invalid_input") {
        throw error;
      }
    }
    return root;
  }

  #isSameOrInside(parent: string, child: string): boolean {
    const path = relative(parent, child);
    return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
  }

  #requireOwned(worktreePath: string): OwnedWorktree {
    const owned = this.#owned.get(worktreePath);
    if (!owned) {
      throw new GitError("not_owned", "Worktree is not owned by this manager");
    }
    return owned;
  }

  async #requireRegistration(owned: OwnedWorktree) {
    if (!existsSync(owned.path)) {
      throw new GitError("worktree_missing", "Owned worktree path is missing");
    }
    const registrations = await this.listWorktrees(owned.repositoryRoot);
    const registration = registrations.find((candidate) => candidate.path === owned.path);
    if (!registration) {
      throw new GitError("worktree_missing", "Owned worktree registration is missing");
    }
    return registration;
  }

  async #head(worktreePath: string): Promise<string> {
    const result = await this.#runner({
      cwd: worktreePath,
      args: ["rev-parse", "HEAD"],
    });
    return result.stdout.toString("utf8").trim();
  }

  async #status(worktreePath: string): Promise<Buffer> {
    const result = await this.#runner({
      cwd: worktreePath,
      args: [
        "-c",
        "core.fsmonitor=false",
        "status",
        "--porcelain=v1",
        "-z",
      ],
    });
    return result.stdout;
  }

  protected async listWorktrees(repositoryRoot: string) {
    const result = await this.#runner({
      cwd: repositoryRoot,
      args: ["worktree", "list", "--porcelain", "-z"],
    });
    return parseWorktreeList(result.stdout);
  }
}
