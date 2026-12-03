# SupportFlow architecture

## Runtime and module boundaries

Use an npm-workspaces monorepo with a React, TypeScript and Vite SPA, a modular NestJS API, and a separate NestJS worker entry point. Controllers handle HTTP and DTO validation. Guards resolve identity and active membership. Services enforce policy and manage Prisma transactions. A global exception filter normalizes errors, and an interceptor attaches request IDs and structured request timing. Swagger exposes the versioned OpenAPI contract.

The frontend uses React Router for public and protected routes, Tailwind for shared design tokens, TanStack Query for server state, React Hook Form and Zod for forms, and Recharts for analytics. Workspace IDs are part of query keys. Switching workspace clears sensitive state from the previous view, and logout clears the query client. Generate TypeScript API types from OpenAPI and keep browser auth and request handling in a typed client. Screens include login, register, verify, forgot/reset, dashboard, ticket list/detail/create, team, notifications, settings and profile. Provide loading, error and empty states and role-aware controls.

Nest modules cover Auth, Users, Organizations, Members, Tickets, Comments, Notifications, Analytics, AuditLogs, and Jobs. Keep shared Prisma and infrastructure providers in dedicated modules. The API and worker share domain modules and deploy separately so they can scale independently.

```mermaid
flowchart LR
  User[Staff browser] --> Edge[HTTPS ingress]
  Edge --> Web[React SPA]
  Edge -->|REST and Socket.IO| API[NestJS API and gateway]
  API --> DB[(PostgreSQL)]
  API --> Redis[(Redis)]
  Worker[NestJS worker and outbox relay] --> DB
  Worker -->|BullMQ and Pub Sub| Redis
  Worker --> Mail[Transactional email provider]
  Worker --> Files[Private report storage]
  API --> Files
  Mail --> Customer[Customer inbox]
```

Deploy the SPA and API behind a single browser origin with separate routes for static assets, REST and Socket.IO. Use Docker Compose for local development. The AWS target is an HTTPS ingress, static hosting, ECS Fargate API and worker containers, RDS PostgreSQL, a private Redis-compatible service, private S3 reports, Secrets Manager and CloudWatch. An ALB supports WebSocket upgrades. Run migrations as a release task before rolling out compatible images. Provide liveness and readiness checks and perform backup and restore verification before real customer use. Render is the portfolio demo target. In Phase 7, connect the standalone GitHub repository to Render and verify the SPA, API and Socket.IO routing, worker, PostgreSQL, Redis-compatible storage, and migration and smoke checks. [ECS load balancing](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-load-balancing.html) · [ALB WebSockets](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-listeners.html)

## Data model

The ERD lists principal keys. Every tenant-owned entity has a required organization ID. Global identity and recovery entities belong to the user. Ticket requesters are stored on tickets for this release.

```mermaid
erDiagram
  USER ||--o{ ORGANIZATION_MEMBER : joins
  ORGANIZATION ||--o{ ORGANIZATION_MEMBER : has
  USER ||--o{ REFRESH_TOKEN : authenticates
  USER ||--o{ ACCOUNT_TOKEN : verifies
  ORGANIZATION ||--o{ INVITATION : issues
  ORGANIZATION ||--o{ TICKET : owns
  ORGANIZATION_MEMBER |o--o{ TICKET : assigned
  ORGANIZATION_MEMBER ||--o{ TICKET_COMMENT : authors
  TICKET ||--o{ TICKET_COMMENT : contains
  TICKET ||--o{ TICKET_ASSIGNMENT_HISTORY : tracks
  TICKET ||--o{ TICKET_ACTIVITY : records
  ORGANIZATION ||--o{ TAG : defines
  TICKET ||--o{ TICKET_TAG : links
  TAG ||--o{ TICKET_TAG : labels
  ORGANIZATION_MEMBER ||--o{ NOTIFICATION : receives
  ORGANIZATION ||--o{ AUDIT_LOG : retains
  ORGANIZATION ||--o{ OUTBOX_EVENT : emits
  ORGANIZATION_MEMBER ||--o{ REPORT : requests
  USER {
    uuid id PK
    string email UK
    string passwordHash
    datetime verifiedAt
  }
  ORGANIZATION {
    uuid id PK
    string name
    string timeZone
    bigint nextTicketNumber
  }
  ORGANIZATION_MEMBER {
    uuid id PK
    uuid organizationId FK
    uuid userId FK
    string role
    datetime removedAt
  }
  REFRESH_TOKEN {
    uuid id PK
    uuid userId FK
    uuid familyId
    string tokenHash UK
    datetime expiresAt
    datetime revokedAt
  }
  ACCOUNT_TOKEN {
    uuid id PK
    uuid userId FK
    string purpose
    string tokenHash UK
    datetime expiresAt
    datetime usedAt
  }
  INVITATION {
    uuid id PK
    uuid organizationId FK
    string email
    string role
    string tokenHash UK
    datetime expiresAt
    datetime acceptedAt
    datetime revokedAt
  }
  TICKET {
    uuid id PK
    uuid organizationId FK
    uuid assigneeMemberId FK
    uuid resolvedByMemberId FK
    bigint number
    string requesterEmail
    string requesterName
    string status
    string priority
    datetime dueAt
    datetime resolvedAt
    datetime archivedAt
    int version
  }
  TICKET_COMMENT {
    uuid id PK
    uuid organizationId FK
    uuid ticketId FK
    uuid authorMemberId FK
    string visibility
    string body
  }
  TICKET_ASSIGNMENT_HISTORY {
    uuid id PK
    uuid organizationId FK
    uuid ticketId FK
    uuid actorMemberId FK
    uuid previousMemberId FK
    uuid nextMemberId FK
  }
  TICKET_ACTIVITY {
    uuid id PK
    uuid organizationId FK
    uuid ticketId FK
    uuid actorMemberId FK
    string type
    json details
  }
  TAG {
    uuid id PK
    uuid organizationId FK
    string name
  }
  TICKET_TAG {
    uuid organizationId PK, FK
    uuid ticketId PK, FK
    uuid tagId PK, FK
  }
  NOTIFICATION {
    uuid id PK
    uuid organizationId FK
    uuid recipientMemberId FK
    uuid eventId FK
    datetime readAt
  }
  AUDIT_LOG {
    uuid id PK
    uuid organizationId FK
    uuid actorMemberId FK
    string action
    string resourceId
    json changes
  }
  OUTBOX_EVENT {
    uuid id PK
    uuid organizationId FK
    string type
    json payload
    datetime dispatchedAt
  }
  REPORT {
    uuid id PK
    uuid organizationId FK
    uuid requesterMemberId FK
    string status
    string objectKey
    datetime expiresAt
  }
```

- Store UTC creation timestamps throughout and update timestamps on mutable rows. Add ticket subject and description, member invitation lifecycle metadata, refresh consumed timestamps, and outbox attempt metadata in the physical schema.
- Require unique normalized user email, organization/user membership, organization/ticket number, organization/normalized tag name, and recipient/event notification. Use composite foreign keys with organization ID for tenant relationships, including authors, assignees, resolution actors, tags and notifications. Reinstating a member reactivates the original row. Restrict deletes of referenced history and active business records. Invitation and token cleanup operate by expiry, and leaf ticket-tag rows may cascade on physical deletion if a retention process is introduced. [Prisma compound keys](https://docs.prisma.io/docs/orm/prisma-client/special-fields-and-types/working-with-composite-ids-and-constraints)
- Index ticket lists by organization with status, assignee, and stable sort keys. Add an index for pending deadlines, timeline ordering, recipient unread notifications, undispatched outbox events and token expiry. Start with bounded literal text matching and evaluate PostgreSQL text-search indexes against seeded volumes. Select only required fields and batch related lookups.
- Allocate the next human-readable ticket number transactionally. Update ticket versions conditionally to prevent lost updates. In one transaction, apply the change and write assignment or status history, audit metadata and its outbox event. Remove a member and unassign their open tickets in one transaction. Serialize ownership transfer and member mutations around the organization row.

## Real time, jobs and metrics

Introduce the worker and transactional email delivery during backend core for verification, invitations and password resets. Store only token hashes for validation. If an outbound email job must carry the raw token, encrypt its payload with an application-managed key, redact it from logs and purge it after delivery or expiry.

The worker relays committed outbox events into BullMQ by stable event ID. Retried consumers use durable unique keys for database effects and provider idempotency when available. External email providers without that capability can deliver duplicates after an ambiguous failure. Track retry attempts and terminal failures, and support safe replay by event ID. Periodic deadline jobs recheck current ticket state and deduplicate by ticket, deadline and reminder type. [BullMQ idempotent jobs](https://docs.bullmq.io/patterns/idempotent-jobs)

Use a Socket.IO gateway with authenticated handshakes and server-owned recipient rooms. Check live membership at fan-out and disconnect expired sessions. Emit notification identifiers and resource types after commit. The client invalidates affected queries and reconciles unread notifications over REST after reconnect. Staff notifications cover new tickets, assignments, status changes and comments. Use preference-independent in-app notifications first, then add email preferences.

PostgreSQL is authoritative. Cache dashboard aggregates with a short TTL using organization and normalized date boundaries in the key. Run authorization before cache lookup and keep sensitive payloads out of Redis. Configure queue storage with a no-eviction policy and isolate optional evictable cache storage when deploying both workloads. Persist report status and serve downloads through authenticated endpoints. Store report files privately with expiry and enforce access again when downloaded.

## Security and operational checks

| Risk | Design and verification |
|---|---|
| Cross-tenant reads or writes | Scope every query by verified organization membership, including nested lookup, search, export and worker queries. Test guessed IDs and mixed-tenant relations with PostgreSQL. |
| Permission escalation | Load current membership for each scoped request. Restrict invitation and role grants. Serialize ownership changes and test removal and ownership transfer. |
| Session theft and replay | Argon2id password hashes, short-lived JWT access tokens in memory, opaque refresh tokens stored as hashes and sent in Secure HttpOnly SameSite cookies. Rotate atomically. A confirmed reused refresh token revokes its family. Check session revocation on protected requests. Coordinate refresh across tabs and test parallel refresh and replay. |
| CSRF, CORS and brute force | Validate Origin on cookie-auth endpoints, use a same-origin production deployment and explicit development origins, apply rate limits by IP and account, and return uniform forgot-password responses. |
| Invitation and reset abuse | Hash one-time tokens, enforce expiration and verified invitation email, revoke sessions after reset and redact token values from request logs. |
| Injection and leakage | Strict DTO allowlists, parameterized Prisma queries, output encoding, secure HTTP headers, body-size limits, CSV formula neutralization, and redaction of password, token, cookie and message content. |
| Socket or job data leakage | Verify membership and recipient eligibility before fan-out, revoke access on membership removal, recheck report access, and test tenant isolation across API, sockets and queued jobs. |
| Data loss and regressions | Migration smoke tests, structured logs with request IDs, queue lag and failure metrics, slow-query review, health checks and restore drills. |

## Monorepo layout

```text
supportflow/
  apps/
    web/
      src/{app,features,components,lib}/
      Dockerfile
    api/
      src/{modules,common,infra}/
      prisma/{migrations,seed}
      test/
      Dockerfile
  packages/
    api-client/
    config/
  tests/e2e/
  .github/workflows/
  compose.yaml
  .env.example
  README.md
  PRD.md
  ARCHITECTURE.md
  API.md
  PROJECT_STATUS.md
```

The API workspace owns both API and worker entry points and the schema. GitHub Actions will run linting, formatting checks, strict type checks, Jest and Supertest against PostgreSQL and Redis, React Testing Library tests, Playwright, and container builds. Keep test data isolated and seed two organizations with distinct roles for negative authorization cases.

## Phase 3 backend implementation

The initial migration implements identity, sessions and tokens, organization membership, invitations, tickets, tags, comments, history and audit data. The session table owns the refresh-token family and lets each authenticated request check revocation. Notification, report and outbox tables belong to Phase 5. Prisma migrations create a partial unique index for the active owner, and member and ticket writes serialize on the organization row before rechecking current membership. This keeps assignment, removal, role changes and ticket history consistent. Review organization-level lock contention with representative workloads during the performance phase.

Account emails currently use synchronous SMTP and local Mailpit. SMTP calls occur outside database transactions. The API returns accepted responses for verification and reset requests and allows resending after delivery problems. Public ticket replies stay in the staff timeline until customer delivery is added in Phase 5. Rate limiting is per IP and in memory for this single-instance setup. Shared rate limiting and trusted proxy configuration are deployment work.

## Phase 4 frontend implementation

The Vite app remains in `apps/web`, and the NestJS backend remains in `apps/api`. The web app calls the REST API through a typed client under the same browser origin. Access tokens live in memory. A single in-flight refresh per tab and an origin-scoped Web Lock in supported browsers coordinate refresh-cookie rotation. Browser routes check session status, and the API checks membership and role on every protected request.

Query keys include the organization ID. Switching workspaces remounts the route content, and successful sign-out clears the entire query cache. Ticket filters are stored in the URL. Mutations use the API’s ticket version so concurrent changes can surface as conflicts. Edit forms retain the version they opened with and require reloading current fields before saving over a stale version.

Playwright runs the workflow against the real API, a separate PostgreSQL test database and Mailpit. React Testing Library covers invalid form submission and expired-session redirection. The overview uses real summary and recent-ticket endpoints. Notifications and detailed charts are scheduled with the Phase 5 API work.

## Phase 5 operations implementation

Ticket mutations write outbox events alongside the ticket and audit changes. The separate worker polls pending rows and enqueues BullMQ jobs keyed by event ID. PostgreSQL uniqueness prevents duplicate notification rows and duplicate deadline events for the same ticket and due date. Socket.IO publishes identifiers after insertion and rechecks the recipient’s session and membership before delivery. The list endpoint is the durable catch-up path.

The scheduler looks ahead 24 hours and records overdue events. The worker rechecks ticket status and due dates before sending. Public replies and deadline emails use bounded BullMQ retries. An SMTP response lost after acceptance can cause duplicate email delivery. Successful processing removes the requester address from the outbox context. Failed events remain recorded for operational review.

Dashboard queries use workspace-local calendar dates, UTC database timestamps, and a 15-second Redis cache. CSV reports are bounded and stored as text in PostgreSQL for this release, with authorization on download and expiry cleanup by the worker. Private object storage remains a deployment option if report sizes or throughput grow.

## Phase 6 quality review

Authentication endpoints combine the existing IP guard with atomic PostgreSQL counters keyed by action and hashed account or token identity. Existing and unknown addresses enter the same account bucket. The worker purges expired buckets. JSON parsing is bounded and pre-controller errors use the normal error envelope. API responses disable caching of authenticated data, and production startup validates the public origin and service configuration before listening.

Manual outbox replay uses a generation number to separate a new BullMQ run from the previous terminal job. The outbox UUID and durable notification keys stay stable across runs. Tests cover concurrent replay requests and a successful regenerated report. Socket delivery validates the broker event’s organization and the active session and membership before emitting.

Ticket exports and queue reads now use the same tenant-scoped filter builder. Route-level code splitting defers the ticket editor, team, settings, and operations views until navigation. The repeatable performance check measures HTTP queue and summary reads with two 5,000-ticket tenants. Local latency depends on host load and is recorded as a baseline, not a production target.

## Phase 7 release topology

The Render web image packages the static frontend and Nest API behind one HTTPS origin so secure refresh cookies, API requests and Socket.IO share the same host. The background worker uses the same image with a separate process command. The web service owns the migration step. The API image excludes test tooling but retains Prisma CLI for migrations. A separate Caddy image supports a split web and API deployment with the same-origin paths.
