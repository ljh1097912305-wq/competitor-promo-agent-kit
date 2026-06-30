import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import {
  DEFAULT_VISIBLE_TEXT_LIMIT,
  MAX_SCREENSHOTS_PER_BRAND,
  PROMOTION_KEYWORDS,
} from "./constants.mjs";
import { ensureDirectory, slugify } from "./files.mjs";
import { parseCaptureRequest } from "./schemas.mjs";
import { assertSafeUrl, envFlag } from "./security.mjs";

const COMMON_CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

async function firstExistingPath(paths) {
  for (const candidate of paths) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try the next known location.
    }
  }
  return undefined;
}

async function browserLaunchOptions() {
  const configured = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (configured) return { headless: true, executablePath: configured };
  const local = await firstExistingPath(COMMON_CHROME_PATHS);
  return local ? { headless: true, executablePath: local } : { headless: true };
}

function normalizeText(text, limit = DEFAULT_VISIBLE_TEXT_LIMIT) {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, limit);
}

async function installNetworkGuard(context, allowPrivateNetwork) {
  if (allowPrivateNetwork) return;
  const verdicts = new Map();
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!/^https?:/i.test(url)) {
      await route.continue();
      return;
    }
    try {
      const hostname = new URL(url).hostname;
      if (!verdicts.has(hostname)) {
        verdicts.set(
          hostname,
          assertSafeUrl(url, { allowPrivateNetwork }).then(
            () => true,
            () => false,
          ),
        );
      }
      if (await verdicts.get(hostname)) {
        await route.continue();
      } else {
        await route.abort("blockedbyclient");
      }
    } catch {
      await route.abort("blockedbyclient");
    }
  });
}

async function dismissConsent(page) {
  const consentNames =
    /^(accept|accept all|allow all|agree|i agree|got it|ok|okay|continue|接受|全部接受|同意|允许全部)$/i;
  const buttons = page.getByRole("button", { name: consentNames });
  const count = Math.min(await buttons.count(), 5);
  for (let index = 0; index < count; index += 1) {
    const button = buttons.nth(index);
    if (await button.isVisible().catch(() => false)) {
      await button.click({ timeout: 2_000 }).catch(() => {});
      return;
    }
  }
}

async function promotionLinks(page) {
  const links = await page.locator("a[href]").evaluateAll((anchors) =>
    anchors.slice(0, 800).map((anchor) => ({
      text: (anchor.innerText || anchor.getAttribute("aria-label") || "").trim(),
      href: anchor.href,
    })),
  );
  const seen = new Set();
  return links
    .filter(({ text, href }) => PROMOTION_KEYWORDS.test(`${text} ${href}`))
    .filter(({ href }) => {
      if (!href || seen.has(href)) return false;
      seen.add(href);
      return true;
    })
    .slice(0, 20);
}

async function capturePage({
  page,
  pageSpec,
  screenshotPath,
  timeoutMs,
  allowPrivateNetwork,
}) {
  await assertSafeUrl(pageSpec.url, { allowPrivateNetwork });
  await page.goto(pageSpec.url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 8_000) }).catch(() => {});
  await dismissConsent(page);
  if (pageSpec.waitForTimeoutMs) {
    await page.waitForTimeout(pageSpec.waitForTimeoutMs);
  }

  const selector = pageSpec.selector?.trim();
  if (selector) {
    const target = page.locator(selector).first();
    if (await target.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await target.screenshot({ path: screenshotPath });
    } else {
      throw new Error(`Screenshot selector is not visible: ${selector}`);
    }
  } else {
    await page.screenshot({
      path: screenshotPath,
      fullPage: pageSpec.fullPage,
      animations: "disabled",
    });
  }

  const visibleText = normalizeText(await page.locator("body").innerText().catch(() => ""));
  return {
    label: pageSpec.label || "website",
    requestedUrl: pageSpec.url,
    finalUrl: page.url(),
    pageTitle: await page.title(),
    capturedAt: new Date().toISOString(),
    screenshotPath,
    visibleText,
    promotionLinkCandidates: await promotionLinks(page),
  };
}

export async function capturePromotionPages(
  rawRequest,
  {
    outputDir,
    allowPrivateNetwork = envFlag("ALLOW_PRIVATE_NETWORK"),
    onProgress = () => {},
  } = {},
) {
  const request = parseCaptureRequest(rawRequest);
  if (!outputDir) throw new Error("outputDir is required");
  const absoluteOutputDir = path.resolve(outputDir);
  const screenshotDir = await ensureDirectory(path.join(absoluteOutputDir, "screenshots"));
  const browser = await chromium.launch(await browserLaunchOptions());
  const records = [];

  try {
    for (const [brandIndex, brand] of request.brands.entries()) {
      const pages =
        brand.pages.length > 0
          ? brand.pages.slice(0, MAX_SCREENSHOTS_PER_BRAND)
          : [{ url: brand.officialUrl, label: "homepage", fullPage: false, waitForTimeoutMs: 1_200 }];
      const context = await browser.newContext({
        viewport: request.viewport,
        locale: request.locale,
        colorScheme: "light",
      });
      await installNetworkGuard(context, allowPrivateNetwork);
      const evidence = [];
      try {
        for (const [pageIndex, pageSpec] of pages.entries()) {
          const page = await context.newPage();
          const filename = `${String(brandIndex + 1).padStart(2, "0")}-${slugify(brand.brand)}-${String(pageIndex + 1).padStart(2, "0")}.png`;
          const screenshotPath = path.join(screenshotDir, filename);
          onProgress(`Capturing ${brand.brand}: ${pageSpec.url}`);
          try {
            evidence.push(
              await capturePage({
                page,
                pageSpec,
                screenshotPath,
                timeoutMs: request.timeoutMs,
                allowPrivateNetwork,
              }),
            );
          } catch (error) {
            evidence.push({
              label: pageSpec.label || "website",
              requestedUrl: pageSpec.url,
              capturedAt: new Date().toISOString(),
              error: error instanceof Error ? error.message : String(error),
            });
          } finally {
            await page.close();
          }
        }
      } finally {
        await context.close();
      }
      records.push({
        brand: brand.brand,
        officialUrl: brand.officialUrl,
        evidence,
      });
    }
  } finally {
    await browser.close();
  }

  const manifest = {
    schemaVersion: "1.0",
    runName: request.runName,
    capturedAt: new Date().toISOString(),
    viewport: request.viewport,
    maxScreenshotsPerBrand: MAX_SCREENSHOTS_PER_BRAND,
    records,
  };
  const manifestPath = path.join(absoluteOutputDir, "capture-manifest.json");
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { manifest, manifestPath };
}
