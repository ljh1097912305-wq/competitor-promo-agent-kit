import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import { buildPromotionReport } from "../src/report.mjs";

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";

test("buildPromotionReport embeds screenshots in the brand row", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "promo-report-"));
  const screenshot = path.join(directory, "evidence.png");
  const outputPath = path.join(directory, "comparison.xlsx");
  await fs.writeFile(screenshot, Buffer.from(ONE_PIXEL_PNG, "base64"));

  const result = await buildPromotionReport(
    {
      title: "Test promotion audit",
      records: [
        {
          brand: "Example Bikes",
          officialUrl: "https://example.com",
          promotionName: "Summer Sale",
          mechanisms: ["Save on selected bikes"],
          discounts: ["$500 off"],
          gifts: [],
          priceExamples: ["Model A: $1,999 → $1,499"],
          promotionPeriod: "Ends July 5",
          promoCode: "",
          shipping: "Free shipping",
          evidenceScreenshots: [screenshot],
          evidencePages: ["https://example.com/sale"],
          capturedAt: "2026-06-30T08:00:00.000Z",
          notes: "Verified from visible page copy.",
        },
      ],
    },
    { outputPath, baseDir: directory },
  );

  assert.equal(result.recordCount, 1);
  assert.equal(result.screenshotCount, 1);
  const stat = await fs.stat(outputPath);
  assert.ok(stat.size > 5_000);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(outputPath);
  const worksheet = workbook.getWorksheet("Promotion comparison");
  assert.equal(worksheet.getCell("A3").value, "Example Bikes");
  assert.equal(worksheet.getCell("C3").value, "Summer Sale");
  assert.equal(worksheet.getImages().length, 1);
});
