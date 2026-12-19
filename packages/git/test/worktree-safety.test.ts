import {
  existsSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { CreateWorktreeInput } from "../src/contracts";
import { GitError } from "../src/errors";
import { LocalGitWorktreeManager } from "../src/local-git-worktree-manager";
import { runGit } from "../src/process";
import {
  commitTestFile,
  createTestRepository,
  removeTestRepository,
  writeExecutable,
  type TestRepository,
} from "./support/repository";

const fixtures: TestRepository[] = [];

function fixture() {
  const value = createTestRepository();
  fixtures.push(value);
  return value;
}

function input(test: TestRepository): CreateWorktreeInput {
  return {
    repositoryPath: test.repository,
    worktreesRoot: test.worktreesRoot,
    taskId: "safety-task",
    baseRevision: test.baseRevision,
    trust: "trusted",
  };
}

afterEach(() => {
  for (const value of fixtures.splice(0)) {
    removeTestRepository(value);
  }
});

describe("trust and path safety", () => {
  it("does not redirect Git through inherited GIT_DIR", async () => {
    const test = fixture();
    const other = fixture();
    const previous = process.env.GIT_DIR;
    process.env.GIT_DIR = join(other.repository, ".git");
    try {
      const manager = new LocalGitWorktreeManager();
      const owned = await manager.createWorktree(input(test));
      expect(owned.repositoryRoot).toBe(test.repository);
      expect(owned.baseRevision).toBe(test.baseRevision);
      expect(existsSync(join(owned.path, "README.md"))).toBe(true);
    } finally {
      if (previous === undefined) {
        delete process.env.GIT_DIR;
      } else {
        process.env.GIT_DIR = previous;
      }
    }
  });

  it("suppresses repository hooks and external checkout/diff helpers", async () => {
    const test = fixture();
    const marker = join(test.root, "unexpected-execution");
    const hook = join(test.root, "post-checkout");
    writeExecutable(hook, `#!/bin/sh\nprintf executed >> "${marker}"\n`);
    const hooks = join(test.root, "hooks");
    mkdirSync(hooks);
    writeExecutable(join(hooks, "post-checkout"), `#!/bin/sh\nprintf executed >> "${marker}"\n`);
    test.git(test.repository, ["config", "core.hooksPath", hooks]);
    test.git(test.repository, ["config", "diff.external", hook]);
    test.git(test.repository, ["config", "diff.synthetic.textconv", hook]);

    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(input(test));
    commitTestFile(test, owned.path, "file.txt", "diff content\n");
    writeFileSync(join(owned.path, ".gitattributes"), "*.txt diff=synthetic\n");
    test.git(owned.path, ["add", ".gitattributes"]);
    test.git(owned.path, ["commit", "-m", "Synthetic attributes"]);
    test.git(test.repository, ["config", "core.fsmonitor", hook]);
    await manager.collectDiff(owned.path);

    expect(existsSync(marker)).toBe(false);
  });

  it("rejects relative and nested roots before creating destinations", async () => {
    const test = fixture();
    const other = fixture();
    const manager = new LocalGitWorktreeManager();
    const candidates = [
      "relative-worktrees",
      join(test.repository, "nested-worktrees"),
      join(other.repository, "nested-worktrees"),
    ];

    for (const worktreesRoot of candidates) {
      await expect(manager.createWorktree({
        ...input(test),
        worktreesRoot,
      })).rejects.toMatchObject({ code: "invalid_input" });
      if (!worktreesRoot.startsWith("relative")) {
        expect(existsSync(worktreesRoot)).toBe(false);
      }
    }
    expect(existsSync(resolve(process.cwd(), "relative-worktrees"))).toBe(false);
  });

  it("rejects an existing generated destination without replacing it", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager({ idGenerator: () => "fixed" });
    const owned = await manager.createWorktree(input(test));
    writeFileSync(join(owned.path, "keep.txt"), "preserved\n");

    await expect(manager.createWorktree(input(test))).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(existsSync(join(owned.path, "keep.txt"))).toBe(true);
  });

  it("rejects empty tasks, invalid bases and non-repositories without adoption", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    await expect(manager.createWorktree({
      ...input(test),
      taskId: " ",
    })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(manager.createWorktree({
      ...input(test),
      baseRevision: "missing-branch",
    })).rejects.toMatchObject({ code: "invalid_base" });
    await expect(manager.createWorktree({
      ...input(test),
      repositoryPath: test.root,
    })).rejects.toMatchObject({ code: "git_failed" });
  });
});

describe("ownership safety", () => {
  it("refuses tracked and untracked dirty worktrees", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const tracked = await manager.createWorktree(input(test));
    const untracked = await manager.createWorktree(input(test));
    writeFileSync(join(tracked.path, "README.md"), "dirty\n");
    writeFileSync(join(untracked.path, "untracked.txt"), "dirty\n");

    for (const owned of [tracked, untracked]) {
      await expect(manager.removeWorktree(owned.path)).rejects.toMatchObject({
        code: "worktree_dirty",
      });
      expect(existsSync(owned.path)).toBe(true);
    }
  });

  it("preserves the main checkout, manual worktrees and new-manager ownership", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(input(test));
    const manualPath = join(test.root, "manual-worktree");
    test.git(test.repository, [
      "worktree",
      "add",
      "-b",
      "manual-branch",
      manualPath,
      test.baseRevision,
    ]);

    await expect(manager.removeWorktree(test.repository)).rejects.toMatchObject({
      code: "not_owned",
    });
    await expect(manager.removeWorktree(manualPath)).rejects.toMatchObject({
      code: "not_owned",
    });
    await expect(new LocalGitWorktreeManager().removeWorktree(owned.path)).rejects.toMatchObject({
      code: "not_owned",
    });
    expect(existsSync(test.repository)).toBe(true);
    expect(existsSync(manualPath)).toBe(true);
    expect(existsSync(owned.path)).toBe(true);
  });

  it("refuses missing registrations and changed branches without deleting files", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const missing = await manager.createWorktree(input(test));
    test.git(test.repository, ["worktree", "remove", missing.path]);
    await expect(manager.removeWorktree(missing.path)).rejects.toMatchObject({
      code: "worktree_missing",
    });

    const changed = await manager.createWorktree(input(test));
    test.git(changed.path, ["switch", "-c", "changed-branch"]);
    await expect(manager.removeWorktree(changed.path)).rejects.toMatchObject({
      code: "worktree_changed",
    });
    expect(existsSync(join(changed.path, "README.md"))).toBe(true);
  });

  it("uses owned copies when callers mutate returned records", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(input(test));
    const originalPath = owned.path;
    owned.path = join(test.root, "wrong-path");
    owned.branch = "wrong-branch";

    const result = await manager.removeWorktree(originalPath);
    expect(result.worktreePath).toBe(originalPath);
    expect(existsSync(originalPath)).toBe(false);
    expect(existsSync(owned.path)).toBe(false);
  });

  it("retains ownership after Git removal failure and permits a retry", async () => {
    const test = fixture();
    let failRemoval = true;
    const manager = new LocalGitWorktreeManager({
      runner: async (command) => {
        if (failRemoval && command.args.includes("remove")) {
          throw new GitError("git_failed", "Synthetic removal failure");
        }
        return runGit(command);
      },
    });
    const owned = await manager.createWorktree(input(test));

    await expect(manager.removeWorktree(owned.path)).rejects.toMatchObject({
      code: "git_failed",
    });
    expect(existsSync(owned.path)).toBe(true);
    failRemoval = false;
    await manager.removeWorktree(owned.path);
    expect(existsSync(owned.path)).toBe(false);
  });
});
