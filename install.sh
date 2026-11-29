#!/bin/sh
# Cription Router installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/Dauwt/cription-router/main/install.sh | sh
#
# Downloads the latest release for this computer, checks it against the published checksums,
# installs it to ~/.local/bin, and sets it up as a background service that starts when you log
# in. No sudo needed. Run it again to update.
#
# Options (after `sh -s --` when piping):
#   --keep-running   Linux: keep running after you log out (always-on machines, servers)
#   --no-open        don't open the web UI when done
#   --version X.Y.Z  install a specific version instead of the latest
#   --dir PATH       install the program somewhere other than ~/.local/bin

set -eu

REPO="Dauwt/cription-router"
INSTALL_DIR="${CRIPTION_ROUTER_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${CRIPTION_ROUTER_VERSION:-}"
KEEP_RUNNING=""
NO_OPEN=""

say() { printf '%s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --keep-running) KEEP_RUNNING="-keep-running" ;;
    --no-open) NO_OPEN="-no-open" ;;
    --version) [ $# -ge 2 ] || fail "--version needs a value"; VERSION="$2"; shift ;;
    --dir) [ $# -ge 2 ] || fail "--dir needs a value"; INSTALL_DIR="$2"; shift ;;
    -h|--help) sed -n '2,16p' "$0" 2>/dev/null || true; exit 0 ;;
    *) fail "unknown option: $1" ;;
  esac
  shift
done

# ---- Which build fits this computer ----------------------------------------------

os=$(uname -s)
case "$os" in
  Linux) os_name=linux ;;
  Darwin) os_name=macos ;;
  FreeBSD) os_name=freebsd ;;
  *) fail "this installer supports macOS and Linux (found $os). On Windows use install.ps1." ;;
esac

arch=$(uname -m)
case "$arch" in
  x86_64|amd64) arch=amd64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) fail "no build for this processor ($arch). Docker images exist for amd64 and arm64." ;;
esac
# An Intel shell on Apple silicon (Rosetta) still gets the native build.
if [ "$os_name" = macos ] && [ "$arch" = amd64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
  arch=arm64
fi

suffix=""
if [ "$os_name" = linux ]; then
  # musl systems (Alpine and similar) need the static build.
  if ls /lib/ld-musl-* >/dev/null 2>&1 || (ldd --version 2>&1 | grep -qi musl); then
    suffix="-static"
  fi
fi
asset="cription-router-${os_name}-${arch}${suffix}.tar.gz"

if [ -n "${CRIPTION_ROUTER_DOWNLOAD_BASE:-}" ]; then
  base="$CRIPTION_ROUTER_DOWNLOAD_BASE"
elif [ -n "$VERSION" ]; then
  base="https://github.com/$REPO/releases/download/v${VERSION#v}"
else
  base="https://github.com/$REPO/releases/latest/download"
fi

# ---- Download and verify ---------------------------------------------------------

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 3 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$1"
  else
    fail "curl or wget is needed to download Cription Router"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    sha256 -q "$1" # FreeBSD
  fi
}

tmp=$(mktemp -d 2>/dev/null || mktemp -d -t cription-router)
trap 'rm -rf "$tmp"' EXIT INT TERM

say "Downloading $asset ..."
download "$base/$asset" "$tmp/$asset" || fail "couldn't download $base/$asset"
download "$base/checksums.txt" "$tmp/checksums.txt" || fail "couldn't download the checksums for this release"

expected=$(grep " $asset\$" "$tmp/checksums.txt" | cut -d' ' -f1 | head -n 1)
[ -n "$expected" ] || fail "$asset isn't listed in checksums.txt"
actual=$(sha256 "$tmp/$asset")
[ "$expected" = "$actual" ] || fail "checksum mismatch for $asset (the download may be damaged); nothing was installed"

tar -xzf "$tmp/$asset" -C "$tmp" cription-router || fail "couldn't unpack $asset"

# ---- Install ---------------------------------------------------------------------

mkdir -p "$INSTALL_DIR"
target="$INSTALL_DIR/cription-router"
updating=""
[ -f "$target" ] && updating=1
# Replace atomically, so a running copy keeps working until the service restarts it.
cp "$tmp/cription-router" "$target.new"
chmod 755 "$target.new"
mv -f "$target.new" "$target"
# macOS: a binary fetched by curl isn't quarantined, but clear the flag in case it was.
if [ "$os_name" = macos ]; then
  xattr -d com.apple.quarantine "$target" 2>/dev/null || true
fi

say "Installed $("$target" version 2>/dev/null || echo cription-router) to $target"

if [ "$os_name" = freebsd ]; then
  say ""
  say "Background services aren't set up automatically on FreeBSD yet. Start it with:"
  say "  $target"
  exit 0
fi

# shellcheck disable=SC2086 # the flags are intentionally word-split (empty when unset)
"$target" service install $KEEP_RUNNING $NO_OPEN || {
  say ""
  say "Cription Router is installed, but it couldn't be set up as a background service."
  say "You can still run it in a terminal with: $target"
  exit 1
}

say ""
if [ -n "$updating" ]; then
  say "Updated. Your accounts and settings are unchanged."
else
  say "Next: open the address above, choose a password, and connect your accounts."
fi

case ":$PATH:" in
  *":$INSTALL_DIR:"*) ;;
  *)
    say ""
    say "To use the cription-router command in new terminals, add this to your shell profile:"
    say "  export PATH=\"$INSTALL_DIR:\$PATH\""
    ;;
esac
