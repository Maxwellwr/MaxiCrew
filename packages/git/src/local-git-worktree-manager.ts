import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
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

interface OwnedRecord extends OwnedWorktree {
  commonGitDir: string;
  gitDir: string;
  identityPath: string;
  identity: string;
}

export class LocalGitWorktreeManager {
  readonly #owned = new Map<string, OwnedRecord>();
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
    if (
      !input.repositoryPath.trim()
      || !input.taskId.trim()
      || !input.baseRevision.trim()
    ) {
      throw new GitError("invalid_input", "Repository, task and base revision are required");
    }
    if (!isAbsolute(input.worktreesRoot)) {
      throw new GitError("invalid_input", "Worktrees root must be absolute");
    }

    const repositoryResult = await this.#runner({
      cwd: input.repositoryPath,
      args: ["rev-parse", "--show-toplevel"],
    });
    const repositoryPath = this.#singleOutputLine(repositoryResult.stdout);
    if (!repositoryPath) {
      throw new GitError("invalid_input", "Git returned an empty repository root");
    }
    const repositoryRoot = realpathSync(repositoryPath);
    const baseRevision = await this.#resolveBase(repositoryRoot, input.baseRevision);
    const root = await this.#validateWorktreesRoot(input.worktreesRoot, repositoryRoot);

    const id = this.#idGenerator();
    if (!id.trim()) {
      throw new GitError("invalid_input", "Generated worktree ID must not be empty");
    }
    const readable = input.taskId.trim().replace(/[^a-zA-Z0-9._-]+/g, "-");
    const path = join(root, `${readable}-${id}`);
    const branch = `maxicrew/${readable}-${id}`;
    await this.#validateBranch(branch);
    this.#requireMissingEntry(path);

    mkdirSync(root, { recursive: true });
    if (realpathSync(root) !== root) {
      throw new GitError("invalid_input", "Worktrees root changed during creation");
    }
    this.#requireMissingEntry(path);

    await this.#runner({
      cwd: repositoryRoot,
      args: ["worktree", "add", "-b", branch, "--", path, baseRevision],
    });

    const canonicalPath = realpathSync(path);
    const { commonGitDir, gitDir } = await this.#checkoutGitDirs(canonicalPath);
    const identityPath = join(gitDir, "maxicrew-identity");
    writeFileSync(identityPath, id, { flag: "wx" });
    const owned: OwnedRecord = {
      path: canonicalPath,
      repositoryRoot,
      branch,
      baseRevision,
      commonGitDir,
      gitDir,
      identityPath,
      identity: id,
    };
    this.#owned.set(canonicalPath, owned);
    return this.#publicWorktree(owned);
  }

  async collectDiff(worktreePath: string): Promise<DiffResult> {
    const owned = this.#requireOwned(worktreePath);
    await this.#requireRegistration(owned);
    const headRevision = await this.#head(owned.path);
    const dirtyBefore = await this.#isDirty(owned.path);
    const result = await this.#runner({
      cwd: owned.path,
      args: [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--binary",
        "--full-index",
        owned.baseRevision,
        headRevision,
      ],
    });
    const dirtyAfter = await this.#isDirty(owned.path);
    const finalHead = await this.#head(owned.path);
    if (finalHead !== headRevision) {
      throw new GitError("worktree_changed", "Worktree head changed during diff collection");
    }

    return {
      worktreePath: owned.path,
      baseRevision: owned.baseRevision,
      headRevision,
      patch: result.stdout,
      clean: !dirtyBefore && !dirtyAfter,
    };
  }

  async removeWorktree(worktreePath: string): Promise<CleanupResult> {
    const owned = this.#requireOwned(worktreePath);
    const registration = await this.#requireRegistration(owned);
    if (registration.branch !== owned.branch) {
      throw new GitError("worktree_changed", "Worktree branch changed");
    }
    const headRevision = await this.#head(owned.path);
    if (await this.#isDirty(owned.path)) {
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

  async #resolveBase(repositoryRoot: string, revision: string): Promise<string> {
    try {
      const base = await this.#runner({
        cwd: repositoryRoot,
        args: [
          "rev-parse",
          "--verify",
          "--end-of-options",
          `${revision}^{commit}`,
        ],
      });
      const baseRevision = this.#singleOutputLine(base.stdout);
      const object = await this.#runner({
        cwd: repositoryRoot,
        args: ["cat-file", "-t", baseRevision],
      });
      if (this.#singleOutputLine(object.stdout) !== "commit") {
        throw new GitError("invalid_base", "Base object is not a commit");
      }
      return baseRevision;
    } catch (error) {
      throw new GitError("invalid_base", "Base revision does not resolve to a commit", {
        cause: error,
      });
    }
  }

  async #validateBranch(branch: string): Promise<void> {
    try {
      await this.#runner({
        cwd: "/",
        args: ["check-ref-format", "--branch", branch],
      });
    } catch (error) {
      throw new GitError("invalid_input", "Generated branch name is invalid", {
        cause: error,
      });
    }
  }

  async #validateWorktreesRoot(
    inputRoot: string,
    repositoryRoot: string,
  ): Promise<string> {
    const normalizedRoot = resolve(inputRoot);
    let ancestor = normalizedRoot;
    while (!existsSync(ancestor)) {
      const parent = dirname(ancestor);
      if (parent === ancestor) {
        throw new GitError("invalid_input", "Worktrees root has no existing ancestor");
      }
      ancestor = parent;
    }
    const canonicalAncestor = realpathSync(ancestor);
    const root = resolve(canonicalAncestor, relative(ancestor, normalizedRoot));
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

    for (let current = canonicalAncestor; ; current = dirname(current)) {
      if (this.#entryExists(join(current, ".git"))) {
        try {
          await this.#runner({
            cwd: current,
            args: ["rev-parse", "--show-toplevel"],
          });
        } catch (error) {
          throw new GitError(
            "invalid_input",
            "Unable to verify an enclosing Git worktree",
            { cause: error },
          );
        }
        throw new GitError(
          "invalid_input",
          "Worktrees root must not belong to another Git worktree",
        );
      }
      const parent = dirname(current);
      if (parent === current) {
        break;
      }
    }
    return root;
  }

  #isSameOrInside(parent: string, child: string): boolean {
    const path = relative(parent, child);
    return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
  }

  #requireOwned(worktreePath: string): OwnedRecord {
    const owned = this.#owned.get(worktreePath);
    if (!owned) {
      throw new GitError("not_owned", "Worktree is not owned by this manager");
    }
    return owned;
  }

  async #requireRegistration(owned: OwnedRecord) {
    if (!this.#entryExists(owned.path)) {
      throw new GitError("worktree_missing", "Owned worktree path is missing");
    }
    try {
      if (realpathSync(owned.path) !== owned.path) {
        throw new Error("Canonical checkout path changed");
      }
      const { commonGitDir, gitDir } = await this.#checkoutGitDirs(owned.path);
      if (
        commonGitDir !== owned.commonGitDir
        || gitDir !== owned.gitDir
        || readFileSync(owned.identityPath, "utf8") !== owned.identity
      ) {
        throw new Error("Checkout identity changed");
      }
    } catch (error) {
      throw new GitError("worktree_changed", "Owned checkout identity changed", {
        cause: error,
      });
    }

    const registrations = await this.listWorktrees(owned.repositoryRoot);
    const registration = registrations.find((candidate) => candidate.path === owned.path);
    if (!registration) {
      throw new GitError("worktree_missing", "Owned worktree registration is missing");
    }
    return registration;
  }

  async #checkoutGitDirs(worktreePath: string) {
    const gitDirResult = await this.#runner({
      cwd: worktreePath,
      args: ["rev-parse", "--git-dir"],
    });
    const commonResult = await this.#runner({
      cwd: worktreePath,
      args: ["rev-parse", "--git-common-dir"],
    });
    const gitDir = this.#singleOutputLine(gitDirResult.stdout);
    const commonGitDir = this.#singleOutputLine(commonResult.stdout);
    return {
      gitDir: realpathSync(resolve(worktreePath, gitDir)),
      commonGitDir: realpathSync(resolve(worktreePath, commonGitDir)),
    };
  }

  async #head(worktreePath: string): Promise<string> {
    const result = await this.#runner({
      cwd: worktreePath,
      args: ["rev-parse", "HEAD"],
    });
    return this.#singleOutputLine(result.stdout);
  }

  async #status(worktreePath: string): Promise<Buffer> {
    const result = await this.#runner({
      cwd: worktreePath,
      args: ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    });
    return result.stdout;
  }

  async #hasConcealingIndexFlags(worktreePath: string): Promise<boolean> {
    const result = await this.#runner({
      cwd: worktreePath,
      args: ["ls-files", "-v", "-z"],
    });
    return result.stdout.toString("utf8").split("\0").some((entry) =>
      entry.length > 0 && !entry.startsWith("H ")
    );
  }

  async #isDirty(worktreePath: string): Promise<boolean> {
    return (await this.#status(worktreePath)).length !== 0
      || await this.#hasConcealingIndexFlags(worktreePath);
  }

  #singleOutputLine(output: Buffer): string {
    const value = output.toString("utf8");
    return value.endsWith("\n") ? value.slice(0, -1) : value;
  }

  #entryExists(path: string): boolean {
    try {
      lstatSync(path);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        return false;
      }
      throw new GitError("invalid_input", "Unable to inspect a Git path", { cause: error });
    }
  }

  #requireMissingEntry(path: string): void {
    if (this.#entryExists(path)) {
      throw new GitError("invalid_input", "Worktree destination already exists");
    }
  }

  #publicWorktree(owned: OwnedRecord): OwnedWorktree {
    return {
      path: owned.path,
      repositoryRoot: owned.repositoryRoot,
      branch: owned.branch,
      baseRevision: owned.baseRevision,
    };
  }

  protected async listWorktrees(repositoryRoot: string) {
    const result = await this.#runner({
      cwd: repositoryRoot,
      args: ["worktree", "list", "--porcelain", "-z"],
    });
    return parseWorktreeList(result.stdout);
  }
}
