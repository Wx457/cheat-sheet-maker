#!/usr/bin/env bash
# Production deploy (L-2): base compose + prod overrides (Caddy HTTPS, Qdrant API key, no exposed DB ports).
# Never picks up docker-compose.override.yml (dev ports / hot reload).

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

for f in .env backend/.env; do
  [[ -f "$f" ]] || { echo "Missing $f (see ${f}.example)" >&2; exit 1; }
done
grep -Eq '^CORS_ALLOWED_ORIGINS=.+' backend/.env || grep -Eq '^CLERK_AUTHORIZED_PARTIES=.+' backend/.env \
  || { echo "Set CORS_ALLOWED_ORIGINS (or CLERK_AUTHORIZED_PARTIES) in backend/.env" >&2; exit 1; }

COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)
"${COMPOSE[@]}" up -d --build --remove-orphans
"${COMPOSE[@]}" ps
