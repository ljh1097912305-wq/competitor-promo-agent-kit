import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startHttpServer } from "../src/http.mjs";

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function pkcePair() {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  return { verifier, challenge };
}

test("OAuth discovery, registration, PKCE, token use, and refresh work end to end", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "promo-mcp-oauth-"));
  const port = await availablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const running = await startHttpServer({
    host: "127.0.0.1",
    port,
    publicBaseUrl: baseUrl,
    dataDir,
    oauthEnabled: true,
    oauthPassword: "test-password-at-least-16-characters",
    oauthAutoApprove: true,
  });
  t.after(() => new Promise((resolve) => running.server.close(resolve)));

  const unauthorized = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "oauth-test", version: "1.0.0" },
      },
    }),
  });
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get("www-authenticate"), /resource_metadata=/);

  const resourceMetadata = await fetch(
    `${baseUrl}/.well-known/oauth-protected-resource/mcp`,
  ).then((response) => response.json());
  assert.equal(resourceMetadata.resource, `${baseUrl}/mcp`);
  assert.deepEqual(resourceMetadata.scopes_supported, ["promo:audit"]);

  const serverMetadata = await fetch(
    `${baseUrl}/.well-known/oauth-authorization-server`,
  ).then((response) => response.json());
  assert.equal(serverMetadata.issuer, `${baseUrl}/`);
  assert.ok(serverMetadata.registration_endpoint);

  const redirectUri = "http://127.0.0.1/callback";
  const registrationResponse = await fetch(serverMetadata.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Compatibility test",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  assert.equal(registrationResponse.status, 201);
  const clientRegistration = await registrationResponse.json();
  assert.ok(clientRegistration.client_id);

  const { verifier, challenge } = pkcePair();
  const authorizationUrl = new URL(serverMetadata.authorization_endpoint);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", clientRegistration.client_id);
  authorizationUrl.searchParams.set("redirect_uri", redirectUri);
  authorizationUrl.searchParams.set("code_challenge", challenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  authorizationUrl.searchParams.set("scope", "promo:audit");
  authorizationUrl.searchParams.set("resource", `${baseUrl}/mcp`);
  authorizationUrl.searchParams.set("state", "oauth-test-state");

  const authorizationResponse = await fetch(authorizationUrl, { redirect: "manual" });
  assert.equal(authorizationResponse.status, 302);
  const callback = new URL(authorizationResponse.headers.get("location"));
  assert.equal(callback.searchParams.get("state"), "oauth-test-state");
  const code = callback.searchParams.get("code");
  assert.ok(code);

  const tokenResponse = await fetch(serverMetadata.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientRegistration.client_id,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      resource: `${baseUrl}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json();
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);

  const mcpClient = new Client({ name: "oauth-test", version: "1.0.0" });
  try {
    await mcpClient.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: {
          headers: { authorization: `Bearer ${tokens.access_token}` },
        },
      }),
    );
    const tools = await mcpClient.listTools();
    assert.ok(tools.tools.some(({ name }) => name === "capture_promotion_pages"));
  } finally {
    await mcpClient.close();
  }

  const refreshResponse = await fetch(serverMetadata.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientRegistration.client_id,
      refresh_token: tokens.refresh_token,
      scope: "promo:audit",
      resource: `${baseUrl}/mcp`,
    }),
  });
  assert.equal(refreshResponse.status, 200);
  const refreshed = await refreshResponse.json();
  assert.ok(refreshed.access_token);
  assert.notEqual(refreshed.access_token, tokens.access_token);

  const hiddenFileResponse = await fetch(`${baseUrl}/files/.oauth/state.json`, {
    headers: { authorization: `Bearer ${refreshed.access_token}` },
  });
  assert.equal(hiddenFileResponse.status, 403);
  assert.equal(
    (await fs.stat(path.join(dataDir, ".oauth", "state.json"))).mode & 0o777,
    0o600,
  );
});

test("interactive OAuth requires the deployment password before redirecting", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "promo-oauth-consent-"));
  const port = await availablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const password = "interactive-password-at-least-16";
  const running = await startHttpServer({
    host: "127.0.0.1",
    port,
    publicBaseUrl: baseUrl,
    dataDir,
    oauthEnabled: true,
    oauthPassword: password,
  });
  t.after(() => new Promise((resolve) => running.server.close(resolve)));

  const registration = await fetch(`${baseUrl}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Interactive consent test",
      redirect_uris: ["http://127.0.0.1/callback"],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  }).then((response) => response.json());

  const { challenge } = pkcePair();
  const authorizationUrl = new URL(`${baseUrl}/authorize`);
  authorizationUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: registration.client_id,
    redirect_uri: "http://127.0.0.1/callback",
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "promo:audit",
    resource: `${baseUrl}/mcp`,
  });
  const consentResponse = await fetch(authorizationUrl);
  assert.equal(consentResponse.status, 200);
  const consentHtml = await consentResponse.text();
  assert.match(consentHtml, /Authorize promotion audit tools/);
  const pendingId = consentHtml.match(/name="pending_id" value="([^"]+)"/)?.[1];
  assert.ok(pendingId);

  const rejected = await fetch(`${baseUrl}/oauth/approve`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      pending_id: pendingId,
      password: "incorrect-password",
      decision: "approve",
    }),
    redirect: "manual",
  });
  assert.equal(rejected.status, 401);

  const approved = await fetch(`${baseUrl}/oauth/approve`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      pending_id: pendingId,
      password,
      decision: "approve",
    }),
    redirect: "manual",
  });
  assert.equal(approved.status, 302);
  assert.ok(new URL(approved.headers.get("location")).searchParams.get("code"));
});
