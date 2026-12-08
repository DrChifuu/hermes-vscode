#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "==> [1/4] Building Rust helper (crates/hermes-vscode-sync)"
if command -v cargo >/dev/null 2>&1; then
  (cd "$ROOT_DIR/crates/hermes-vscode-sync" && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test && cargo build --release)
else
  echo "    cargo not found — skipping optional Rust helper (pure-TS fallback remains active)."
fi

echo "==> [2/4] Typechecking & bundling VS Code extension"
cd "$ROOT_DIR/extension"
npm install
npm run typecheck
npm run build

echo "==> [3/4] Running unit & integration tests"
npx tsc
npm test

echo "==> [4/4] Packaging .vsix"
npx vsce package --no-dependencies
ls -lh "$ROOT_DIR/extension/"*.vsix
