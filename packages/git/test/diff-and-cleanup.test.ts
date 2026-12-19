import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { LocalGitWorktreeManager } from "../src/local-git-worktree-manager";
import { runGit } from "../src/process";
import {
  commitTestFile,
  createTestRepository,
  removeTestRepository,
  type TestRepository,
} from "./support/repository";

const fixtures: TestRepository[] = [];

function fixture() {
  const value = createTestRepository();
  fixtures.push(value);
  return value;
}

function createInput(test: TestRepository) {
  return {
    repositoryPath: test.repository,
    worktreesRoot: test.worktreesRoot,
    taskId: "diff-task",
    baseRevision: test.baseRevision,
    trust: "trusted" as const,
  };
}

afterEach(() => {
  for (const value of fixtures.splice(0)) {
    removeTestRepository(value);
  }
});

describe("diff collection and cleanup", () => {
  it("keeps concurrent patches independent and preserves binary bytes", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const first = await manager.createWorktree(createInput(test));
    const second = await manager.createWorktree(createInput(test));
    const firstHead = commitTestFile(
      test,
      first.path,
      "binary.dat",
      Buffer.from([0x00, 0xff, 0x01, 0xfe]),
    );
    const secondHead = commitTestFile(
      test,
      second.path,
      "second.txt",
      "second only\n",
    );

    const firstDiff = await manager.collectDiff(first.path);
    const secondDiff = await manager.collectDiff(second.path);
    expect(firstDiff).toMatchObject({
      worktreePath: first.path,
      baseRevision: test.baseRevision,
      headRevision: firstHead,
      clean: true,
    });
    expect(secondDiff).toMatchObject({
      baseRevision: test.baseRevision,
      headRevision: secondHead,
      clean: true,
    });
    expect(firstDiff.patch.equals(secondDiff.patch)).toBe(false);

    const direct = test.git(first.path, [
      "diff",
      "--binary",
      "--full-index",
      test.baseRevision,
      firstHead,
    ]);
    expect(firstDiff.patch.equals(direct)).toBe(true);
    expect(firstDiff.patch.toString("utf8")).toContain("GIT binary patch");
    expect(secondDiff.patch.toString("utf8")).toContain("second.txt");
    expect(secondDiff.patch.toString("utf8")).not.toContain("binary.dat");
  });

  it("marks tracked and untracked changes as unclean without adding them to the patch", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const tracked = await manager.createWorktree(createInput(test));
    const untracked = await manager.createWorktree(createInput(test));
    writeFileSync(join(tracked.path, "README.md"), "uncommitted tracked\n");
    writeFileSync(join(untracked.path, "untracked.txt"), "uncommitted untracked\n");

    const trackedDiff = await manager.collectDiff(tracked.path);
    const untrackedDiff = await manager.collectDiff(untracked.path);
    expect(trackedDiff.clean).toBe(false);
    expect(untrackedDiff.clean).toBe(false);
    expect(trackedDiff.headRevision).toBe(test.baseRevision);
    expect(untrackedDiff.headRevision).toBe(test.baseRevision);
    expect(trackedDiff.patch.length).toBe(0);
    expect(untrackedDiff.patch.length).toBe(0);
  });

  it("removes an owned clean worktree but preserves its branch and commit", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const owned = await manager.createWorktree(createInput(test));
    const head = commitTestFile(test, owned.path, "committed.txt", "preserved\n");

    const result = await manager.removeWorktree(owned.path);
    expect(result).toEqual({
      worktreePath: owned.path,
      branch: owned.branch,
      headRevision: head,
    });
    expect(existsSync(owned.path)).toBe(false);
    const worktrees = test.git(test.repository, [
      "worktree",
      "list",
      "--porcelain",
    ]).toString("utf8");
    expect(worktrees).not.toContain(`worktree ${owned.path}`);
    expect(
      test.git(test.repository, ["rev-parse", owned.branch]).toString("utf8").trim(),
    ).toBe(head);
  });

  it("rejects a diff when the head changes during collection", async () => {
    const test = fixture();
    let worktreePath = "";
    const manager = new LocalGitWorktreeManager({
      runner: async (input) => {
        const result = await runGit(input);
        if (input.args.includes("diff")) {
          commitTestFile(test, worktreePath, "racing.txt", "new head\n");
        }
        return result;
      },
    });
    const owned = await manager.createWorktree(createInput(test));
    worktreePath = owned.path;
    commitTestFile(test, owned.path, "initial.txt", "initial\n");

    await expect(manager.collectDiff(owned.path)).rejects.toMatchObject({
      code: "worktree_changed",
    });
    expect(existsSync(owned.path)).toBe(true);
  });
});
