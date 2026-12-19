import { spawn } from "node:child_process";
import { devNull } from "node:os";
import { GitError } from "./errors";

export interface CommandInput {
  cwd: string;
  args: readonly string[];
}

export interface CommandResult {
  stdout: Buffer;
  stderr: Buffer;
}

export type CommandRunner = (input: CommandInput) => Promise<CommandResult>;

export const runGit: CommandRunner = async ({ cwd, args }) => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = devNull;
  env.GIT_TERMINAL_PROMPT = "0";
  env.HOME = devNull;
  env.XDG_CONFIG_HOME = devNull;

  const safeArgs = [
    "-c",
    `core.hooksPath=${devNull}`,
    "-c",
    "core.fsmonitor=false",
    "-c",
    "status.showUntrackedFiles=all",
    "-c",
    `core.attributesFile=${devNull}`,
    "-c",
    `core.excludesFile=${devNull}`,
    ...args,
  ];

  return new Promise((resolve, reject) => {
    const child = spawn("git", safeArgs, {
      cwd,
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => {
      reject(new GitError("git_failed", "Unable to start Git", { cause: error }));
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) });
      } else {
        reject(new GitError("git_failed", `Git exited with status ${code ?? "unknown"}`));
      }
    });
  });
};
