import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MCP_SERVER_NAME, setupLocalAgent } from "../src/setup.mjs";

async function runSetup(target) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `promo-setup-${target}-`));
  const calls = [];
  const result = await setupLocalAgent({
    target,
    dataDir: path.join(root, "data"),
    nodePath: "/runtime/node",
    cliPath: "/toolkit/src/cli.mjs",
    skillDestinationRoot: path.join(root, "skills"),
    resolveClient: async () => `/clients/${target}`,
    runner: async (command, args, options = {}) => {
      calls.push({ command, args, options });
      return { code: 0, signal: null };
    },
  });
  return { calls, result, root };
}

test("setupLocalAgent installs and configures Codex in one operation", async () => {
  const { calls, result } = await runSetup("codex");
  assert.equal(result.target, "codex");
  assert.equal(result.mcpServer, MCP_SERVER_NAME);
  assert.deepEqual(calls[0].args, ["mcp", "remove", MCP_SERVER_NAME]);
  assert.deepEqual(calls[1].args, [
    "mcp",
    "add",
    MCP_SERVER_NAME,
    "--",
    "/runtime/node",
    "/toolkit/src/cli.mjs",
    "mcp",
    "--data-dir",
    result.dataDir,
  ]);
});

test("setupLocalAgent installs and configures Claude Code in one operation", async () => {
  const { calls, result } = await runSetup("claude-code");
  assert.equal(result.target, "claude-code");
  assert.deepEqual(calls[0].args, [
    "mcp",
    "remove",
    "--scope",
    "user",
    MCP_SERVER_NAME,
  ]);
  assert.deepEqual(calls[1].args, [
    "mcp",
    "add",
    "--transport",
    "stdio",
    "--scope",
    "user",
    MCP_SERVER_NAME,
    "--",
    "/runtime/node",
    "/toolkit/src/cli.mjs",
    "mcp",
    "--data-dir",
    result.dataDir,
  ]);
});

test("setupLocalAgent installs and configures OpenClaw in one operation", async () => {
  const { calls, result } = await runSetup("openclaw");
  assert.equal(result.target, "openclaw");
  assert.deepEqual(calls[0].args.slice(0, 3), ["mcp", "set", MCP_SERVER_NAME]);
  assert.deepEqual(JSON.parse(calls[0].args[3]), {
    command: "/runtime/node",
    args: [
      "/toolkit/src/cli.mjs",
      "mcp",
      "--data-dir",
      result.dataDir,
    ],
  });
  assert.deepEqual(calls[1].args, [
    "mcp",
    "doctor",
    MCP_SERVER_NAME,
    "--probe",
  ]);
});
