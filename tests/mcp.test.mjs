import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startHttpServer } from "../src/http.mjs";

const EXPECTED_TOOLS = [
  "build_promotion_report",
  "capture_promotion_pages",
  "read_promotion_artifact",
];
const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";

test("stdio MCP exposes the portable promotion tools", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "promo-mcp-stdio-"));
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve("src/cli.mjs"), "mcp", "--data-dir", dataDir],
  });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map(({ name }) => name).sort(),
      EXPECTED_TOOLS,
    );

    const screenshotPath = path.join(dataDir, "fixture.png");
    await fs.writeFile(screenshotPath, Buffer.from(ONE_PIXEL_PNG, "base64"));
    const built = await client.callTool({
      name: "build_promotion_report",
      arguments: {
        title: "MCP report test",
        outputSubdir: "report-test",
        filename: "comparison.xlsx",
        records: [
          {
            brand: "Example Bikes",
            officialUrl: "https://example.com/",
            promotionName: "Example Sale",
            mechanisms: ["Verified example"],
            evidenceScreenshots: ["fixture.png"],
            evidencePages: ["https://example.com/"],
          },
        ],
      },
    });
    assert.equal(built.isError, undefined);
    assert.equal(
      (await fs.stat(path.join(dataDir, "report-test", "comparison.xlsx"))).isFile(),
      true,
    );

    const embedded = await client.callTool({
      name: "read_promotion_artifact",
      arguments: { path: "report-test/comparison.xlsx" },
    });
    assert.equal(embedded.isError, undefined);
    assert.equal(embedded.content[0].type, "resource");
    assert.match(embedded.content[0].resource.mimeType, /spreadsheetml/);

    await fs.mkdir(path.join(dataDir, ".oauth"), { recursive: true });
    await fs.writeFile(path.join(dataDir, ".oauth", "state.json"), "{}");
    const blocked = await client.callTool({
      name: "read_promotion_artifact",
      arguments: { path: ".oauth/state.json" },
    });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /Hidden data paths/);
  } finally {
    await client.close();
  }
});

test("Streamable HTTP MCP exposes the same tools", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "promo-mcp-http-"));
  const running = await startHttpServer({
    host: "127.0.0.1",
    port: 0,
    dataDir,
  });
  t.after(() => new Promise((resolve) => running.server.close(resolve)));
  const client = new Client({ name: "test-client", version: "1.0.0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${running.port}/mcp`),
      ),
    );
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map(({ name }) => name).sort(),
      EXPECTED_TOOLS,
    );
  } finally {
    await client.close();
  }
});
