import {
  existsSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { CreateWorktreeInput } from "../src/contracts";
import { LocalGitWorktreeManager } from "../src/local-git-worktree-manager";
import {
  commitTestFile,
  createAdditionalRepository,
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
    taskId: "regression-task",
    baseRevision: test.baseRevision,
    trust: "trusted",
  };
}

afterEach(() => {
  for (const value of fixtures.splice(0)) {
    removeTestRepository(value);
  }
});

describe("Git safety review regressions", () => {
  it("detects untracked files when status.showUntrackedFiles=no", async () => {
    const test = fixture();
    test.git(test.repository, ["config", "status.showUntrackedFiles", "no"]);
    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(input(test));
    writeFileSync(join(owned.path, "untracked.txt"), "preserve me\n");

    expect((await manager.collectDiff(owned.path)).clean).toBe(false);
    await expect(manager.removeWorktree(owned.path)).rejects.toMatchObject({
      code: "worktree_dirty",
    });
    expect(existsSync(join(owned.path, "untracked.txt"))).toBe(true);
  });

  it.each(["assume-unchanged", "skip-worktree"])(
    "refuses cleanup when %s hides a tracked modification",
    async (flag) => {
      const test = fixture();
      const manager = new LocalGitWorktreeManager();
      const owned = await manager.createWorktree(input(test));
      test.git(owned.path, ["update-index", `--${flag}`, "README.md"]);
      writeFileSync(join(owned.path, "README.md"), "hidden modification\n");

      expect((await manager.collectDiff(owned.path)).clean).toBe(false);
      await expect(manager.removeWorktree(owned.path)).rejects.toMatchObject({
        code: "worktree_dirty",
      });
      expect(existsSync(join(owned.path, "README.md"))).toBe(true);
    },
  );

  it("rejects an ordinary removal/recreation replacement at the same path and branch", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(input(test));
    test.git(test.repository, ["worktree", "remove", owned.path]);
    test.git(test.repository, [
      "worktree",
      "add",
      owned.path,
      owned.branch,
    ]);

    await expect(manager.removeWorktree(owned.path)).rejects.toMatchObject({
      code: "worktree_changed",
    });
    expect(existsSync(join(owned.path, "README.md"))).toBe(true);
  });

  it("suppresses post-index-change hooks during diff inspection", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(input(test));
    commitTestFile(test, owned.path, "file.txt", "content\n");
    const marker = join(test.root, "index-hook-executed");
    const hooks = join(test.root, "hooks");
    mkdirSync(hooks);
    writeExecutable(
      join(hooks, "post-index-change"),
      `#!/bin/sh\nprintf executed >> "${marker}"\n`,
    );
    test.git(test.repository, ["config", "core.hooksPath", hooks]);

    await manager.collectDiff(owned.path);
    expect(existsSync(marker)).toBe(false);
  });

  it("suppresses fsmonitor during worktree removal", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(input(test));
    const marker = join(test.root, "fsmonitor-executed");
    const monitor = join(test.root, "fsmonitor");
    writeExecutable(monitor, `#!/bin/sh\nprintf executed >> "${marker}"\n`);
    test.git(test.repository, ["config", "core.fsmonitor", monitor]);

    await manager.removeWorktree(owned.path);
    expect(existsSync(marker)).toBe(false);
  });

  it("normalizes dot segments before resolving a symlinked worktree root", async () => {
    const test = fixture();
    symlinkSync(test.repository, join(test.root, "alias"));
    const worktreesRoot = join(test.root, "missing", "..", "alias", "nested");
    const manager = new LocalGitWorktreeManager();
    const branchesBefore = test.git(test.repository, ["branch", "--list"]).toString("utf8");

    await expect(manager.createWorktree({
      ...input(test),
      worktreesRoot,
    })).rejects.toMatchObject({ code: "invalid_input" });
    expect(existsSync(join(test.repository, "nested"))).toBe(false);
    expect(test.git(test.repository, ["branch", "--list"]).toString("utf8")).toBe(
      branchesBefore,
    );
  });

  it("fails closed when another repository discovery has malformed configuration", async () => {
    const test = fixture();
    const other = createAdditionalRepository(test, "other");
    writeFileSync(join(other.path, ".git", "config"), "[malformed\n");
    const worktreesRoot = join(other.path, "nested");
    const manager = new LocalGitWorktreeManager();

    await expect(manager.createWorktree({
      ...input(test),
      worktreesRoot,
    })).rejects.toMatchObject({ code: "invalid_input" });
    expect(existsSync(worktreesRoot)).toBe(false);
  });

  it("rejects an empty repository path before spawning Git", async () => {
    let calls = 0;
    const manager = new LocalGitWorktreeManager({
      runner: async () => {
        calls += 1;
        throw new Error("must not run");
      },
    });
    const test = fixture();

    await expect(manager.createWorktree({
      ...input(test),
      repositoryPath: "",
    })).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls).toBe(0);
  });

  it("preserves trailing whitespace in a repository path", async () => {
    const test = fixture();
    const spaced = createAdditionalRepository(test, "repository ");
    const manager = new LocalGitWorktreeManager();

    const owned = await manager.createWorktree({
      ...input(test),
      repositoryPath: spaced.path,
      baseRevision: spaced.baseRevision,
    });
    expect(owned.repositoryRoot).toBe(spaced.path);
    expect(owned.baseRevision).toBe(spaced.baseRevision);
  });

  it("rejects a dangling destination symlink before creating a branch", async () => {
    const test = fixture();
    mkdirSync(test.worktreesRoot, { recursive: true });
    const destination = join(test.worktreesRoot, "regression-task-fixed");
    symlinkSync(join(test.worktreesRoot, "missing-target"), destination);
    const manager = new LocalGitWorktreeManager({ idGenerator: () => "fixed" });

    await expect(manager.createWorktree(input(test))).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(() => test.git(test.repository, [
      "rev-parse",
      "--verify",
      "maxicrew/regression-task-fixed",
    ])).toThrow();
  });

  it("rejects an invalid generated branch before creating the root", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();

    await expect(manager.createWorktree({
      ...input(test),
      taskId: "..",
    })).rejects.toMatchObject({ code: "invalid_input" });
    expect(existsSync(test.worktreesRoot)).toBe(false);
  });

  it("rejects a blob base before filesystem mutation", async () => {
    const test = fixture();
    writeFileSync(join(test.repository, "foo^{commit}"), "blob content\n");
    test.git(test.repository, ["add", "--", "foo^{commit}"]);
    test.git(test.repository, ["commit", "-m", "Synthetic blob"]);
    const manager = new LocalGitWorktreeManager();

    await expect(manager.createWorktree({
      ...input(test),
      baseRevision: "HEAD:foo",
    })).rejects.toMatchObject({ code: "invalid_base" });
    expect(existsSync(test.worktreesRoot)).toBe(false);
  });

  it("does not let user-level ignore files conceal untracked work", async () => {
    const test = fixture();
    const userConfig = join(test.root, "user-config");
    mkdirSync(join(userConfig, "git"), { recursive: true });
    writeFileSync(join(userConfig, "git", "ignore"), "hidden.txt\n");
    const previousHome = process.env.HOME;
    const previousXdg = process.env.XDG_CONFIG_HOME;
    process.env.HOME = test.root;
    process.env.XDG_CONFIG_HOME = userConfig;

    try {
      const manager = new LocalGitWorktreeManager();
      const owned = await manager.createWorktree(input(test));
      writeFileSync(join(owned.path, "hidden.txt"), "preserve me\n");
      expect((await manager.collectDiff(owned.path)).clean).toBe(false);
      await expect(manager.removeWorktree(owned.path)).rejects.toMatchObject({
        code: "worktree_dirty",
      });
      expect(existsSync(join(owned.path, "hidden.txt"))).toBe(true);
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = previousXdg;
    }
  });
});
