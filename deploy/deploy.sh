#!/usr/bin/env bash
# Puts one release online: ./deploy.sh <tag>
# If it does not become healthy, the release that ran before comes back.
set -euo pipefail
cd "$(dirname "$0")"

new="${1:?usage: deploy.sh <tag>}"
old="$(cat .release 2>/dev/null || true)"

start() { TAG="$1" docker compose up -d --remove-orphans --wait --wait-timeout 120; }

if [ "${SKIP_PULL:-}" != 1 ]; then
  TAG="$new" docker compose pull --quiet api web
fi

# Once, before the new version serves anyone. A failure stops here and leaves
# the running release alone.
echo "Applying migrations"
TAG="$new" docker compose run --rm --no-deps -T api node --import tsx db/migrate.ts

echo "Starting $new"
if start "$new"; then
  echo "$new" > .release
  # Keep this release and the one before it; touch no other image on the VM.
  docker images --format '{{.Repository}}:{{.Tag}}' \
    | grep -E "^${IMAGE_PREFIX:-ghcr.io/.*/ju-meal-management}/(api|web):" \
    | grep -vE ":(${new}|${old:-$new})$" \
    | xargs -r docker rmi > /dev/null || true
  echo "Release $new is online"
  exit 0
fi

echo "Release $new is not healthy" >&2
TAG="$new" docker compose logs --tail 50 api web >&2 || true
if [ -n "$old" ]; then
  echo "Going back to $old" >&2
  start "$old"
fi
exit 1
