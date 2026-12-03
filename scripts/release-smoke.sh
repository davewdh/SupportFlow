#!/bin/sh
set -eu

project=supportflow-release-$$
network="${project}_default"

cleanup() {
  docker rm -f "$project-web" "$project-api" "$project-worker" >/dev/null 2>&1 || true
  docker compose -p "$project" --profile mail down --volumes
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker build --file apps/api/Dockerfile --tag supportflow-api:smoke .
docker build --file apps/web/Dockerfile --tag supportflow-web:smoke .
docker compose -p "$project" --profile mail up -d --wait

POSTGRES_PASSWORD="$(
  docker compose -p "$project" exec -T postgres printenv POSTGRES_PASSWORD
)"
export DATABASE_URL="$(
  POSTGRES_PASSWORD="$POSTGRES_PASSWORD" node -e '
    const url = new URL("postgresql://supportflow@postgres:5432/supportflow");
    url.password = process.env.POSTGRES_PASSWORD;
    process.stdout.write(url.href);
  '
)"
export REDIS_URL=redis://redis:6379
export JWT_SECRET="$(openssl rand -hex 32)"
export WEB_ORIGIN=https://supportflow.example.test
export SMTP_URL=smtp://mailpit:1025
export MAIL_FROM=supportflow@example.test

docker run --rm --network "$network" -e DATABASE_URL supportflow-api:smoke npm run db:migrate

docker run -d --network "$network" --network-alias api --name "$project-api" \
  -p 127.0.0.1:10000:10000 -e DATABASE_URL -e REDIS_URL -e JWT_SECRET \
  -e WEB_ORIGIN -e SMTP_URL -e MAIL_FROM supportflow-api:smoke >/dev/null
docker run -d --network "$network" --name "$project-web" \
  -p 127.0.0.1:8080:8080 supportflow-web:smoke >/dev/null
docker run -d --network "$network" --name "$project-worker" \
  -e DATABASE_URL -e REDIS_URL -e SMTP_URL -e MAIL_FROM supportflow-api:smoke \
  node apps/api/dist/worker-main.js >/dev/null

for origin in http://127.0.0.1:10000 http://127.0.0.1:8080; do
  curl --fail --silent --show-error --retry 20 --retry-all-errors --retry-delay 1 "$origin/api/v1/health/ready" | grep -q '"status":"ok"'
  curl --fail --silent --show-error "$origin/login" | grep -q 'SupportFlow'
  test "$(curl --silent --output /dev/null --write-out '%{http_code}' "$origin/assets/missing.js")" = 404
  test "$(curl --silent --output /dev/null --write-out '%{http_code}' "$origin/api/v1/unknown")" = 404
done

for attempt in $(seq 1 20); do
  if docker logs "$project-worker" 2>&1 | grep -q 'Operations worker ready'; then
    printf '%s\n' 'Release services are healthy.'
    exit 0
  fi
  sleep 1
done
docker logs "$project-worker"
exit 1
