# SupportFlow product requirements

## Product and users

SupportFlow gives independent support teams a shared queue for triaging customer issues, assigning ownership, recording conversations, and measuring resolution performance. A person can belong to multiple organizations and switch workspaces. Each workspace has its own queue, staff, customers, settings, and metrics.

Owners manage the workspace and its administrators. Admins manage staff and configuration. Managers coordinate queue operations and review team performance. Agents triage and resolve issues. Customers are external contacts represented by an email and display name.

## Scope decisions for approval

- **Customer communication.** MVP intake is staff-created. Agents can add internal notes and public replies. Public replies are delivered to the named customer by email. Inbound email threading and a customer portal are future scope. While outbound delivery is being built, public replies are visible only in the staff timeline and the UI labels delivery as unavailable.
- **Agent access.** All active staff can read their workspace queue and contribute comments. Agents can claim unassigned tickets and edit tickets assigned to them. Managers and above can assign to any active member. Routing by subteam is outside this release.
- **Deadlines.** Due dates are explicit and optional. The system uses UTC for timestamps and renders them in the workspace time zone. Business-hour SLAs and holiday calendars are future scope.
- **Reporting.** Managers and above see workspace analytics and export data. Exports contain ticket fields and exclude comments by design. Workspace signup is self-service with email verification, and existing organizations add staff through invitations.
- **Retention.** Archive is reversible and preserves history. A retention and permanent-deletion policy needs a product decision before onboarding real customers. The portfolio demo uses synthetic data.

## Core workflow and acceptance

1. Register, verify email, and create a workspace as its owner. Invite a teammate with a scoped, expiring invitation. The teammate accepts using the verified invite email.
2. Create a ticket with a requester, subject, description, priority, optional deadline, and tags. The queue supports text search, status, priority, assignee, tag and date filters, sorting, and pagination.
3. Assign the ticket or claim it from the unassigned queue. If two agents claim it concurrently, one succeeds and the other receives a conflict and can refresh.
4. Add an internal note and a public reply. Only the public reply reaches the customer. Staff see a chronological timeline with comments, assignment changes, and status changes.
5. Resolve the ticket and review dashboard counts and trends. An overdue ticket appears according to the same definition in the list and the dashboard.
6. Sign into a separate workspace and verify its ticket IDs, notifications, reports, and history are inaccessible from the first workspace. Removing a member immediately blocks new requests and prevents subsequent live delivery.

Tickets start OPEN. The normal workflow is OPEN → IN_PROGRESS → WAITING_FOR_CUSTOMER → IN_PROGRESS → RESOLVED → CLOSED. IN_PROGRESS can resolve directly. OPEN and WAITING_FOR_CUSTOMER can also resolve directly. RESOLVED can reopen to IN_PROGRESS. Managers and above can reopen CLOSED tickets to IN_PROGRESS. Closing an already resolved ticket preserves its resolution time. Reopening clears the current resolution timestamp. Archived tickets are read-only until restored. Managers and above can archive or restore.

## Dashboard definitions

The date selector is a half-open range in the workspace time zone, converted to UTC. The range selects tickets created in that period. All dashboard counts use the same cohort and exclude archived tickets. Open counts OPEN, IN_PROGRESS, and WAITING_FOR_CUSTOMER. Overdue counts open tickets whose due date is earlier than the current time. Resolved counts RESOLVED and CLOSED. Average resolution time measures creation to the most recent resolution among currently resolved or closed tickets. Agent performance counts those resolutions by the member recorded at resolution. Status and priority group the current cohort, and daily volume groups the cohort by creation day. The UI labels the filter “Ticket creation date” and explains the scope of the metrics.

## MVP and advanced scope

| MVP | Advanced release |
|---|---|
| Registration, verification, login, rotating sessions, logout and reset | Live workspace notifications with reconnect recovery |
| Workspace creation and switching, invitations, role management, profile and settings | Customer reply email delivery, agent email notifications, deadline reminders and overdue detection |
| Ticket queue, assignment, status changes, tags, filters and archive | Date-filtered Recharts dashboard, agent metrics and cached aggregates |
| Internal notes, public reply records, activity timeline and audit capture | Audit review UI and asynchronous CSV report generation and download |
| Basic dashboard counts, API docs and critical authorization and workflow tests | Job failure recovery, operational metrics, AWS deployment documentation and hosted demo |

The advanced column remains in the project brief. It follows a working and tested MVP. Billing, inbound email, customer portal, attachments and custom workflow builders are future scope.

## Six-week roadmap

| Week | Delivery | Exit check |
|---|---|---|
| 1 | Approve design. Then initialize TypeScript workspaces, linting, Docker Compose, PostgreSQL, Redis, Prisma and CI baseline. | Clean checkout starts locally. Lint, type checks and a database smoke check pass. |
| 2 | Build schema, migrations, seed, authentication, organizations, invitations and membership guards. | Jest and Supertest verify session rotation, revocation, reset, role changes and tenant isolation. |
| 3 | Build ticket CRUD, filters, tags, claiming, history and notes. Connect the first frontend routes. | Integration tests verify concurrent claim, transitions, visibility and atomic history writes. |
| 4 | Complete responsive React screens for auth, queue, details, dashboard, team, settings and profile. | React Testing Library covers auth and forms. Playwright completes invitation through ticket resolution. |
| 5 | Add Socket.IO, BullMQ, emails, reminders, analytics, audit review and CSV reports. | Integration tests cover reconnect, removed members, job retries, overdue detection, metric definitions and export access. |
| 6 | Verify performance and security, harden Docker images, document migration and rollback, seed demo data, and rehearse or deploy the demo. | CI passes from clean checkout. Release smoke checks and a scripted portfolio walkthrough pass. |

Six weeks is a planning estimate. If delivery slips, keep the tested MVP demo intact and track remaining advanced features individually.
