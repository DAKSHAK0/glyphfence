#!/usr/bin/env bash
set -euo pipefail
if [[ -z "${CASE_FILE:-}" || -z "${REPORT_DIR:-}" ]]; then
  echo "Expected config and out paths" >&2
  exit 2
fi
args=("--reporter=${GLYPHFENCE_REPORTER:-text}" "--config=$CASE_FILE" "--out=$REPORT_DIR")
if [[ -n "${CSS_FILE:-}" ]]; then
  args+=("--css=$CSS_FILE")
fi
if [[ -n "${GLYPHFENCE_WIDTHS:-}" ]]; then
  args+=("--widths=$GLYPHFENCE_WIDTHS")
fi
exec node "$TOOL_DIR/check.mjs" "${args[@]}"
