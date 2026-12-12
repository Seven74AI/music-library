#!/usr/bin/env bash
# Bundle size report for CI — advisory only, never fails the build on size.
# Bundle size is a signal to diagnose, not a gate.
#
# The baseline is not stored in the repo. CI builds the PR head and `main` in
# the same job, measures each build with `measure`, and passes both numbers to
# `compare`.
#
# Usage:
#   bash scripts/check-bundle-size.sh measure
#     Prints the total gzip size, in whole KB, of the client JS in
#     build/client/assets to stdout (details go to stderr).
#     Exits 1 when there is no build to measure.
#
#   bash scripts/check-bundle-size.sh compare <head_kb> <main_kb> [warn_kb] [error_kb]
#     Prints the report. Warns when head_kb is over main_kb, over warn_kb
#     (default 600) or over error_kb (default 800). Pass an empty main_kb when
#     there is no baseline; the delta is then skipped. Always exits 0 for valid
#     arguments, whatever the sizes are.

set -euo pipefail
shopt -s nullglob

CLIENT_ASSETS="build/client/assets"

usage() {
  echo "Usage: $0 measure" >&2
  echo "       $0 compare <head_kb> <main_kb> [warn_kb] [error_kb]" >&2
  exit 1
}

require_kb() {
  if ! [[ "$2" =~ ^[0-9]+$ ]]; then
    echo "::error::$1 must be a whole number of KB, got '$2'."
    exit 1
  fi
}

measure() {
  if [ ! -d "$CLIENT_ASSETS" ]; then
    echo "::error::Client assets directory not found. Run 'npm run build' first."
    exit 1
  fi

  local files=("$CLIENT_ASSETS"/*.js)
  if [ "${#files[@]}" -eq 0 ]; then
    echo "::error::No JS files in $CLIENT_ASSETS. Run 'npm run build' first."
    exit 1
  fi

  local total_gzip=0 size f
  for f in "${files[@]}"; do
    size=$(gzip -c "$f" | wc -c)
    total_gzip=$((total_gzip + size))
  done

  local raw_size
  raw_size=$(du -sb "$CLIENT_ASSETS" | awk '{print $1}')

  {
    echo "📦 Bundle measurement"
    echo "  Chunks:              ${#files[@]}"
    echo "  Client assets (all): $((raw_size / 1024))KB"
    echo "  JS gzip size:        $((total_gzip / 1024))KB"
  } >&2

  echo $((total_gzip / 1024))
}

compare() {
  [ "$#" -ge 2 ] && [ "$#" -le 4 ] || usage

  local head_kb="$1" main_kb="$2" warn_kb="${3:-600}" error_kb="${4:-800}"
  require_kb "head_kb" "$head_kb"
  [ -z "$main_kb" ] || require_kb "main_kb" "$main_kb"
  require_kb "warn_kb" "$warn_kb"
  require_kb "error_kb" "$error_kb"

  echo "📦 Bundle size report"
  echo "  JS gzip size: ${head_kb}KB"
  echo "  Warn limit:   ${warn_kb}KB"
  echo "  Error limit:  ${error_kb}KB"

  if [ -z "$main_kb" ]; then
    echo "  Baseline:     not measured, delta skipped"
  else
    local delta_kb=$((head_kb - main_kb))
    echo "  Baseline:     ${main_kb}KB (main)"
    echo "  Delta:        ${delta_kb}KB"
    if [ "$delta_kb" -gt 0 ]; then
      echo "::warning::Bundle gzip size ${head_kb}KB is ${delta_kb}KB over main (${main_kb}KB). Diagnose the growth."
    fi
  fi

  if [ "$head_kb" -gt "$error_kb" ]; then
    echo "::warning::Bundle gzip size ${head_kb}KB exceeds ${error_kb}KB. Diagnose the growth."
  elif [ "$head_kb" -gt "$warn_kb" ]; then
    echo "::warning::Bundle gzip size ${head_kb}KB exceeds warning limit of ${warn_kb}KB"
  else
    echo "✅ Bundle size ${head_kb}KB is within budget (${warn_kb}KB)"
  fi

  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "bundle_size_kb=$head_kb" >> "$GITHUB_OUTPUT"
  fi
}

case "${1:-}" in
  measure)
    [ "$#" -eq 1 ] || usage
    measure
    ;;
  compare)
    shift
    compare "$@"
    ;;
  *)
    usage
    ;;
esac

exit 0
