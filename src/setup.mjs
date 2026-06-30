import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ensureDirectory } from "./files.mjs";
import { installSkill } from "./install.mjs";

export const MCP_SERVER_NAME = "competitor-promotions";

const CLI_PATH = fileURLToPath(new URL("../bin/promo-audit.mjs", import.meta.url));

const TARGETS = Object.freeze({
  codex: {
    skillTarget: "codex",
    envKey: "PROMO_AUDIT_CODEX_BIN",
    commands: ["codex"],
    macCandidates: ["/Applications/Codex.app/Contents/Resources/codex"],
  },
  "claude-code": {
    skillTarget: "claude-code-user",
    envKey: "PROMO_AUDIT_CLAUDE_BIN",
    commands: ["claude"],
    macCandidates: [],
  },
  openclaw: {
    skillTarget: "openclaw",
    envKey: "PROMO_AUDIT_OPENCLAW_BIN",
    commands: ["openclaw"],
    macCandidates: [],
  },
});

function normalizeTarget(target) {
  if (target === "claude-code-user") return "claude-code";
  if (Object.hasOwn(TARGETS, target)) return target;
  throw new Error('Unknown setup target. Use "codex", "claude-code", or "openclaw".');
}

async function isExecutable(filename) {
  try {
    await fs.access(filename, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function commandNames(command, platform, env) {
  if (platform !== "win32") return [command];
  const extensions = (env.PATHEXT || ".EXE;.CMD;.BAT")
    .split(";")
    .filter(Boolean);
  return [command, ...extensions.map((extension) => `${command}${extension.toLowerCase()}`)];
}

export async function resolveClientBinary(target, {
  env = process.env,
  platform = process.platform,
} = {}) {
  const normalized = normalizeTarget(target);
  const config = TARGETS[normalized];
  const override = env[config.envKey];
  if (override) {
    const absolute = path.resolve(override);
    if (await isExecutable(absolute)) return absolute;
    throw new Error(`${config.envKey} points to a non-executable file: ${absolute}`);
  }

  const pathEntries = (env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const directory of pathEntries) {
    for (const command of config.commands) {
      for (const name of commandNames(command, platform, env)) {
        const candidate = path.join(directory, name);
        if (await isExecutable(candidate)) return candidate;
      }
    }
  }

  if (platform === "darwin") {
    for (const candidate of config.macCandidates) {
      if (await isExecutable(candidate)) return candidate;
    }
  }

  throw new Error(
    `Could not find the ${normalized} client. Install it first or set ${config.envKey}.`,
  );
}

export function runCommand(command, args, {
  allowFailure = false,
  quiet = false,
  env = process.env,
} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: quiet ? "ignore" : "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0 || allowFailure) {
        resolve({ code, signal });
        return;
      }
      reject(
        new Error(
          `${path.basename(command)} ${args.join(" ")} failed with ${
            signal ? `signal ${signal}` : `exit code ${code}`
          }`,
        ),
      );
    });
  });
}

function mcpCommand(nodePath, cliPath, dataDir) {
  return [nodePath, cliPath, "mcp", "--data-dir", dataDir];
}

export async function setupLocalAgent({
  target,
  dataDir = path.join(os.homedir(), ".local", "share", "competitor-promo-agent-kit", "data"),
  nodePath = process.execPath,
  cliPath = CLI_PATH,
  skillDestinationRoot,
  runner = runCommand,
  resolveClient = resolveClientBinary,
}) {
  const normalized = normalizeTarget(target);
  const config = TARGETS[normalized];
  const absoluteDataDir = path.resolve(dataDir);
  const absoluteNodePath = path.resolve(nodePath);
  const absoluteCliPath = path.resolve(cliPath);
  const client = await resolveClient(normalized);

  await ensureDirectory(absoluteDataDir);
  const skill = await installSkill({
    target: config.skillTarget,
    destinationRoot: skillDestinationRoot,
    force: true,
  });
  const serverCommand = mcpCommand(absoluteNodePath, absoluteCliPath, absoluteDataDir);

  if (normalized === "codex") {
    await runner(client, ["mcp", "remove", MCP_SERVER_NAME], {
      allowFailure: true,
      quiet: true,
    });
    await runner(client, ["mcp", "add", MCP_SERVER_NAME, "--", ...serverCommand]);
  } else if (normalized === "claude-code") {
    await runner(client, ["mcp", "remove", "--scope", "user", MCP_SERVER_NAME], {
      allowFailure: true,
      quiet: true,
    });
    await runner(client, [
      "mcp",
      "add",
      "--transport",
      "stdio",
      "--scope",
      "user",
      MCP_SERVER_NAME,
      "--",
      ...serverCommand,
    ]);
  } else {
    const value = JSON.stringify({
      command: absoluteNodePath,
      args: [absoluteCliPath, "mcp", "--data-dir", absoluteDataDir],
    });
    await runner(client, ["mcp", "set", MCP_SERVER_NAME, value]);
    await runner(client, ["mcp", "doctor", MCP_SERVER_NAME, "--probe"]);
  }

  return {
    target: normalized,
    client,
    skill: skill.destination,
    mcpServer: MCP_SERVER_NAME,
    dataDir: absoluteDataDir,
    command: serverCommand,
  };
}
