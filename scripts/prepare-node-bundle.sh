#!/usr/bin/env bash
set -euo pipefail

SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REF="$(git -C "$SOURCE_DIR" rev-parse HEAD)"
test "$(git -C "$SOURCE_DIR" status --porcelain)" = "" || {
  echo "Source checkout must be clean before building a node bundle." >&2; exit 1;
}
test "$REF" = "$(git -C "$SOURCE_DIR" rev-parse origin/main)" || {
  echo "Checkout the deployed main commit before preparing a bundle." >&2; exit 1;
}
DEST="${HOAXCONNECT_NODE_BUNDLE_DIR:-/var/lib/hoaxconnect/node-bundles}"
mkdir -p "$DEST"
chmod 755 "$DEST"
WORK="$(mktemp -d "$DEST/.prepare.XXXXXXXX")"
trap 'rm -rf "$WORK"' EXIT
docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim \
  -t "hoaxconnect-vpn-agent:$REF" "$SOURCE_DIR/vpn-agent"
docker save -o "$WORK/image.tar" "hoaxconnect-vpn-agent:$REF"
cp "$SOURCE_DIR/deploy/vpn-node.bundle.compose.yml" "$WORK/vpn-node.bundle.compose.yml"
tar -C "$WORK" -czf "$WORK/bundle.tar.gz" image.tar vpn-node.bundle.compose.yml
mv "$WORK/bundle.tar.gz" "$DEST/$REF.tar.gz"
chmod 644 "$DEST/$REF.tar.gz"
sha256sum "$DEST/$REF.tar.gz" >"$DEST/$REF.tar.gz.sha256"
chmod 644 "$DEST/$REF.tar.gz.sha256"
echo "Prepared node bundle for $REF at $DEST/$REF.tar.gz"
