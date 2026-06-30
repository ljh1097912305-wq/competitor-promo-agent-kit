# Security

## Default protections

- HTTP binds to `127.0.0.1` by default.
- A non-loopback bind requires OAuth or `MCP_API_KEY` unless explicitly overridden.
- OAuth uses PKCE, dynamic client registration, short-lived access tokens, rotating refresh tokens, and a single deployment-password consent screen.
- OAuth state is stored with owner-only filesystem permissions under `DATA_DIR/.oauth/`.
- Browser navigation to localhost, private, link-local, and reserved network ranges is blocked by default.
- MCP output paths are confined to `DATA_DIR`.
- Embedded artifact reads are limited to 25 MB.

## Internet-facing deployment

Use TLS through a reverse proxy, enable OAuth, set an `OAUTH_ADMIN_PASSWORD` of at least 16 characters, keep `ALLOW_PRIVATE_NETWORK=0`, restrict network ingress, and mount a dedicated data volume. Do not expose the example Docker Compose service directly; it is intentionally bound to localhost.

The bundled OAuth provider is intended for a single-user or small trusted self-hosted deployment. Use an external identity provider or OAuth gateway when account lifecycle, groups, audit policy, or multi-tenant isolation is required.

Report security issues privately to the repository maintainer rather than opening a public issue.
