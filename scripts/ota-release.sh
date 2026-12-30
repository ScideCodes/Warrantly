#!/usr/bin/env bash
# Stage a JS update or promote the reviewed staging group for the same commit.
set -euo pipefail
cd "$(dirname "$0")/.."
dry=${DRAFT:-0}
if [[ ${1:-} == --dry-run ]]; then dry=1; shift; fi
msg=${1:?usage: scripts/ota-release.sh [--dry-run] "what changed" [apk]}
apk=${2:-}
source_group=${PROMOTE_GROUP:-}
channel=staging
if [[ -n "$source_group" ]]; then
  [[ "$source_group" =~ ^[a-fA-F0-9-]{36}$ ]] || { echo "Invalid update group" >&2; exit 1; }
  channel=production
fi
version=$(node -p "require('./app.json').expo.version")
sha=$(git rev-parse HEAD)
if [[ "$dry" == 1 ]]; then
  printf 'Dry run. %s %s at %s. %s\n' "$channel" "$version" "$sha" "$msg"
  exit 0
fi
[[ "$dry" == 0 && ${EXPO_PUBLIC_GMAIL_IMPORT:-0} != 1 ]]
[[ -z "$apk" || -f "$apk" ]]
if [[ -n "$(git status --porcelain --untracked-files=normal)" ]]; then
  echo "Commit changes before publishing." >&2; exit 1
fi
git fetch -q origin
[[ -n "$(git branch -r --contains "$sha" --list 'origin/*')" ]]
npm test
npm run test:recovery
npm run lint
npm run typecheck
if [[ "$channel" == production ]]; then
  bash scripts/check-device.sh "$sha"
  # The staging record binds the tested group to the commit and runtime.
  stage="ota/staging/$version/$source_group"
  [[ "$(git ls-remote origin "refs/tags/$stage" | cut -f1)" == "$sha" ]]
  out=$(npx eas-cli@latest update:republish --group "$source_group" --destination-channel production \
    --platform android --non-interactive --json --message "$msg")
else
  out=$(npx eas-cli@latest update --channel staging --environment production --platform android \
    --non-interactive --json --message "$msg")
fi
group=$(printf '%s' "$out" | node -e "const v=JSON.parse(require('fs').readFileSync(0,'utf8'));process.stdout.write((v[0]??v).group)")
[[ "$group" =~ ^[a-fA-F0-9-]{36}$ ]]
tag="ota/$channel/$version/$group"
args=(--target "$sha" --title "Warrantly $version ($channel)" --prerelease --latest=false)
if [[ -n "$apk" ]]; then args+=("$apk#Warrantly-$version.apk"); fi
printf '%s\n\nRuntime %s\nCommit %s\nUpdate group %s\n' "$msg" "$version" "$sha" "$group" |
  gh release create "$tag" "${args[@]}" --notes-file -
