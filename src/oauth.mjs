import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { InvalidRequestError } from "@modelcontextprotocol/sdk/server/auth/errors.js";

const STATE_SCHEMA_VERSION = 1;
const DEFAULT_SCOPE = "promo:audit";
const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function emptyState() {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    clients: {},
    codes: {},
    accessTokens: {},
    refreshTokens: {},
  };
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function secureEqual(actual, expected) {
  const actualHash = crypto.createHash("sha256").update(String(actual)).digest();
  const expectedHash = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function redirectWithResult(redirectUri, { code, state, error, errorDescription }) {
  const target = new URL(redirectUri);
  if (code) target.searchParams.set("code", code);
  if (state) target.searchParams.set("state", state);
  if (error) target.searchParams.set("error", error);
  if (errorDescription) target.searchParams.set("error_description", errorDescription);
  return target.href;
}

export class SingleUserOAuthProvider {
  constructor({
    statePath,
    resourceUrl,
    password,
    supportedScopes = [DEFAULT_SCOPE],
    autoApprove = false,
  }) {
    if (!statePath) throw new Error("OAuth statePath is required");
    if (!resourceUrl) throw new Error("OAuth resourceUrl is required");
    if (!autoApprove && (!password || password.length < 16)) {
      throw new Error("OAUTH_ADMIN_PASSWORD must contain at least 16 characters");
    }
    this.statePath = path.resolve(statePath);
    this.resourceUrl = new URL(resourceUrl).href;
    this.password = password || "";
    this.supportedScopes = supportedScopes;
    this.autoApprove = autoApprove;
    this.state = emptyState();
    this.pendingAuthorizations = new Map();
    this.saveQueue = Promise.resolve();
    this.clientsStore = {
      getClient: async (clientId) => this.state.clients[clientId],
      registerClient: async (client) => {
        this.state.clients[client.client_id] = client;
        await this.save();
        return client;
      },
    };
  }

  async initialize() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.statePath, "utf8"));
      if (parsed.schemaVersion !== STATE_SCHEMA_VERSION) {
        throw new Error(`Unsupported OAuth state schema: ${parsed.schemaVersion}`);
      }
      this.state = { ...emptyState(), ...parsed };
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      await fs.mkdir(path.dirname(this.statePath), { recursive: true });
      await this.save();
    }
    await this.cleanup();
    return this;
  }

  async save() {
    const serialized = `${JSON.stringify(this.state, null, 2)}\n`;
    this.saveQueue = this.saveQueue.then(async () => {
      await fs.mkdir(path.dirname(this.statePath), { recursive: true });
      const temporary = `${this.statePath}.${process.pid}.${randomToken(6)}.tmp`;
      await fs.writeFile(temporary, serialized, { encoding: "utf8", mode: 0o600 });
      await fs.rename(temporary, this.statePath);
      await fs.chmod(this.statePath, 0o600).catch(() => {});
    });
    await this.saveQueue;
  }

  async cleanup() {
    const now = Date.now();
    let changed = false;
    for (const collection of ["codes", "accessTokens", "refreshTokens"]) {
      for (const [key, value] of Object.entries(this.state[collection])) {
        if (!value.expiresAtMs || value.expiresAtMs <= now) {
          delete this.state[collection][key];
          changed = true;
        }
      }
    }
    for (const [key, value] of this.pendingAuthorizations.entries()) {
      if (value.expiresAtMs <= now) this.pendingAuthorizations.delete(key);
    }
    if (changed) await this.save();
  }

  validateAuthorization(client, params) {
    if (!client.redirect_uris.includes(params.redirectUri)) {
      throw new InvalidRequestError("Unregistered redirect_uri");
    }
    const requestedScopes =
      params.scopes?.length > 0 ? params.scopes : [this.supportedScopes[0]];
    const unsupported = requestedScopes.filter(
      (scope) => !this.supportedScopes.includes(scope),
    );
    if (unsupported.length > 0) {
      throw new InvalidRequestError(`Unsupported scope: ${unsupported.join(" ")}`);
    }
    if (params.resource && params.resource.href !== this.resourceUrl) {
      throw new InvalidRequestError("Invalid resource");
    }
    return {
      ...params,
      scopes: requestedScopes,
      resource: this.resourceUrl,
    };
  }

  async issueAuthorizationCode(client, params) {
    const code = randomToken();
    this.state.codes[code] = {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      scopes: params.scopes,
      resource: params.resource,
      expiresAtMs: Date.now() + AUTHORIZATION_CODE_TTL_MS,
    };
    await this.save();
    return redirectWithResult(params.redirectUri, {
      code,
      state: params.state,
    });
  }

  async authorize(client, params, response) {
    await this.cleanup();
    const verifiedParams = this.validateAuthorization(client, params);
    if (this.autoApprove) {
      response.redirect(await this.issueAuthorizationCode(client, verifiedParams));
      return;
    }

    const pendingId = randomToken();
    this.pendingAuthorizations.set(pendingId, {
      client,
      params: verifiedParams,
      expiresAtMs: Date.now() + AUTHORIZATION_CODE_TTL_MS,
    });
    const clientName = client.client_name || client.client_id;
    response
      .set({
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
      })
      .status(200)
      .type("html")
      .send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Authorize competitor promotion audit</title>
    <style>
      body { font-family: system-ui, sans-serif; margin: 0; background: #f3f6f8; color: #172b3a; }
      main { max-width: 560px; margin: 8vh auto; background: white; padding: 32px; border-radius: 16px; box-shadow: 0 12px 40px #16324f22; }
      h1 { margin-top: 0; }
      code { background: #edf3f6; padding: 2px 6px; border-radius: 5px; }
      input { box-sizing: border-box; width: 100%; padding: 12px; margin: 8px 0 18px; }
      button { border: 0; border-radius: 8px; padding: 12px 18px; cursor: pointer; }
      .approve { background: #1f6e8c; color: white; }
      .deny { background: #e6eaed; color: #172b3a; margin-left: 8px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Authorize promotion audit tools</h1>
      <p><strong>${escapeHtml(clientName)}</strong> requests access to <code>${escapeHtml(verifiedParams.scopes.join(" "))}</code>.</p>
      <p>The tools can capture public websites and create files inside the configured audit data directory.</p>
      <form method="post" action="/oauth/approve">
        <input type="hidden" name="pending_id" value="${escapeHtml(pendingId)}">
        <label for="password">Deployment password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required>
        <button class="approve" name="decision" value="approve" type="submit">Authorize</button>
        <button class="deny" name="decision" value="deny" type="submit">Deny</button>
      </form>
    </main>
  </body>
</html>`);
  }

  async handleApproval(request, response) {
    await this.cleanup();
    const pendingId = String(request.body?.pending_id || "");
    const pending = this.pendingAuthorizations.get(pendingId);
    if (!pending) {
      response.status(400).send("Authorization request is missing or expired.");
      return;
    }
    if (!secureEqual(request.body?.password || "", this.password)) {
      response.status(401).send("Invalid deployment password.");
      return;
    }
    this.pendingAuthorizations.delete(pendingId);
    if (request.body?.decision !== "approve") {
      response.redirect(
        redirectWithResult(pending.params.redirectUri, {
          state: pending.params.state,
          error: "access_denied",
          errorDescription: "The operator denied access.",
        }),
      );
      return;
    }
    response.redirect(await this.issueAuthorizationCode(pending.client, pending.params));
  }

  async challengeForAuthorizationCode(client, authorizationCode) {
    await this.cleanup();
    const code = this.state.codes[authorizationCode];
    if (!code || code.clientId !== client.client_id) {
      throw new Error("Invalid authorization code");
    }
    return code.codeChallenge;
  }

  async issueTokens({ clientId, scopes, resource }) {
    const accessToken = randomToken();
    const refreshToken = randomToken();
    const now = Date.now();
    this.state.accessTokens[accessToken] = {
      clientId,
      scopes,
      resource,
      expiresAtMs: now + ACCESS_TOKEN_TTL_MS,
    };
    this.state.refreshTokens[refreshToken] = {
      clientId,
      scopes,
      resource,
      expiresAtMs: now + REFRESH_TOKEN_TTL_MS,
    };
    await this.save();
    return {
      access_token: accessToken,
      token_type: "bearer",
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope: scopes.join(" "),
    };
  }

  async exchangeAuthorizationCode(
    client,
    authorizationCode,
    _codeVerifier,
    redirectUri,
    resource,
  ) {
    await this.cleanup();
    const code = this.state.codes[authorizationCode];
    if (!code || code.clientId !== client.client_id) {
      throw new Error("Invalid authorization code");
    }
    if (redirectUri && redirectUri !== code.redirectUri) {
      throw new Error("redirect_uri does not match the authorization request");
    }
    if (resource && resource.href !== code.resource) {
      throw new Error("resource does not match the authorization request");
    }
    delete this.state.codes[authorizationCode];
    await this.save();
    return this.issueTokens(code);
  }

  async exchangeRefreshToken(client, refreshToken, scopes, resource) {
    await this.cleanup();
    const stored = this.state.refreshTokens[refreshToken];
    if (!stored || stored.clientId !== client.client_id) {
      throw new Error("Invalid refresh token");
    }
    if (resource && resource.href !== stored.resource) {
      throw new Error("Invalid resource");
    }
    const nextScopes = scopes?.length ? scopes : stored.scopes;
    if (nextScopes.some((scope) => !stored.scopes.includes(scope))) {
      throw new Error("Requested scope exceeds the original grant");
    }
    delete this.state.refreshTokens[refreshToken];
    await this.save();
    return this.issueTokens({
      clientId: stored.clientId,
      scopes: nextScopes,
      resource: stored.resource,
    });
  }

  async verifyAccessToken(token) {
    await this.cleanup();
    const stored = this.state.accessTokens[token];
    if (!stored) throw new Error("Invalid or expired token");
    return {
      token,
      clientId: stored.clientId,
      scopes: stored.scopes,
      expiresAt: Math.floor(stored.expiresAtMs / 1000),
      resource: new URL(stored.resource),
    };
  }

  async revokeToken(client, request) {
    const access = this.state.accessTokens[request.token];
    const refresh = this.state.refreshTokens[request.token];
    if (access?.clientId === client.client_id) delete this.state.accessTokens[request.token];
    if (refresh?.clientId === client.client_id) delete this.state.refreshTokens[request.token];
    await this.save();
  }
}

export function oauthScope() {
  return DEFAULT_SCOPE;
}
