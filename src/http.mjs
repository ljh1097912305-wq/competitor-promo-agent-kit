import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import { rateLimit } from "express-rate-limit";
import {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter,
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpServer } from "./mcp.mjs";
import { ensureDirectory, mimeTypeFor, resolveArtifactWithin } from "./files.mjs";
import { SingleUserOAuthProvider, oauthScope } from "./oauth.mjs";
import { envFlag, isLoopbackHost } from "./security.mjs";

function sendJson(response, statusCode, body) {
  if (response.headersSent) return;
  response.status(statusCode).json(body);
}

function bearerToken(request) {
  const authorization = request.headers.authorization || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
}

function secureTokenEqual(actual, expected) {
  if (!actual || !expected) return false;
  const actualHash = crypto.createHash("sha256").update(actual).digest();
  const expectedHash = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function setCorsHeaders(_request, response, next) {
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader(
    "access-control-allow-headers",
    "content-type, authorization, mcp-session-id, mcp-protocol-version",
  );
  response.setHeader("access-control-allow-methods", "GET, HEAD, POST, DELETE, OPTIONS");
  response.setHeader("access-control-expose-headers", "mcp-session-id, www-authenticate");
  if (_request.method === "OPTIONS") {
    response.status(204).end();
    return;
  }
  next();
}

function staticApiKeyAuth(apiKey) {
  return (request, response, next) => {
    if (!apiKey || secureTokenEqual(bearerToken(request), apiKey)) {
      next();
      return;
    }
    response.setHeader("WWW-Authenticate", 'Bearer realm="competitor-promo-mcp"');
    sendJson(response, 401, { error: "Unauthorized" });
  };
}

function combinedTokenVerifier(oauthProvider, apiKey, resourceUrl) {
  return {
    verifyAccessToken: async (token) => {
      if (apiKey && secureTokenEqual(token, apiKey)) {
        return {
          token,
          clientId: "static-api-key",
          scopes: [oauthScope()],
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          resource: new URL(resourceUrl),
        };
      }
      return oauthProvider.verifyAccessToken(token);
    },
  };
}

async function requestIsAuthorized(request, { apiKey, oauthProvider }) {
  const token = bearerToken(request);
  if (!apiKey && !oauthProvider) return true;
  if (apiKey && secureTokenEqual(token, apiKey)) return true;
  if (!oauthProvider || !token) return false;
  try {
    const auth = await oauthProvider.verifyAccessToken(token);
    return auth.scopes.includes(oauthScope());
  } catch {
    return false;
  }
}

async function serveFile(request, response, pathname, dataDir, auth) {
  if (!(await requestIsAuthorized(request, auth))) {
    sendJson(response, 401, { error: "Unauthorized" });
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname.slice("/files/".length));
  } catch {
    sendJson(response, 400, { error: "Invalid path encoding" });
    return;
  }
  let filename;
  try {
    filename = resolveArtifactWithin(dataDir, decoded);
  } catch {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }
  try {
    const stat = await fs.promises.stat(filename);
    if (!stat.isFile()) throw new Error("Not a file");
    response.writeHead(200, {
      "content-type": mimeTypeFor(filename),
      "content-length": stat.size,
      "content-disposition": `attachment; filename="${path.basename(filename).replaceAll('"', "")}"`,
      "cache-control": "private, max-age=60",
    });
    if (request.method === "HEAD") {
      response.end();
    } else {
      fs.createReadStream(filename).pipe(response);
    }
  } catch {
    sendJson(response, 404, { error: "Not found" });
  }
}

export async function startHttpServer({
  host = process.env.HOST || "127.0.0.1",
  port = Number(process.env.PORT || 3000),
  dataDir = process.env.DATA_DIR || path.resolve("data"),
  publicBaseUrl = process.env.PUBLIC_BASE_URL || `http://${host}:${port}`,
  apiKey = process.env.MCP_API_KEY || "",
  allowPrivateNetwork = envFlag("ALLOW_PRIVATE_NETWORK"),
  allowInsecureRemote = envFlag("ALLOW_INSECURE_REMOTE"),
  oauthEnabled = envFlag("OAUTH_ENABLED"),
  oauthPassword = process.env.OAUTH_ADMIN_PASSWORD || "",
  oauthAutoApprove =
    envFlag("OAUTH_AUTO_APPROVE") &&
    (process.env.NODE_ENV === "test" || envFlag("ALLOW_INSECURE_OAUTH_AUTO_APPROVE")),
} = {}) {
  if (!isLoopbackHost(host) && !apiKey && !oauthEnabled && !allowInsecureRemote) {
    throw new Error(
      "Refusing an unauthenticated non-loopback bind. Set OAUTH_ENABLED=1, MCP_API_KEY, or ALLOW_INSECURE_REMOTE=1.",
    );
  }
  const absoluteDataDir = path.resolve(dataDir);
  await ensureDirectory(absoluteDataDir);
  let resolvedPublicBaseUrl = publicBaseUrl.replace(/\/+$/, "");
  const app = express();
  app.disable("x-powered-by");
  if (envFlag("TRUST_PROXY")) app.set("trust proxy", 1);
  app.use(setCorsHeaders);

  let oauthProvider;
  let oauthMiddleware;
  if (oauthEnabled) {
    const issuerUrl = new URL(process.env.OAUTH_ISSUER || resolvedPublicBaseUrl);
    const resourceUrl = new URL("/mcp", resolvedPublicBaseUrl);
    oauthProvider = await new SingleUserOAuthProvider({
      statePath: path.join(absoluteDataDir, ".oauth", "state.json"),
      resourceUrl,
      password: oauthPassword,
      autoApprove: oauthAutoApprove,
    }).initialize();
    app.post(
      "/oauth/approve",
      rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 20,
        standardHeaders: true,
        legacyHeaders: false,
      }),
      express.urlencoded({ extended: false, limit: "32kb" }),
      (request, response) => void oauthProvider.handleApproval(request, response),
    );
    app.use(
      mcpAuthRouter({
        provider: oauthProvider,
        issuerUrl,
        resourceServerUrl: resourceUrl,
        scopesSupported: [oauthScope()],
        resourceName: "Competitor promotion audit",
        serviceDocumentationUrl: new URL("/health", resolvedPublicBaseUrl),
      }),
    );
    oauthMiddleware = requireBearerAuth({
      verifier: combinedTokenVerifier(oauthProvider, apiKey, resourceUrl),
      requiredScopes: [oauthScope()],
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resourceUrl),
    });
  } else {
    oauthMiddleware = staticApiKeyAuth(apiKey);
  }

  app.get("/health", (_request, response) => {
    response.json({
      status: "ok",
      mcpEndpoint: "/mcp",
      filesEndpoint: "/files/",
      authentication: oauthEnabled ? "oauth-2.1" : apiKey ? "bearer-token" : "none",
    });
  });

  app.all("/files/*splat", async (request, response) => {
    if (!["GET", "HEAD"].includes(request.method)) {
      sendJson(response, 405, { error: "Method not allowed" });
      return;
    }
    await serveFile(request, response, request.path, absoluteDataDir, {
      apiKey,
      oauthProvider,
    });
  });

  app.post(
    "/mcp",
    express.json({ limit: "2mb" }),
    oauthMiddleware,
    async (request, response) => {
      const mcpServer = createMcpServer({
        dataDir: absoluteDataDir,
        publicBaseUrl: resolvedPublicBaseUrl,
        allowPrivateNetwork,
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(request, response, request.body);
      } catch (error) {
        sendJson(response, 500, {
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : String(error),
          },
          id: null,
        });
      } finally {
        await transport.close().catch(() => {});
        await mcpServer.close().catch(() => {});
      }
    },
  );

  app.all("/mcp", (_request, response) => {
    sendJson(response, 405, {
      error: "This stateless JSON MCP endpoint accepts POST requests only",
    });
  });
  app.use((_request, response) => {
    sendJson(response, 404, { error: "Not found" });
  });

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const actualPort = server.address().port;
  resolvedPublicBaseUrl =
    process.env.PUBLIC_BASE_URL ||
    (resolvedPublicBaseUrl.endsWith(":0")
      ? `http://${host}:${actualPort}`
      : resolvedPublicBaseUrl);
  return {
    server,
    app,
    host,
    port: actualPort,
    dataDir: absoluteDataDir,
    publicBaseUrl: resolvedPublicBaseUrl,
    oauthProvider,
  };
}
