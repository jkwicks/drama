#!/usr/bin/env bash
# Install (or reinstall) the launchd agents for this repo.
#
# Usage:
#   scripts/launchd/install.sh [backup|server|all]   # default: all
#   scripts/launchd/install.sh uninstall [backup|server|all]
#
# Renders scripts/launchd/com.drama.<name>.plist (filling in __REPO_DIR__ and
# __NODE__) into ~/Library/LaunchAgents and (re)loads it with launchctl.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
AGENTS_DIR="$HOME/Library/LaunchAgents"
DOMAIN="gui/$(id -u)"

names() {
  case "${1:-all}" in
    all) echo "backup server" ;;
    backup|server) echo "$1" ;;
    *) echo "Unknown agent '$1' (use backup|server|all)" >&2; exit 1 ;;
  esac
}

node_bin() {
  local node
  node="$(command -v node || true)"
  [ -n "$node" ] || { echo "node not found on PATH" >&2; exit 1; }
  echo "$node"
}

# bootout is asynchronous; bootstrapping before the old job is gone fails
# with "Bootstrap failed: 5: Input/output error". Wait up to 10 s.
unload() {
  local label="$1"
  launchctl bootout "$DOMAIN/$label" 2>/dev/null || return 0
  for _ in $(seq 1 20); do
    launchctl print "$DOMAIN/$label" >/dev/null 2>&1 || return 0
    sleep 0.5
  done
  echo "Timed out waiting for $label to unload" >&2
  return 1
}

install_one() {
  local name="$1" label="com.drama.$1"
  local src="$REPO_DIR/scripts/launchd/$label.plist" dest="$AGENTS_DIR/$label.plist"
  local node; node="$(node_bin)"
  mkdir -p "$AGENTS_DIR" "$REPO_DIR/.run"
  sed -e "s|__REPO_DIR__|$REPO_DIR|g" -e "s|__NODE__|$node|g" -e "s|__NODE_DIR__|$(dirname "$node")|g" "$src" > "$dest"
  plutil -lint "$dest" >/dev/null
  unload "$label"
  launchctl bootstrap "$DOMAIN" "$dest"
  echo "Installed $label -> $dest"
}

uninstall_one() {
  local label="com.drama.$1"
  unload "$label"
  rm -f "$AGENTS_DIR/$label.plist"
  echo "Removed $label"
}

if [ "${1:-}" = "uninstall" ]; then
  for n in $(names "${2:-all}"); do uninstall_one "$n"; done
else
  for n in $(names "${1:-all}"); do install_one "$n"; done
fi
