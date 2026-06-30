#!/usr/bin/env bash

set -euo pipefail

VERSION="${PROMO_AUDIT_VERSION:-0.3.0}"
REPOSITORY="${PROMO_AUDIT_REPOSITORY:-ljh1097912305-wq/competitor-promo-agent-kit}"
INSTALL_HOME="${PROMO_AUDIT_HOME:-$HOME/.local/share/competitor-promo-agent-kit}"
APP_DIR="$INSTALL_HOME/app"
DATA_DIR="$INSTALL_HOME/data"
TARGET="${1:-}"

usage() {
  cat <<'EOF'
Usage:
  install.sh codex
  install.sh claude-code
  install.sh openclaw

This installer downloads the runtime package, installs Playwright Chromium,
installs the Agent Skill, and configures a local stdio MCP server.
EOF
}

case "$TARGET" in
  codex|claude-code|openclaw)
    ;;
  claude)
    TARGET="claude-code"
    ;;
  -h|--help)
    usage
    exit 0
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac

say() {
  printf '\n==> %s\n' "$*"
}

fail() {
  printf '\nError: %s\n' "$*" >&2
  exit 1
}

download() {
  local url="$1"
  local destination="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 3 --connect-timeout 20 "$url" -o "$destination"
  elif command -v wget >/dev/null 2>&1; then
    wget -q --tries=3 --timeout=20 "$url" -O "$destination"
  else
    fail "curl or wget is required."
  fi
}

sha256_file() {
  local filename="$1"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$filename" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$filename" | awk '{print $1}'
  else
    fail "shasum or sha256sum is required to verify downloads."
  fi
}

node_major() {
  "$1" -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || printf '0'
}

install_portable_node() {
  local system
  local machine
  local platform
  local architecture
  local checksums
  local archive_name
  local archive
  local expected
  local actual
  local runtime_dir="$INSTALL_HOME/runtime"

  system="$(uname -s)"
  machine="$(uname -m)"
  case "$system" in
    Darwin) platform="darwin" ;;
    Linux) platform="linux" ;;
    *) fail "Automatic Node.js installation supports macOS and Linux only." ;;
  esac
  case "$machine" in
    x86_64|amd64) architecture="x64" ;;
    arm64|aarch64) architecture="arm64" ;;
    *) fail "Unsupported CPU architecture: $machine" ;;
  esac

  mkdir -p "$runtime_dir"
  checksums="$TEMP_DIR/node-shasums.txt"
  download "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt" "$checksums"
  archive_name="$(
    awk -v suffix="${platform}-${architecture}.tar.gz" \
      '$2 ~ ("-" suffix "$") { print $2; exit }' "$checksums"
  )"
  [ -n "$archive_name" ] || fail "Could not find a Node.js 22 build for ${platform}-${architecture}."
  archive="$TEMP_DIR/$archive_name"
  expected="$(awk -v name="$archive_name" '$2 == name { print $1; exit }' "$checksums")"

  say "Installing a private Node.js 22 runtime"
  download "https://nodejs.org/dist/latest-v22.x/$archive_name" "$archive"
  actual="$(sha256_file "$archive")"
  [ "$actual" = "$expected" ] || fail "Node.js checksum verification failed."

  rm -rf "$runtime_dir/node" "$TEMP_DIR/node-extract"
  mkdir -p "$TEMP_DIR/node-extract"
  tar -xzf "$archive" -C "$TEMP_DIR/node-extract"
  mv "$TEMP_DIR/node-extract/${archive_name%.tar.gz}" "$runtime_dir/node"
  NODE_BIN="$runtime_dir/node/bin/node"
  NPM_BIN="$runtime_dir/node/bin/npm"
  export PATH="$runtime_dir/node/bin:$PATH"
}

TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/promo-audit-install.XXXXXX")"
trap 'rm -rf "$TEMP_DIR"' EXIT
mkdir -p "$INSTALL_HOME" "$DATA_DIR"

if [ -n "${PROMO_AUDIT_NODE_BIN:-}" ]; then
  NODE_BIN="$PROMO_AUDIT_NODE_BIN"
elif command -v node >/dev/null 2>&1 && [ "$(node_major "$(command -v node)")" -ge 22 ]; then
  NODE_BIN="$(command -v node)"
else
  existing_node="$INSTALL_HOME/runtime/node/bin/node"
  if [ -x "$existing_node" ] && [ "$(node_major "$existing_node")" -ge 22 ]; then
    NODE_BIN="$existing_node"
    export PATH="$(dirname "$existing_node"):$PATH"
  else
    install_portable_node
  fi
fi

[ "$(node_major "$NODE_BIN")" -ge 22 ] || fail "Node.js 22 or newer is required."

if [ -z "${NPM_BIN:-}" ]; then
  node_directory="$(dirname "$NODE_BIN")"
  if [ -x "$node_directory/npm" ]; then
    NPM_BIN="$node_directory/npm"
    export PATH="$node_directory:$PATH"
  elif command -v npm >/dev/null 2>&1; then
    NPM_BIN="$(command -v npm)"
  elif [ "${PROMO_AUDIT_SKIP_DEPENDENCIES:-0}" != "1" ]; then
    fail "npm was not found next to Node.js or on PATH."
  fi
fi

PACKAGE_NAME="competitor-promo-agent-kit-${VERSION}.tgz"
PACKAGE_ARCHIVE="$TEMP_DIR/$PACKAGE_NAME"
RELEASE_BASE="https://github.com/${REPOSITORY}/releases/download/v${VERSION}"

if [ -n "${PROMO_AUDIT_PACKAGE_FILE:-}" ]; then
  cp "$PROMO_AUDIT_PACKAGE_FILE" "$PACKAGE_ARCHIVE"
else
  say "Downloading competitor-promo-agent-kit v${VERSION}"
  download "$RELEASE_BASE/$PACKAGE_NAME" "$PACKAGE_ARCHIVE"
  CHECKSUMS_FILE="$TEMP_DIR/checksums.txt"
  download "$RELEASE_BASE/checksums.txt" "$CHECKSUMS_FILE"
  expected_package_sha="$(
    awk -v name="$PACKAGE_NAME" '$2 == name { print $1; exit }' "$CHECKSUMS_FILE"
  )"
  [ -n "$expected_package_sha" ] || fail "Release checksum is missing for $PACKAGE_NAME."
  actual_package_sha="$(sha256_file "$PACKAGE_ARCHIVE")"
  [ "$actual_package_sha" = "$expected_package_sha" ] || fail "Package checksum verification failed."
fi

say "Installing the toolkit"
mkdir -p "$TEMP_DIR/package"
tar -xzf "$PACKAGE_ARCHIVE" -C "$TEMP_DIR/package"
PACKAGE_ROOT="$TEMP_DIR/package/package"
[ -f "$PACKAGE_ROOT/package.json" ] || fail "The downloaded package has an unexpected layout."
rm -rf "$APP_DIR.next"
mkdir -p "$APP_DIR.next"
cp -R "$PACKAGE_ROOT/." "$APP_DIR.next/"
rm -rf "$APP_DIR"
mv "$APP_DIR.next" "$APP_DIR"

if [ "${PROMO_AUDIT_SKIP_DEPENDENCIES:-0}" != "1" ]; then
  say "Installing runtime dependencies"
  (
    cd "$APP_DIR"
    "$NPM_BIN" install --omit=dev --no-audit --no-fund
  )
fi

if [ "${PROMO_AUDIT_SKIP_BROWSER:-0}" != "1" ]; then
  PLAYWRIGHT_CLI="$APP_DIR/node_modules/playwright/cli.js"
  [ -f "$PLAYWRIGHT_CLI" ] || fail "Playwright was not installed correctly."
  say "Installing Chromium"
  if [ "$(uname -s)" = "Linux" ]; then
    "$NODE_BIN" "$PLAYWRIGHT_CLI" install --with-deps chromium
  else
    "$NODE_BIN" "$PLAYWRIGHT_CLI" install chromium
  fi
fi

say "Installing the Skill and configuring ${TARGET}"
"$NODE_BIN" "$APP_DIR/bin/promo-audit.mjs" setup \
  --target "$TARGET" \
  --data-dir "$DATA_DIR"

cat <<EOF

Installation complete.

Agent: $TARGET
Toolkit: $APP_DIR
Data: $DATA_DIR

Restart the Agent or open a new session, then ask it to run a competitor promotion audit.
EOF
