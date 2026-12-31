#!/usr/bin/env bash
set -euo pipefail

# Rebuild and sync the RV64GC Linux 6.18 + WASM2WASM JIT bundle from ../go-riscv into public/vm/.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RISCV_DIR="${GO_RISCV_DIR:-$ROOT_DIR/../go-riscv}"
OUT_DIR="$ROOT_DIR/public/vm"

mkdir -p "$OUT_DIR"
TMP_TS_NET="$(mktemp "${TMPDIR:-/tmp}/ts-net.XXXXXX")"
trap 'rm -f "$TMP_TS_NET"' EXIT

echo "==> Building web-bundle via Nix in $RISCV_DIR..."
(
  cd "$RISCV_DIR"
  SERIOUS_MODE_NO_FUNNY_BUSINESS=1 nix build "path:$PWD#web-bundle" -o result-web
  echo "==> Compiling go-riscv.wasm (RV64GC + WASM2WASM JIT + VirtIO-FS + VirtIO-Net)..."
  GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$OUT_DIR/go-riscv.wasm" ./cmd/riscv-wasm
  echo "==> Compiling opt-in ts-net.zbin (Tailscale WireGuard/DERP WASM bridge)..."
  (
    cd "$RISCV_DIR/cmd/ts-net-wasm"
    GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$TMP_TS_NET" .
    gzip -9 -c "$TMP_TS_NET" > "$OUT_DIR/ts-net.zbin"
  )
)

install -m 0644 "$RISCV_DIR/result-web/fw_dynamic.bin" "$OUT_DIR/fw_dynamic.bin"
install -m 0644 "$RISCV_DIR/result-web/Image.gz" "$OUT_DIR/linux.zbin"
install -m 0644 "$RISCV_DIR/result-web/web-initramfs.cpio.gz" "$OUT_DIR/initramfs.zbin"

echo "==> Synced VM bundle into $OUT_DIR:"
ls -lh "$OUT_DIR"
