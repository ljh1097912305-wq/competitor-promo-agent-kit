import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { capturePromotionPages } from "../src/capture.mjs";

test("capturePromotionPages records text, a screenshot, and promotion links", async (t) => {
  const website = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`
      <!doctype html>
      <html>
        <head><title>Example Bikes</title></head>
        <body>
          <main id="promotion">
            <h1>Summer Sale</h1>
            <p>Save $500 on selected e-bikes.</p>
            <a href="/sale">View sale offers</a>
          </main>
        </body>
      </html>
    `);
  });
  await new Promise((resolve) => website.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => website.close(resolve)));
  const port = website.address().port;
  const url = `http://127.0.0.1:${port}`;
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "promo-capture-"));

  const { manifest, manifestPath } = await capturePromotionPages(
    {
      runName: "Local fixture",
      brands: [
        {
          brand: "Example Bikes",
          officialUrl: url,
          pages: [{ url, label: "homepage", selector: "#promotion", waitForTimeoutMs: 0 }],
        },
      ],
    },
    { outputDir, allowPrivateNetwork: true },
  );

  const evidence = manifest.records[0].evidence[0];
  assert.match(evidence.visibleText, /Summer Sale/);
  assert.match(evidence.visibleText, /Save \$500/);
  assert.equal(evidence.promotionLinkCandidates.length, 1);
  assert.equal((await fs.stat(evidence.screenshotPath)).isFile(), true);
  assert.equal((await fs.stat(manifestPath)).isFile(), true);
});
