#!/usr/bin/env bash
# Build and push front, backend, proxy, and mbtiles for linux/amd64 and linux/arm64, then
# copy each Dockerfile's org.opencontainers.image.* labels onto the image index.
# BuildKit attaches an SBOM and a provenance attestation to each platform (#287).
# The caller logs in to ghcr.io. A dirty tree is refused.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"

if [[ $# -ne 1 || -z ${1:-} ]]; then
  echo "usage: tools/scripts/publish-images.sh <tag>" >&2
  exit 1
fi
tag=$1

if [[ -n $(git status --porcelain) ]]; then
  echo "refusing to publish from a dirty tree" >&2
  exit 1
fi

builder=${SITMUN_BUILDER:-sitmun-publish}
if ! docker buildx inspect "$builder" >/dev/null 2>&1; then
  docker buildx create --name "$builder" --driver docker-container >/dev/null
fi

envfile=$(mktemp)
chmod 600 "$envfile"
trap 'rm -f "$envfile"' EXIT
cat > "$envfile" << EOF
SITMUN_VERSION=${tag}
ENVIRONMENT=production
PUBLIC_BASE_PATH=/
SITMUN_USER_SECRET=$(openssl rand -hex 32)
MIDDLEWARE_SECRET=$(openssl rand -hex 32)
SITMUN_MBTILES_JOB_HANDLE_SECRET=$(openssl rand -hex 32)
EOF

export COMPOSE_PARALLEL_LIMIT=1
docker compose --env-file "$envfile" \
  -f compose.yaml -f .github/docker/compose.publish.yaml \
  --profile mbtiles build --builder "$builder" --push \
  --sbom=true --provenance=mode=max \
  front backend proxy mbtiles

for name in front backend proxy mbtiles; do
  image="ghcr.io/sitmun/${name}:${tag}"
  annotations=()
  while IFS= read -r annotation; do
    annotations+=(--annotation "$annotation")
  done < <(tools/scripts/image-index-annotations.sh "docker/${name}/Dockerfile")
  docker buildx imagetools create --builder "$builder" "${annotations[@]}" --tag "$image" "$image"

  inspect=$(docker buildx imagetools inspect "$image")
  printf '%s\n' "$inspect"
  printf '%s\n' "$inspect" | grep -q 'linux/amd64' || {
    echo "missing linux/amd64: $name" >&2
    exit 1
  }
  printf '%s\n' "$inspect" | grep -q 'linux/arm64' || {
    echo "missing linux/arm64: $name" >&2
    exit 1
  }
  docker buildx imagetools inspect "$image" --raw | grep -q '"org.opencontainers.image.description"' || {
    echo "missing index description: $name" >&2
    exit 1
  }
  for attestation in SBOM Provenance; do
    docker buildx imagetools inspect "$image" --format "{{json .${attestation}}}" \
      | jq -e 'has("linux/amd64") and has("linux/arm64")' >/dev/null || {
      echo "missing ${attestation}: $name" >&2
      exit 1
    }
  done
done
