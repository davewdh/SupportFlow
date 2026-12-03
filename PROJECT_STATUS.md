# SupportFlow project status

| Phase | Status | Evidence or next gate |
|---|---|---|
| 1. Requirements and design | Delivered | PRD, system architecture and ERD, API spec, role matrix and roadmap. Phase 2 was authorized. |
| 2. Initialization | Complete | React/Vite and NestJS workspaces, strict TypeScript, ESLint, Prettier, Docker Compose, Prisma and GitHub Actions baseline. |
| 3. Backend core | Complete | PostgreSQL migration and seed, secure sessions, memberships, tenant-scoped tickets, comments, history and summary. |
| 4. Frontend core | Complete | Responsive React app, authenticated workspace navigation, ticket workflow, team, settings and profile. |
| 5. Advanced features | Complete | Scoped live notifications, BullMQ worker, deadline and reply emails, dashboard, audit UI and protected CSV reports. |
| 6. Testing and quality | Complete | Authentication hardening, socket revocation, job replay, dependency audit and local performance baseline. |
| 7. Deployment and documentation | Local release ready | Dockerfiles, CI image smoke job, validated Render Blueprint and deployment runbook. GitHub and hosted verification are pending. |

Phase 1 proposes staff-created intake with outbound customer email, organization-wide queue visibility for agents, and explicit due dates. AWS remains the architecture target, and Render is the target for the portfolio demo. GitHub repository creation, push and deployment are deferred.

## Phase 2 verification

A locked install, Prisma validation and client generation, formatting, lint, strict type checks, both builds, and the Jest/Supertest liveness test passed. PostgreSQL returned the expected Prisma smoke query result, Redis returned PONG, and the Vite development proxy served the Nest liveness route. GitHub Actions has been configured for these checks and will run after a push.

The npm audit reported 21 advisories after updating Prisma to 7.10.1, including a high-severity advisory in a Prisma CLI dependency. Recheck advisories as part of the next dependency and release review.

## Phase 3 verification

The initial migration applied to both the local development and dedicated test databases. The seed ran successfully against the test database. Clean install, Prisma validation and generation, formatting, lint, type checks and both builds passed. Jest and Supertest passed five tests across two suites, covering the liveness route, SMTP verification and reset, refresh replay and logout, role checks, tenant isolation, ticket workflows, concurrent assignment and OpenAPI request schemas.

Local Mailpit, PostgreSQL and Redis are running. Account emails use SMTP in this phase. Customer reply delivery, notifications, Redis-backed jobs, detailed analytics, CSV reports and the audit UI follow later. The dependency audit still reports 21 advisories (18 moderate and 3 high), with the high findings in the Prisma CLI dependency chain. CI verification has been configured and is pending a GitHub push.

## Phase 4 verification

A clean install, Prisma validation and generation, formatting, lint, strict type checks and both builds passed in the standalone repository. All five API tests and both React component tests passed. The Playwright workflow passed against PostgreSQL and Mailpit using separate owner and agent sessions, including a mobile-width viewport. It covered registration, email verification, invitation acceptance, workspace creation, ticket creation, assignment, notes, resolution, reload and sign-out.

The frontend remains in `apps/web` and the backend remains in `apps/api`. Browser and API checks are configured in GitHub Actions. Phase 5 will add live notifications, background jobs, detailed analytics, audit views and CSV export. GitHub push and Render deployment are deferred.

## Phase 5 verification

A locked install, Prisma schema validation and generation, both migrations, formatting, lint, type checks and both builds passed. Six backend tests, two React tests and the extended Chromium workflow passed. The operations integration test used real PostgreSQL, Redis and SMTP to verify socket isolation, reminder processing, retry after temporary mail failure, filtered analytics, and authorized CSV download. The browser workflow also checked notifications, analytics, the audit log and the generated CSV.

Docker Desktop was unavailable on this machine. Verification ran against temporary loopback services, and the development database migration remains to be applied when the usual local services are available. The dependency audit remains at 21 advisories after pinning the patched WebSocket dependency. Phase 6 covers broader security, reliability and performance checks.

## Phase 6 verification

A clean install, Prisma validation, client generation and the Phase 6 migration passed. Formatting, lint, type checks, both builds, eight backend tests, two React tests and the Chromium workflow passed in the standalone repository. Regression checks covered atomic account throttling, safe parser errors, sign-out and socket revocation, tenant-scoped delivery and concurrent failed-job replay.

| Local workload | p50 | p95 |
|---|---:|---:|
| Filtered queue | 16.3 ms | 22.4 ms |
| Workspace summary | 20.5 ms | 37.5 ms |

The benchmark used 10,000 synthetic tickets across two workspaces and 50 requests per endpoint at concurrency five. These results describe the temporary local PostgreSQL environment. The production dependency audit reported zero findings after pinning the patched Effect version. The full audit still reports 18 moderate findings in Jest tooling. The runtime audit is configured in CI.

Docker Desktop was unavailable, so verification used temporary loopback services. Apply the Phase 5 and Phase 6 migrations to the regular local development database when its services are available. Phase 7 covers deployment assets, GitHub and the Render demo.

## Phase 7 verification

The standalone repository passed a clean dependency install, the production dependency audit, Prisma validation and generation, formatting, lint, type checks, both builds, nine backend tests, two React tests and the Chromium workflow.

A separate production-only installation excluded Vite and Jest and passed a smoke check against fresh PostgreSQL and temporary Redis. It applied all three migrations, seeded the demo, served the SPA and its assets, kept API failures as API responses, set a Secure refresh cookie, opened a WebSocket through Caddy, and generated a CSV through the worker. The Caddyfile passed configuration validation, and the Render Blueprint matched Render's published JSON Schema.

Docker Desktop was unavailable on the local machine. The Docker image build and container smoke checks are configured in GitHub Actions. GitHub and Render account access, the repository destination, and approval for the paid Render Blueprint remain pending. See [DEPLOYMENT.md](DEPLOYMENT.md) for release and hosted smoke checks.
