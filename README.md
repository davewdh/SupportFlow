# SupportFlow

SupportFlow is a multi-tenant customer support platform. See the [product requirements](PRD.md), [architecture](ARCHITECTURE.md), [API contract](API.md), and [project status](PROJECT_STATUS.md).

The [deployment runbook](DEPLOYMENT.md) covers GitHub, production containers, Render configuration, and the release smoke check.

## Local development

Use Node.js 24, npm, and Docker with Compose v2. From the repository root:

```sh
cp .env.example .env
npm ci
docker compose --profile mail up -d --wait
npm run db:generate
npm run db:migrate
npm run dev
```

Set `JWT_SECRET` in your local `.env` before signing in. Generate a value with `openssl rand -hex 32`. Compose binds PostgreSQL, Redis, and Mailpit to loopback. Vite serves the frontend at `http://localhost:5173` and proxies `/api` to NestJS. API examples below use `http://localhost:3000`. Mailpit shows outgoing verification, reset, and invitation emails at `http://localhost:8025`. Register in the web app, then open the verification email in Mailpit and follow its link. Use the same registration password to verify the account. Invite teammates from the Team page. Use the [API contract](API.md) for direct API calls.

```sh
curl -fsS http://localhost:3000/api/v1/health/ready
curl -fsS http://localhost:3000/api/openapi.json
npm run db:smoke
```

To seed two organizations and four verified demo users, set `DEMO_PASSWORD` in `.env` and run `npm run db:seed`. Use the same password to sign in as one of `harbour.owner@example.test`, `harbour.agent@example.test`, `cedar.owner@example.test`, or `cedar.agent@example.test`. Use this seed only in disposable demo databases.

## Background worker

With the API, web app, and Compose services running, open a second terminal and run `npm run dev:worker`. The worker processes ticket notifications, requester replies, deadline reminders, and CSV reports. It uses the same `DATABASE_URL`, `REDIS_URL`, and SMTP configuration as the API. Keep PostgreSQL sessions in UTC. For independent deployments, set the same `QUEUE_PREFIX` on the API and worker and use a different prefix in each environment.

Managers can export the filtered ticket queue. Each export is limited to 5,000 rows and expires after 24 hours. Owners and admins can browse the audit log. Account email links, customer replies, and deadline emails appear in Mailpit locally.

## Checks

```sh
npm run format:check
npm run lint
npm run typecheck
npm run build
npm test
```

Without a test database, the suite runs the API liveness test and React component tests. To run the backend integration tests, create a dedicated PostgreSQL database once and migrate it. These tests add synthetic rows and run their own local SMTP server.

```sh
docker compose exec -T postgres createdb -U supportflow supportflow_test
export TEST_DATABASE_URL="$(node --env-file=.env -e 'const url = new URL(process.env.DATABASE_URL); url.pathname = "/supportflow_test"; process.stdout.write(url.href);')"
DATABASE_URL="$TEST_DATABASE_URL" npm run db:migrate
export TEST_REDIS_URL="$(node --env-file=.env -e 'process.stdout.write(process.env.REDIS_URL);')"
npm test
```

To run the browser workflow, leave the Mailpit profile running, keep `TEST_DATABASE_URL` exported and run:

```sh
npm exec -w @supportflow/web -- playwright install chromium
npm run test:e2e
```

Playwright launches isolated API and Vite processes on ports 4380 and 4373. The workflow uses two browser sessions and Mailpit to verify registration, workspace creation, invitation acceptance, ticket assignment, notes and resolution. The CI workflow runs the full suite with its own PostgreSQL, Redis and Mailpit services. The Redis-backed operations test requires both test URLs. Run `docker compose --profile mail down` to stop local services without deleting their stored data.

## Performance check

With `TEST_DATABASE_URL` exported and migrated, run `npm run test:performance -w @supportflow/api`. The script inserts 5,000 synthetic tickets in each of two workspaces, checks that results stay scoped to the selected workspace, reports p50 and p95 for the queue and summary endpoints, and removes its own fixtures. The script accepts a database name ending in `_test`. Treat the numbers as a local baseline.

## Production configuration and job recovery

The production API requires `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, and an exact HTTPS `WEB_ORIGIN`. The default `PROXY_TRUST_HOPS=0` ignores forwarded addresses. Set it only for an ingress that controls those headers and has a known hop count. The API caps JSON bodies at 64 KiB and applies both IP and account limits to authentication.

To replay a terminally failed outbox event after its underlying issue is resolved, use the event UUID from the operations logs:

```sh
npm run build -w @supportflow/api
npm run jobs:replay -w @supportflow/api -- <event-uuid>
```

Run the command with the intended environment’s database configuration and keep its worker running. Replay increments the event’s job generation. Notification uniqueness keys stay the same, and recorded successful SMTP sends are skipped. An ambiguous SMTP acknowledgment can still lead to duplicate delivery. Expired reports require a new request.
