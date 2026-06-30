import fs from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { imageSize } from "image-size";
import { ensureDirectory } from "./files.mjs";
import { parseReportRequest } from "./schemas.mjs";
import { assertSafeUrl, envFlag } from "./security.mjs";

const HEADER_FILL = "16324F";
const ACCENT_FILL = "1F6E8C";
const LIGHT_FILL = "EAF2F8";
const BORDER_COLOR = "AAB7C4";
const SCREENSHOT_START_COLUMN = 11;
const SCREENSHOT_COLUMN_COUNT = 3;
const SCREENSHOT_AREA_WIDTH = 510;
const SCREENSHOT_AREA_HEIGHT = 210;

function joinLines(value) {
  return Array.isArray(value) ? value.filter(Boolean).join("\n") : value || "";
}

function cellText(value) {
  const text = joinLines(value);
  return text === "" ? null : text;
}

function imageExtension(source, contentType = "") {
  const extension = path.extname(new URL(source, "file:///").pathname).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg" || contentType.includes("jpeg")) return "jpeg";
  if (extension === ".gif" || contentType.includes("gif")) return "gif";
  return "png";
}

async function loadScreenshot(source, baseDir, allowPrivateNetwork) {
  if (/^https?:\/\//i.test(source)) {
    await assertSafeUrl(source, { allowPrivateNetwork });
    const response = await fetch(source, { redirect: "follow" });
    if (!response.ok) throw new Error(`Unable to download screenshot (${response.status}): ${source}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      buffer,
      extension: imageExtension(source, response.headers.get("content-type") || ""),
      source,
    };
  }
  const filename = path.isAbsolute(source) ? source : path.resolve(baseDir, source);
  const buffer = await fs.readFile(filename);
  return { buffer, extension: imageExtension(filename), source: filename };
}

function fitInside(width, height, maxWidth, maxHeight) {
  const safeWidth = width || 16;
  const safeHeight = height || 9;
  const scale = Math.min(maxWidth / safeWidth, maxHeight / safeHeight);
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  };
}

function styleSheet(worksheet) {
  worksheet.views = [{ state: "frozen", ySplit: 2, xSplit: 1, showGridLines: false }];
  worksheet.autoFilter = { from: "A2", to: "P2" };
  worksheet.properties.defaultRowHeight = 22;
  worksheet.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    paperSize: 9,
  };
  worksheet.columns = [
    { key: "brand", width: 17 },
    { key: "officialUrl", width: 30 },
    { key: "promotionName", width: 28 },
    { key: "mechanisms", width: 38 },
    { key: "discounts", width: 28 },
    { key: "gifts", width: 28 },
    { key: "priceExamples", width: 31 },
    { key: "promotionPeriod", width: 21 },
    { key: "promoCode", width: 17 },
    { key: "shipping", width: 25 },
    { key: "screenshot1", width: 24 },
    { key: "screenshot2", width: 24 },
    { key: "screenshot3", width: 24 },
    { key: "capturedAt", width: 22 },
    { key: "evidencePages", width: 36 },
    { key: "notes", width: 34 },
  ];
}

function styleHeader(row) {
  row.height = 34;
  row.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    cell.font = { name: "Arial", bold: true, color: { argb: "FFFFFF" }, size: 11 };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: BORDER_COLOR } },
      left: { style: "thin", color: { argb: BORDER_COLOR } },
      bottom: { style: "thin", color: { argb: BORDER_COLOR } },
      right: { style: "thin", color: { argb: BORDER_COLOR } },
    };
  });
}

function styleDataRow(row, index) {
  row.height = 168;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.alignment = { vertical: "top", wrapText: true };
    cell.font = { name: "Arial", size: 10 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: index % 2 === 0 ? "FFFFFF" : LIGHT_FILL },
    };
    cell.border = {
      top: { style: "thin", color: { argb: BORDER_COLOR } },
      left: { style: "thin", color: { argb: BORDER_COLOR } },
      bottom: { style: "thin", color: { argb: BORDER_COLOR } },
      right: { style: "thin", color: { argb: BORDER_COLOR } },
    };
  });
  row.getCell(1).font = {
    name: "Arial",
    size: 10,
    bold: true,
    color: { argb: ACCENT_FILL },
  };
}

export async function buildPromotionReport(
  rawRequest,
  {
    outputPath,
    baseDir = process.cwd(),
    allowPrivateNetwork = envFlag("ALLOW_PRIVATE_NETWORK"),
  } = {},
) {
  const request = parseReportRequest(rawRequest);
  if (!outputPath) throw new Error("outputPath is required");
  const absoluteOutputPath = path.resolve(outputPath);
  await ensureDirectory(path.dirname(absoluteOutputPath));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "competitor-promo-agent-kit";
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.subject = "Evidence-backed competitor website promotion comparison";

  const worksheet = workbook.addWorksheet("Promotion comparison", {
    properties: { tabColor: { argb: ACCENT_FILL } },
  });
  styleSheet(worksheet);
  worksheet.mergeCells("A1:P1");
  const titleCell = worksheet.getCell("A1");
  titleCell.value = `${request.title} · ${new Date(request.generatedAt || Date.now()).toISOString().slice(0, 10)}`;
  titleCell.font = {
    name: "Arial",
    bold: true,
    color: { argb: "FFFFFF" },
    size: 16,
  };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ACCENT_FILL } };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  worksheet.getRow(1).height = 32;

  const headers = [
    "Brand",
    "Official website",
    "Current promotion",
    "Promotion mechanism",
    "Discount / offer",
    "Gift / add-on",
    "Price examples",
    "Promotion period",
    "Promo code",
    "Shipping",
    "Evidence screenshots",
    null,
    null,
    "Captured at",
    "Evidence pages",
    "Notes",
  ];
  worksheet.getRow(2).values = headers;
  worksheet.mergeCells("K2:M2");
  styleHeader(worksheet.getRow(2));

  for (const [recordIndex, record] of request.records.entries()) {
    const rowNumber = recordIndex + 3;
    const row = worksheet.getRow(rowNumber);
    row.values = [
      record.brand,
      record.officialUrl,
      cellText(record.promotionName),
      cellText(record.mechanisms),
      cellText(record.discounts),
      cellText(record.gifts),
      cellText(record.priceExamples),
      cellText(record.promotionPeriod),
      cellText(record.promoCode),
      cellText(record.shipping),
      null,
      null,
      null,
      cellText(record.capturedAt),
      cellText(record.evidencePages),
      cellText(record.notes),
    ];
    worksheet.mergeCells(rowNumber, SCREENSHOT_START_COLUMN, rowNumber, SCREENSHOT_START_COLUMN + 2);
    styleDataRow(row, recordIndex);
    row.getCell(2).value = {
      text: record.officialUrl,
      hyperlink: record.officialUrl,
      tooltip: record.officialUrl,
    };
    row.getCell(2).font = {
      name: "Arial",
      size: 10,
      color: { argb: "0563C1" },
      underline: true,
    };

    const screenshots = record.evidenceScreenshots.slice(0, 3);
    for (const [imageIndex, source] of screenshots.entries()) {
      const image = await loadScreenshot(source, baseDir, allowPrivateNetwork);
      const dimensions = imageSize(image.buffer);
      const slotWidth = SCREENSHOT_AREA_WIDTH / screenshots.length;
      const fitted = fitInside(
        dimensions.width,
        dimensions.height,
        slotWidth - 10,
        SCREENSHOT_AREA_HEIGHT,
      );
      const imageId = workbook.addImage({
        buffer: image.buffer,
        extension: image.extension,
      });
      const slotLeft = imageIndex * slotWidth;
      worksheet.addImage(imageId, {
        tl: {
          col: SCREENSHOT_START_COLUMN - 1 + slotLeft / 170,
          row: rowNumber - 1 + 0.08,
        },
        ext: fitted,
        editAs: "oneCell",
      });
    }
  }

  const sourceSheet = workbook.addWorksheet("Evidence index");
  sourceSheet.columns = [
    { header: "Brand", key: "brand", width: 20 },
    { header: "Captured at", key: "capturedAt", width: 24 },
    { header: "Evidence page", key: "url", width: 70 },
    { header: "Screenshot", key: "screenshot", width: 70 },
  ];
  for (const record of request.records) {
    const count = Math.max(record.evidencePages.length, record.evidenceScreenshots.length, 1);
    for (let index = 0; index < count; index += 1) {
      const sourceRow = sourceSheet.addRow({
        brand: record.brand,
        capturedAt: cellText(record.capturedAt),
        url: cellText(record.evidencePages[index]),
        screenshot: cellText(record.evidenceScreenshots[index]),
      });
      sourceRow.eachCell((cell) => {
        cell.font = { name: "Arial", size: 10 };
        cell.alignment = { vertical: "top", wrapText: true };
      });
    }
  }
  styleHeader(sourceSheet.getRow(1));
  sourceSheet.views = [{ state: "frozen", ySplit: 1, showGridLines: false }];
  sourceSheet.autoFilter = "A1:D1";

  await workbook.xlsx.writeFile(absoluteOutputPath);
  return {
    outputPath: absoluteOutputPath,
    recordCount: request.records.length,
    screenshotCount: request.records.reduce(
      (total, record) => total + record.evidenceScreenshots.length,
      0,
    ),
  };
}
