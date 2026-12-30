#!/usr/bin/env bash
set -euo pipefail
sha=${1:?missing commit}
result=$(gh run list --workflow device-test.yml --commit "$sha" --limit 1 --json conclusion --jq '.[0].conclusion')
if [[ "$result" != success ]]; then
  echo "Run Device test successfully on $sha before publishing." >&2
  exit 1
fi
