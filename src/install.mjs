import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_NAME = "capture-competitor-promotions";
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL_SOURCE = path.join(PACKAGE_ROOT, "skills", SKILL_NAME);

function defaultSkillRoot(target, cwd) {
  if (target === "codex") return path.join(os.homedir(), ".codex", "skills");
  if (target === "openclaw") return path.join(os.homedir(), ".openclaw", "skills");
  if (target === "claude-code-user") return path.join(os.homedir(), ".claude", "skills");
  if (target === "claude-code-project") return path.join(cwd, ".claude", "skills");
  throw new Error(
    `Unknown target "${target}". Use codex, openclaw, claude-code-user, claude-code-project, or pass --path.`,
  );
}

export async function installSkill({
  target,
  destinationRoot,
  cwd = process.cwd(),
  force = false,
}) {
  const root = path.resolve(destinationRoot || defaultSkillRoot(target, cwd));
  const destination = path.join(root, SKILL_NAME);
  try {
    await fs.access(destination);
    if (!force) {
      throw new Error(
        `Skill already exists at ${destination}. Re-run with --force to replace it.`,
      );
    }
    await fs.rm(destination, { recursive: true, force: true });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await fs.mkdir(root, { recursive: true });
  await fs.cp(SKILL_SOURCE, destination, { recursive: true });
  return {
    target,
    source: SKILL_SOURCE,
    destination,
  };
}

export function skillName() {
  return SKILL_NAME;
}
