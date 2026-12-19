import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { GitError } from "../src/errors";
import { LocalGitWorktreeManager } from "../src/local-git-worktree-manager";
import type { CreateWorktreeInput } from "../src/contracts";
import {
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

afterEach(() => {
  for (const value of fixtures.splice(0)) {
    removeTestRepository(value);
  }
});

describe("LocalGitWorktreeManager creation", () => {
  it("resolves the base and isolates concurrent worktrees without a remote", async () => {
    const test = fixture();
    const manager = new LocalGitWorktreeManager();
    const input = {
      repositoryPath: test.repository,
      worktreesRoot: test.worktreesRoot,
      taskId: "synthetic task",
      baseRevision: "main",
      trust: "trusted" as const,
    };

    const [first, second] = await Promise.all([
      manager.createWorktree(input),
      manager.createWorktree(input),
    ]);
    expect(first.baseRevision).toBe(test.baseRevision);
    expect(second.baseRevision).toBe(test.baseRevision);
    expect(first.path).not.toBe(second.path);
    expect(first.branch).not.toBe(second.branch);
    expect(existsSync(join(first.path, "README.md"))).toBe(true);
    expect(existsSync(join(second.path, "README.md"))).toBe(true);

    writeFileSync(join(first.path, "first.txt"), "first only\n");
    expect(existsSync(join(second.path, "first.txt"))).toBe(false);

    const branches = test.git(test.repository, ["branch", "--list"]).toString("utf8");
    expect(branches).toContain(first.branch);
    expect(branches).toContain(second.branch);
    const worktrees = test.git(test.repository, [
      "worktree",
      "list",
      "--porcelain",
    ]).toString("utf8");
    expect(worktrees).toContain(`worktree ${first.path}`);
    expect(worktrees).toContain(`worktree ${second.path}`);
  });

  it("rejects missing trust before resolving the repository", async () => {
    const manager = new LocalGitWorktreeManager();
    const input = {
      repositoryPath: "/synthetic/missing/repository",
      worktreesRoot: "/synthetic/worktrees",
      taskId: "task",
      baseRevision: "main",
    } as CreateWorktreeInput;

    await expect(manager.createWorktree(input)).rejects.toMatchObject({
      code: "invalid_trust",
    });
    await expect(manager.createWorktree(input)).rejects.toBeInstanceOf(GitError);
  });
});
