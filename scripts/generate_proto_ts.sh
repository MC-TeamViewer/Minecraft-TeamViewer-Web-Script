#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUF_BIN_RAW="${BUF_BIN:-buf}"
PROTO_DIR="$ROOT_DIR/third_party/TeamViewRelay-Protocol/proto"
TEMPLATE_FILE="$ROOT_DIR/buf.gen.yaml"
OUT_DIR="$ROOT_DIR/src/network/proto"

if [[ "$BUF_BIN_RAW" == */* ]]; then
  BUF_BIN="$BUF_BIN_RAW"
else
  BUF_BIN="$(command -v "$BUF_BIN_RAW" 2>/dev/null || true)"
fi

if [[ -z "${BUF_BIN:-}" || ! -f "$BUF_BIN" || ! -x "$BUF_BIN" ]]; then
  echo "buf binary not found: ${BUF_BIN_RAW}" >&2
  echo "install buf in PATH or set BUF_BIN to an executable file." >&2
  exit 1
fi

if [[ ! -d "$PROTO_DIR" ]]; then
  echo "shared proto dir not found at $PROTO_DIR" >&2
  exit 1
fi

mkdir -p "$OUT_DIR/teamviewer"
STAGING_ROOT="$(mktemp -d "$ROOT_DIR/.proto-generate.XXXXXX")"
STAGED_DIR="$STAGING_ROOT/src/network/proto/teamviewer/v1"
STAGED_DOOR_DIR="$STAGING_ROOT/src/network/proto/teamviewer/door/v1"
TARGET_DIR="$OUT_DIR/teamviewer/v1"
TARGET_DOOR_DIR="$OUT_DIR/teamviewer/door/v1"
BACKUP_DIR="$OUT_DIR/teamviewer/.v1.backup.$$"
BACKUP_DOOR_DIR="$OUT_DIR/teamviewer/.door-v1.backup.$$"

cleanup() {
  rm -rf "$STAGING_ROOT"
  if [[ -d "$BACKUP_DIR" ]]; then
    if [[ ! -e "$TARGET_DIR" ]]; then
      mv "$BACKUP_DIR" "$TARGET_DIR"
    else
      rm -rf "$BACKUP_DIR"
    fi
  fi
  if [[ -d "$BACKUP_DOOR_DIR" ]]; then
    if [[ ! -e "$TARGET_DOOR_DIR" ]]; then
      mv "$BACKUP_DOOR_DIR" "$TARGET_DOOR_DIR"
    else
      rm -rf "$BACKUP_DOOR_DIR"
    fi
  fi
}
trap cleanup EXIT

(
  cd "$STAGING_ROOT"
  "$BUF_BIN" generate "$PROTO_DIR" --template "$TEMPLATE_FILE"
)

if [[ ! -f "$STAGED_DIR/teamviewer_pb.ts" ]]; then
  echo "generated protobuf file not found: $STAGED_DIR/teamviewer_pb.ts" >&2
  exit 1
fi

if [[ ! -f "$STAGED_DOOR_DIR/door_pb.ts" ]]; then
  echo "generated protobuf file not found: $STAGED_DOOR_DIR/door_pb.ts" >&2
  exit 1
fi

if [[ -e "$TARGET_DIR" ]]; then
  mv "$TARGET_DIR" "$BACKUP_DIR"
fi
if [[ -e "$TARGET_DOOR_DIR" ]]; then
  mv "$TARGET_DOOR_DIR" "$BACKUP_DOOR_DIR"
fi
# mv 目录到已存在的非空目录会变成"塞进去"(dst/v1),必须先挪走目标
mkdir -p "$(dirname "$TARGET_DOOR_DIR")"
mv "$STAGED_DIR" "$TARGET_DIR"
mv "$STAGED_DOOR_DIR" "$TARGET_DOOR_DIR"
