#!/usr/bin/env node

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { capturePromotionPages } from "./capture.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "./constants.mjs";
import { ensureDirectory, resolveWithin, timestampSlug } from "./files.mjs";
import { startHttpServer } from "./http.mjs";
import { installSkill } from "./install.mjs";
import { createMcpServer } from "./mcp.mjs";
import { buildPromotionReport } from "./report.mjs";
import { parseCaptureRequest, parseReportRequest } from "./schemas.mjs";
import { envFlag } from "./security.mjs";
import { setupLocalAgent } from "./setup.mjs";

const HELP = `
${PACKAGE_NAME} ${PACKAGE_VERSION}

Usage:
  promo-audit capture --input capture.json [--output ./data/run]
  promo-audit report  --input report.json  [--output ./data/report.xlsx]
  promo-audit mcp     [--data-dir ./data]
  promo-audit serve   [--host 127.0.0.1] [--port 3000] [--data-dir ./data]
  promo-audit setup   --target codex|claude-code|openclaw [--data-dir ./data]
  promo-audit install-skill --target openclaw|codex|claude-code-user|claude-code-project

Commands:
  capture  Capture official-site evidence and write capture-manifest.json.
  report   Build an Excel comparison table with screenshots embedded in brand rows.
  mcp      Start a local MCP server over stdio.
  serve    Start a stateless Streamable HTTP MCP server and artifact endpoint.
  setup    Install the Skill and configure a local MCP server for one agent.
  install-skill  Install the bundled Agent Skill into a supported local agent.
`.trim();

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = rest[index + 1];
    if (!next || next.startsWith("--")) {
      options[key] = true;
    } else {
      options[key] = next;
      index += 1;
    }
  }
  return { command, options };
}

async function readJson(filename) {
  const absolute = path.resolve(filename);
  return {
    value: JSON.parse(await fs.readFile(absolute, "utf8")),
    absolute,
  };
}

function requireOption(options, key) {
  const value = options[key];
  if (typeof value !== "string" || !value) {
    throw new Error(`--${key} is required`);
  }
  return value;
}

async function runCapture(options) {
  const input = await readJson(requireOption(options, "input"));
  const request = parseCaptureRequest(input.value);
  const outputDir = path.resolve(
    typeof options.output === "string"
      ? options.output
      : path.join("data", `promotion-capture-${timestampSlug()}`),
  );
  const result = await capturePromotionPages(request, {
    outputDir,
    onProgress: (message) => process.stderr.write(`${message}\n`),
  });
  process.stdout.write(
    `${JSON.stringify({ manifestPath: result.manifestPath, outputDir }, null, 2)}\n`,
  );
}

async function runReport(options) {
  const input = await readJson(requireOption(options, "input"));
  const request = parseReportRequest(input.value);
  const outputPath = path.resolve(
    typeof options.output === "string"
      ? options.output
      : path.join("data", request.filename),
  );
  const result = await buildPromotionReport(request, {
    outputPath,
    baseDir: path.dirname(input.absolute),
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

async function runMcp(options) {
  const dataDir = path.resolve(
    typeof options["data-dir"] === "string"
      ? options["data-dir"]
      : process.env.DATA_DIR || "data",
  );
  await ensureDirectory(dataDir);
  const server = createMcpServer({
    dataDir,
    publicBaseUrl: process.env.PUBLIC_BASE_URL || "",
    allowPrivateNetwork: envFlag("ALLOW_PRIVATE_NETWORK"),
  });
  await server.connect(new StdioServerTransport());
}

async function runServe(options) {
  const host =
    typeof options.host === "string" ? options.host : process.env.HOST || "127.0.0.1";
  const port = Number(
    typeof options.port === "string" ? options.port : process.env.PORT || 3000,
  );
  const dataDir = path.resolve(
    typeof options["data-dir"] === "string"
      ? options["data-dir"]
      : process.env.DATA_DIR || "data",
  );
  const running = await startHttpServer({ host, port, dataDir });
  process.stderr.write(
    `MCP: ${running.publicBaseUrl}/mcp\nArtifacts: ${running.publicBaseUrl}/files/\nData: ${running.dataDir}\n`,
  );
}

async function runInstallSkill(options) {
  const target =
    typeof options.target === "string"
      ? options.target
      : typeof options.path === "string"
        ? "custom"
        : "";
  if (!target) {
    throw new Error("--target is required unless --path is supplied");
  }
  const result = await installSkill({
    target,
    destinationRoot: typeof options.path === "string" ? options.path : undefined,
    force: options.force === true,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

async function runSetup(options) {
  const target = requireOption(options, "target");
  const result = await setupLocalAgent({
    target,
    dataDir:
      typeof options["data-dir"] === "string"
        ? options["data-dir"]
        : path.join(os.homedir(), ".local", "share", PACKAGE_NAME, "data"),
    skillDestinationRoot:
      typeof options["skill-root"] === "string" ? options["skill-root"] : undefined,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

export async function main(argv = process.argv.slice(2)) {
  const { command, options } = parseArgs(argv);
  if (!command || command === "help" || command === "--help" || options.help) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  if (command === "--version" || command === "version") {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return;
  }
  if (command === "capture") return runCapture(options);
  if (command === "report") return runReport(options);
  if (command === "mcp") return runMcp(options);
  if (command === "serve") return runServe(options);
  if (command === "setup") return runSetup(options);
  if (command === "install-skill") return runInstallSkill(options);
  throw new Error(`Unknown command: ${command}\n\n${HELP}`);
}

const isEntryPoint =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntryPoint) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}

export { resolveWithin };
