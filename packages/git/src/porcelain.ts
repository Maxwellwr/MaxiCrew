export interface WorktreeRegistration {
  path: string;
  head: string;
  branch?: string;
}

export function parseWorktreeList(input: Buffer): WorktreeRegistration[] {
  const result: WorktreeRegistration[] = [];
  let current: WorktreeRegistration | undefined;

  for (const token of input.toString("utf8").split("\0")) {
    if (token.startsWith("worktree ")) {
      current = { path: token.slice("worktree ".length), head: "" };
      result.push(current);
    } else if (current && token.startsWith("HEAD ")) {
      current.head = token.slice("HEAD ".length);
    } else if (current && token.startsWith("branch ")) {
      current.branch = token.slice("branch ".length).replace(/^refs\/heads\//, "");
    }
  }
  return result;
}
