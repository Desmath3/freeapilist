#!/usr/bin/env bash
set -euo pipefail

repo="repos/$GITHUB_REPOSITORY"
previous="$RUNNER_TEMP/previous"
mkdir -p "$previous"

# Artifact names are not unique to a workflow. Check the producing run before
# downloading, including when a deployment uses a detached revision.
candidates=$(gh api --paginate "$repo/actions/artifacts?name=indexnow-state&per_page=100" |
  jq -esr '
    if length == 0 then error("Missing artifacts response") else
      [.[] | .artifacts[] | select(.name == "indexnow-state" and .expired == false)]
      | sort_by(.created_at, .id) | reverse
      | map([.id, .workflow_run.id] | @tsv) | join("\n")
    end')

while read -r artifact run; do
  [[ -n "$artifact" ]] || break
  [[ "$artifact" =~ ^[0-9]+$ && "$run" =~ ^[0-9]+$ ]] || exit 1
  trusted=$(gh api "$repo/actions/runs/$run" | jq -er --arg repo "$GITHUB_REPOSITORY" '
    if .repository.full_name == $repo and .head_repository.full_name == $repo and
       .path == ".github/workflows/release.yml" and
       (.event == "deployment_status" or (.event == "workflow_dispatch" and .head_branch == "main"))
    then "yes" else "no" end')
  [[ "$trusted" == yes ]] || continue

  gh api "$repo/actions/artifacts/$artifact/zip" > "$RUNNER_TEMP/indexnow.zip"
  unzip -p "$RUNNER_TEMP/indexnow.zip" pages.json > "$previous/pages.tmp"
  jq -e 'type == "object" and length > 0' "$previous/pages.tmp" >/dev/null
  mv "$previous/pages.tmp" "$previous/pages.json"
  break
done <<< "$candidates"

# A newer revision may have landed during the build or while restoring state.
head=$(git rev-parse HEAD)
main=$(gh api "$repo/commits/main" | jq -er '.sha')
if [[ "$head" == "$main" ]]; then
  echo "current=true" >> "$GITHUB_OUTPUT"
else
  echo "A newer main revision is available. Skipping IndexNow."
fi
