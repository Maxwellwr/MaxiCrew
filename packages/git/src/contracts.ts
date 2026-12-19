export interface CreateWorktreeInput {
  repositoryPath: string;
  worktreesRoot: string;
  taskId: string;
  baseRevision: string;
  trust: "trusted";
}

export interface OwnedWorktree {
  path: string;
  repositoryRoot: string;
  branch: string;
  baseRevision: string;
}

export interface DiffResult {
  worktreePath: string;
  baseRevision: string;
  headRevision: string;
  patch: Buffer;
  clean: boolean;
}

export interface CleanupResult {
  worktreePath: string;
  branch: string;
  headRevision: string;
}
