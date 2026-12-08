#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VSIX="$(ls -1t "$ROOT_DIR"/extension/hermes-vscode-*.vsix 2>/dev/null | head -n 1 || true)"

if [[ -z "$VSIX" ]]; then
  echo "No .vsix found; building from source..."
  "$ROOT_DIR/scripts/build-all.sh"
  VSIX="$(ls -1t "$ROOT_DIR"/extension/hermes-vscode-*.vsix | head -n 1)"
fi

if ! command -v code >/dev/null 2>&1; then
  echo "Error: 'code' CLI not found in PATH. Open VS Code -> Command Palette -> 'Shell Command: Install code command in PATH'." >&2
  exit 1
fi

echo "Installing $VSIX into VS Code..."
code --install-extension "$VSIX" --force

if [[ -x "$ROOT_DIR/crates/hermes-vscode-sync/target/release/hermes-vscode-sync" ]]; then
  mkdir -p "$HOME/.local/bin"
  cp "$ROOT_DIR/crates/hermes-vscode-sync/target/release/hermes-vscode-sync" "$HOME/.local/bin/hermes-vscode-sync"
  echo "Installed optional Rust helper to $HOME/.local/bin/hermes-vscode-sync"
fi

echo "Done! Open VS Code and run: 'Hermes: Asistente de Conexión (PC / Notebook)'"
