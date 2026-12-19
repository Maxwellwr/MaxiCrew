import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";

export interface TestRepository {
  root: string;
  repository: string;
  worktreesRoot: string;
  home: string;
  emptyHooks: string;
  baseRevision: string;
  git: (cwd: string, args: readonly string[]) => Buffer;
}

export function createTestRepository(): TestRepository {
  const root = mkdtempSync(join(tmpdir(), "maxicrew-git-test-"));
  const repository = join(root, "repository");
  const worktreesRoot = join(root, "worktrees");
  const home = join(root, "home");
  const emptyHooks = join(root, "empty-hooks");
  mkdirSync(repository, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(emptyHooks, { recursive: true });

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  env.HOME = home;
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = devNull;
  env.GIT_TERMINAL_PROMPT = "0";

  const git = (cwd: string, args: readonly string[]): Buffer => {
    const result = spawnSync("git", [...args], {
      cwd,
      env,
      encoding: "buffer",
      shell: false,
    });
    if (result.error || result.status !== 0) {
      throw new Error(
        `Fixture Git failed: ${args.join(" ")}: ${result.stderr?.toString("utf8") ?? result.error?.message}`,
      );
    }
    return result.stdout;
  };

  git(root, ["init", "--initial-branch=main", repository]);
  git(repository, ["config", "user.name", "Synthetic Test"]);
  git(repository, ["config", "user.email", "synthetic@example.invalid"]);
  writeFileSync(join(repository, "README.md"), "synthetic base\n");
  git(repository, ["add", "README.md"]);
  git(repository, ["commit", "-m", "Synthetic base"]);
  const baseRevision = git(repository, ["rev-parse", "HEAD"]).toString("utf8").trim();
  if (git(repository, ["remote"]).length !== 0) {
    throw new Error("Fixture must not have a remote");
  }

  return {
    root,
    repository,
    worktreesRoot,
    home,
    emptyHooks,
    baseRevision,
    git,
  };
}

export function removeTestRepository(fixture: TestRepository): void {
  rmSync(fixture.root, { recursive: true, force: true });
}

export function createAdditionalRepository(
  fixture: TestRepository,
  name: string,
): { path: string; baseRevision: string } {
  const path = join(fixture.root, name);
  mkdirSync(path, { recursive: true });
  fixture.git(fixture.root, ["init", "--initial-branch=main", path]);
  fixture.git(path, ["config", "user.name", "Synthetic Test"]);
  fixture.git(path, ["config", "user.email", "synthetic@example.invalid"]);
  writeFileSync(join(path, "README.md"), `synthetic ${name}\n`);
  fixture.git(path, ["add", "README.md"]);
  fixture.git(path, ["commit", "-m", "Synthetic sibling"]);
  return {
    path,
    baseRevision: fixture.git(path, ["rev-parse", "HEAD"]).toString("utf8").trim(),
  };
}

export function writeExecutable(path: string, content: string): void {
  writeFileSync(path, content, { mode: 0o755 });
  chmodSync(path, 0o755);
}

export function commitTestFile(
  fixture: TestRepository,
  worktree: string,
  name: string,
  content: string | Buffer,
): string {
  writeFileSync(join(worktree, name), content);
  fixture.git(worktree, ["add", name]);
  fixture.git(worktree, ["commit", "-m", `Synthetic ${name}`]);
  return fixture.git(worktree, ["rev-parse", "HEAD"]).toString("utf8").trim();
}
