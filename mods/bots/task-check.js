import { exec, home, setShared, shared } from "herdr";
import { query } from "./database.js";
import { cleaned } from "./requests.js";

const longestRun = 600000;
const longestOutput = 3000;
const inUserShell = 'exec "${SHELL:-/bin/sh}" -lic "$1" < /dev/null 2>&1';
const colorCodes = /\u001b\[[0-9;?]*[A-Za-z]/g;

export const isChecking = (task) => (shared("bots.checks") ?? []).includes(task);

const markChecking = (task, active) => setShared("bots.checks", [...(shared("bots.checks") ?? []).filter((other) => other !== task), ...(active ? [task] : [])]);

export async function readCheck(task) {
  const [check] = await query`select command, folder from task_checks where task = ${String(task)}`;
  return check ?? null;
}

export async function checkedFolder(typed) {
  const folder = typed.trim().replace(/^~(?=\/|$)/, home()).replace(/(.)\/+$/, "$1");
  if (!folder) throw new Error("Say in which folder the check runs");
  if (!folder.startsWith("/")) throw new Error("The folder of the check must be a full path");
  const { code } = await exec("test", ["-d", folder]);
  if (code !== 0) throw new Error("The folder of the check was not found");
  return folder;
}

export const checkInstruction = ({ command, folder }) => `(When you say this is done, the app runs a check that the user chose, and the task is done only if it passes. Command: ${command}
Folder: ${folder}
Run it yourself before you say done. If it fails, fix the cause: do not weaken the check or its tests to make it pass. If you worked in another git worktree of that repository, keep the worktree, and add one line right before the RESULT line, alone and without formatting: FOLDER: followed by its absolute path.)`;

const git = async (folder, ...options) => {
  const { code, stdout } = await exec("git", ["-C", folder, ...options]);
  return code === 0 ? stdout.trimEnd() : null;
};

async function folderToCheck(chosen, stated) {
  if (!stated || stated === chosen) return chosen;
  const [listing, prefix, top] = await Promise.all([git(chosen, "worktree", "list", "--porcelain"), git(chosen, "rev-parse", "--show-prefix"), git(stated, "rev-parse", "--show-toplevel")]);
  const worktrees = (listing ?? "").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length));
  return worktrees.includes(top) ? `${top}/${prefix ?? ""}`.replace(/\/$/, "") : null;
}

const endOf = (output) => cleaned(output.replace(colorCodes, "")).trim().slice(-longestOutput).toWellFormed();

const asCode = (text) => text && `\`\`\`\n${text}\n\`\`\``;

async function runCheck({ command, folder: chosen }, stated) {
  const folder = await folderToCheck(chosen, stated);
  if (!folder) return { problem: "The check did not run: the bot worked in a folder that is not a worktree of the chosen one", report: `Folder of the bot: ${stated}` };
  const { code, stdout } = await exec("sh", ["-c", inUserShell, "check", command], { cwd: folder, timeout: longestRun });
  const report = `Check: \`${command}\`\n\nFolder: \`${folder}\``;
  if (code === 0) return { problem: null, report: `${report}\n\nPassed` };
  return { failed: true, problem: "The check did not pass", report: `${report}\n\nEnded with code ${code}\n\n${asCode(endOf(stdout))}`.trimEnd() };
}

export async function checkResult(task, stated) {
  const check = await readCheck(task);
  if (!check) return null;
  markChecking(task, true);
  try {
    return await runCheck(check, stated);
  } catch (error) {
    return { problem: "The check did not run", report: `Check: \`${check.command}\`\n\n${asCode(endOf(error.message))}` };
  } finally {
    markChecking(task, false);
  }
}
