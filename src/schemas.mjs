import { z } from "zod";
import {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_VIEWPORT,
  MAX_SCREENSHOTS_PER_BRAND,
} from "./constants.mjs";

const nonEmpty = z.string().trim().min(1);
const optionalText = z.string().trim().optional().default("");
const textList = z.array(z.string().trim()).optional().default([]);

export const PageCaptureSchema = z.object({
  url: z.url(),
  label: z.string().trim().optional(),
  selector: z.string().trim().optional(),
  fullPage: z.boolean().optional().default(false),
  waitForTimeoutMs: z.number().int().min(0).max(10_000).optional().default(1_200),
});

export const BrandCaptureSchema = z.object({
  brand: nonEmpty,
  officialUrl: z.url(),
  pages: z
    .array(PageCaptureSchema)
    .max(MAX_SCREENSHOTS_PER_BRAND)
    .optional()
    .default([]),
});

export const CaptureRequestSchema = z.object({
  runName: z.string().trim().optional().default("Current competitor promotions"),
  brands: z.array(BrandCaptureSchema).min(1).max(50),
  viewport: z
    .object({
      width: z.number().int().min(800).max(2560),
      height: z.number().int().min(600).max(1800),
    })
    .optional()
    .default(DEFAULT_VIEWPORT),
  locale: z.string().trim().optional().default("en-US"),
  timeoutMs: z
    .number()
    .int()
    .min(5_000)
    .max(120_000)
    .optional()
    .default(DEFAULT_TIMEOUT_MS),
  outputSubdir: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
    .optional(),
});

export const PromotionRecordSchema = z.object({
  brand: nonEmpty,
  officialUrl: z.url(),
  promotionName: optionalText,
  mechanisms: textList,
  discounts: textList,
  gifts: textList,
  priceExamples: textList,
  promotionPeriod: optionalText,
  promoCode: optionalText,
  shipping: optionalText,
  evidenceScreenshots: z
    .array(z.string().trim().min(1))
    .max(MAX_SCREENSHOTS_PER_BRAND)
    .optional()
    .default([]),
  evidencePages: z.array(z.url()).max(MAX_SCREENSHOTS_PER_BRAND).optional().default([]),
  capturedAt: optionalText,
  notes: optionalText,
});

export const ReportRequestSchema = z.object({
  title: z
    .string()
    .trim()
    .optional()
    .default("Competitor website promotion comparison"),
  generatedAt: z.iso.datetime().optional(),
  records: z.array(PromotionRecordSchema).min(1).max(200),
  outputSubdir: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
    .optional(),
  filename: z
    .string()
    .trim()
    .regex(/^[^/\\]+\.xlsx$/i)
    .optional()
    .default("competitor-promotion-comparison.xlsx"),
});

export function parseCaptureRequest(value) {
  return CaptureRequestSchema.parse(value);
}

export function parseReportRequest(value) {
  return ReportRequestSchema.parse(value);
}
