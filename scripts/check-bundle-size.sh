#!/usr/bin/env bash
# Bundle size report for CI — advisory only, never fails the build
# Measures gzip size of client JS assets
# Warns at BUNDLE_WARN_KB (default 600) and at BUNDLE_ERROR_KB (default 800),
# and on any growth over the checked-in baseline in scripts/bundle-baseline.kb.
# Bundle size is a signal to diagnose, not a gate.
#
# Usage: bash scripts/check-bundle-size.sh [warn_kb] [error_kb]

set -euo pipefail
shopt -s nullglob

WARN_KB="${1:-600}"
ERROR_KB="${2:-800}"
CLIENT_ASSETS="build/client/assets"
BASELINE_FILE="$(dirname "${BASH_SOURCE[0]}")/bundle-baseline.kb"

if [ ! -d "$CLIENT_ASSETS" ]; then
  echo "::error::Client assets directory not found. Run 'npm run build' first."
  exit 1
fi

# A missing or malformed baseline fails the check; skipping it would turn the
# growth warning off without anyone noticing.
if [ ! -f "$BASELINE_FILE" ]; then
  echo "::error::Bundle baseline file $BASELINE_FILE not found."
  exit 1
fi
BASELINE_KB=$(tr -d '[:space:]' < "$BASELINE_FILE")
if ! [[ "$BASELINE_KB" =~ ^[0-9]+$ ]]; then
  echo "::error::Bundle baseline file $BASELINE_FILE must contain a single integer (gzip KB)."
  exit 1
fi

# Measure total gzip size of all JS files in client assets
TOTAL_GZIP=0
for f in "$CLIENT_ASSETS"/*.js; do
  size=$(gzip -c "$f" | wc -c)
  TOTAL_GZIP=$((TOTAL_GZIP + size))
done
TOTAL_KB=$((TOTAL_GZIP / 1024))
DELTA_KB=$((TOTAL_KB - BASELINE_KB))

# Count chunks
CHUNK_COUNT=$(find "$CLIENT_ASSETS" -name "*.js" | wc -l)

# Get raw size for reference
RAW_SIZE=$(du -sb "$CLIENT_ASSETS" | awk '{print $1}')
RAW_KB=$((RAW_SIZE / 1024))

echo "📦 Bundle size report"
echo "  Chunks:       $CHUNK_COUNT"
echo "  Client assets (all): ${RAW_KB}KB"
echo "  JS gzip size: ${TOTAL_KB}KB"
echo "  Warn limit:   ${WARN_KB}KB"
echo "  Error limit:  ${ERROR_KB}KB"
echo "  Baseline:     ${BASELINE_KB}KB"
echo "  Delta:        ${DELTA_KB}KB"

if [ "$DELTA_KB" -gt 0 ]; then
  echo "::warning::Bundle gzip size ${TOTAL_KB}KB is ${DELTA_KB}KB over the ${BASELINE_KB}KB baseline. Diagnose the growth, or raise scripts/bundle-baseline.kb if it is intended."
fi

if [ "$TOTAL_KB" -gt "$ERROR_KB" ]; then
  echo "::warning::Bundle gzip size ${TOTAL_KB}KB exceeds ${ERROR_KB}KB. Diagnose the growth."
elif [ "$TOTAL_KB" -gt "$WARN_KB" ]; then
  echo "::warning::Bundle gzip size ${TOTAL_KB}KB exceeds warning limit of ${WARN_KB}KB"
else
  echo "✅ Bundle size ${TOTAL_KB}KB is within budget (${ERROR_KB}KB)"
fi

[ -n "${GITHUB_OUTPUT:-}" ] && echo "bundle_size_kb=$TOTAL_KB" >> "$GITHUB_OUTPUT"
exit 0
