import fs from "node:fs/promises";
import path from "node:path";

const MIME_TYPES = new Map([
  [".json", "application/json"],
  [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".txt", "text/plain; charset=utf-8"],
]);

export async function ensureDirectory(directory) {
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

export function resolveWithin(root, candidate = ".") {
  const absoluteRoot = path.resolve(root);
  const absoluteCandidate = path.resolve(absoluteRoot, candidate);
  const relative = path.relative(absoluteRoot, absoluteCandidate);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Path escapes the data directory: ${candidate}`);
  }
  return absoluteCandidate;
}

export function resolveArtifactWithin(root, candidate = ".") {
  const absolute = resolveWithin(root, candidate);
  const relative = path.relative(path.resolve(root), absolute);
  const segments = relative.split(path.sep).filter(Boolean);
  if (segments.some((segment) => segment.startsWith("."))) {
    throw new Error(`Hidden data paths are not public artifacts: ${candidate}`);
  }
  return absolute;
}

export function timestampSlug(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-");
}

export function slugify(value) {
  const slug = value
    .normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return slug || "item";
}

export function mimeTypeFor(filePath) {
  return MIME_TYPES.get(path.extname(filePath).toLowerCase()) ?? "application/octet-stream";
}

export function artifactDescriptor(filePath, dataRoot, publicBaseUrl) {
  const absolutePath = resolveArtifactWithin(
    dataRoot,
    path.relative(dataRoot, filePath),
  );
  const relativePath = path.relative(path.resolve(dataRoot), absolutePath).split(path.sep).join("/");
  const base = publicBaseUrl?.replace(/\/+$/, "");
  return {
    path: absolutePath,
    relativePath,
    mimeType: mimeTypeFor(absolutePath),
    ...(base ? { url: `${base}/files/${relativePath.split("/").map(encodeURIComponent).join("/")}` } : {}),
  };
}
