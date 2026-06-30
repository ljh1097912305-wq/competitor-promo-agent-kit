import fs from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { capturePromotionPages } from "./capture.mjs";
import {
  artifactDescriptor,
  ensureDirectory,
  resolveArtifactWithin,
  timestampSlug,
} from "./files.mjs";
import { buildPromotionReport } from "./report.mjs";
import {
  BrandCaptureSchema,
  CaptureRequestSchema,
  PromotionRecordSchema,
  ReportRequestSchema,
} from "./schemas.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "./constants.mjs";

function toolText(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
}

function toolError(error) {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: error instanceof Error ? error.message : String(error),
      },
    ],
  };
}

function toolOutputDirectory(dataDir, outputSubdir, prefix) {
  const subdir = outputSubdir || `${prefix}-${timestampSlug()}`;
  return resolveArtifactWithin(dataDir, subdir);
}

function normalizeRecordScreenshots(records, dataDir) {
  return records.map((record) => ({
    ...record,
    evidenceScreenshots: record.evidenceScreenshots.map((screenshot) => {
      if (/^https?:\/\//i.test(screenshot)) return screenshot;
      if (path.isAbsolute(screenshot)) {
        return resolveArtifactWithin(dataDir, path.relative(dataDir, screenshot));
      }
      return resolveArtifactWithin(dataDir, screenshot);
    }),
  }));
}

export function createMcpServer({
  dataDir,
  publicBaseUrl = "",
  allowPrivateNetwork = false,
} = {}) {
  if (!dataDir) throw new Error("dataDir is required");
  const server = new McpServer({
    name: PACKAGE_NAME,
    version: PACKAGE_VERSION,
  });

  server.registerTool(
    "capture_promotion_pages",
    {
      title: "Capture promotion evidence",
      description:
        "Open official brand webpages, take one to three evidence screenshots per brand, and return visible page text plus promotion-link candidates. Supply exact official URLs; the tool does not infer promotion claims.",
      inputSchema: CaptureRequestSchema.shape,
    },
    async (input) => {
      try {
        const parsed = CaptureRequestSchema.parse(input);
        const outputDir = toolOutputDirectory(
          dataDir,
          parsed.outputSubdir,
          "promotion-capture",
        );
        await ensureDirectory(outputDir);
        const result = await capturePromotionPages(parsed, {
          outputDir,
          allowPrivateNetwork,
        });
        const manifestArtifact = artifactDescriptor(
          result.manifestPath,
          dataDir,
          publicBaseUrl,
        );
        const screenshotArtifacts = result.manifest.records.flatMap((record) =>
          record.evidence
            .filter((evidence) => evidence.screenshotPath)
            .map((evidence) =>
              artifactDescriptor(evidence.screenshotPath, dataDir, publicBaseUrl),
            ),
        );
        return toolText({
          manifest: result.manifest,
          artifacts: {
            manifest: manifestArtifact,
            screenshots: screenshotArtifacts,
          },
          nextStep:
            "Read the visible text and screenshots, record only explicit promotion claims, then call build_promotion_report.",
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "build_promotion_report",
    {
      title: "Build promotion comparison workbook",
      description:
        "Create an Excel comparison table and embed each brand's evidence screenshots in its row. Use only claims verified on current official-site evidence.",
      inputSchema: ReportRequestSchema.shape,
    },
    async (input) => {
      try {
        const parsed = ReportRequestSchema.parse(input);
        const outputDir = toolOutputDirectory(
          dataDir,
          parsed.outputSubdir,
          "promotion-report",
        );
        await ensureDirectory(outputDir);
        const outputPath = resolveArtifactWithin(outputDir, parsed.filename);
        const request = {
          ...parsed,
          records: normalizeRecordScreenshots(parsed.records, dataDir),
        };
        const result = await buildPromotionReport(request, {
          outputPath,
          baseDir: dataDir,
          allowPrivateNetwork,
        });
        return toolText({
          report: result,
          artifact: artifactDescriptor(result.outputPath, dataDir, publicBaseUrl),
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "read_promotion_artifact",
    {
      title: "Read generated artifact",
      description:
        "Return a generated screenshot, JSON manifest, or Excel workbook as an embedded MCP resource. Paths must be inside the configured data directory.",
      inputSchema: {
        path: z.string().trim().min(1).describe("Relative artifact path returned by another tool"),
      },
    },
    async ({ path: artifactPath }) => {
      try {
        const filename = resolveArtifactWithin(dataDir, artifactPath);
        const stat = await fs.stat(filename);
        if (!stat.isFile()) throw new Error("Artifact path is not a file");
        if (stat.size > 25 * 1024 * 1024) {
          throw new Error("Artifact exceeds the 25 MB embedded-resource limit");
        }
        const artifact = artifactDescriptor(filename, dataDir, publicBaseUrl);
        const buffer = await fs.readFile(filename);
        const embeddedUri = artifact.relativePath
          .split("/")
          .map(encodeURIComponent)
          .join("/");
        return {
          content: [
            {
              type: "resource",
              resource: {
                uri: artifact.url || `promo-artifact:///${embeddedUri}`,
                mimeType: artifact.mimeType,
                blob: buffer.toString("base64"),
              },
            },
            {
              type: "text",
              text: JSON.stringify(artifact, null, 2),
            },
          ],
        };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  return server;
}

export const mcpSchemas = {
  BrandCaptureSchema,
  PromotionRecordSchema,
};
