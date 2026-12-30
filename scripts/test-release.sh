#!/usr/bin/env bash
# A rehearsal must not fetch, tag, build, publish or call a service.
set -euo pipefail
cd "$(dirname "$0")/.."
blocked() { echo "Unexpected external command" >&2; exit 55; }
npx() { blocked; }
gh() { blocked; }
npm() { blocked; }
git() { [[ "$1" == rev-parse ]] || blocked; command git "$@"; }
export -f gh npx npm git blocked
DRAFT=1 bash scripts/ota-release.sh rehearsal | grep -q 'Dry run. staging'
PROMOTE_GROUP=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee bash scripts/ota-release.sh --dry-run rehearsal | grep -q 'Dry run. production'
