# SupportFlow API specification

All routes below use the `/api/v1` prefix. Organization routes use `/organizations/{orgId}` as their base. Organization IDs select the workspace and are checked against current membership. All IDs are UUIDs unless specified. Timestamps are ISO 8601. Swagger describes DTOs, enums and errors during implementation.

Successful JSON responses use `{ data, meta? }`. The API returns 201 for newly created resources, 202 for asynchronous requests and 204 for empty responses. Errors use `{ error: { code, message, details?, requestId } }`. Use 400 for validation, 401 for missing or invalid auth, 403 for denied actions within an accessible workspace, 404 for inaccessible organizations and records, 409 for state and version conflicts, and 429 for throttling. Internal failures return a generic message. CSV downloads use a streamed attachment response. The public liveness and readiness endpoints expose minimal status.

## Account and workspace routes

| Method and path | Inputs and behavior |
|---|---|
| POST /auth/register | Email, display name and password. Creates a pending identity and queues verification. |
| POST /auth/verify-email | One-time verification token and the registration password. Consumes the token and verifies the account. |
| POST /auth/resend-verification | Email. Returns a generic accepted response. |
| POST /auth/login | Email and password. Returns short-lived JWT and sets refresh cookie for verified accounts. |
| POST /auth/refresh | Refresh cookie. Returns a new access token and replaces the cookie. |
| POST /auth/logout | Refresh cookie or authenticated session. Revokes the session family and clears the cookie. |
| POST /auth/forgot-password | Email. Returns a generic accepted response. |
| POST /auth/reset-password | One-time token and new password. Revokes existing sessions. A reset also verifies an unverified account because the token is delivered to the registered email address. |
| GET, PATCH /users/me | Read profile or update display name. |
| GET, POST /organizations | List active memberships or create a workspace and OWNER membership. |
| POST /invitations/accept | One-time token and authenticated verified identity matching the invite. |
| GET, PATCH /organizations/{orgId} | Read workspace details or update name and time zone. |
| POST /organizations/{orgId}/ownership-transfer | Active target member ID. Makes target OWNER and current owner ADMIN atomically. |

## Routes within an organization

| Method and relative path | Inputs and behavior |
|---|---|
| GET /members | List active team members and roles. |
| PATCH, DELETE /members/{memberId} | Update an allowed role or deactivate a membership. |
| GET, POST /invitations | List pending invites or create an invitation with email and allowed role. |
| DELETE /invitations/{inviteId} | Revoke unaccepted invitation. |
| GET, POST /tickets | List or create tickets. Creation accepts requester email/name, subject, description, priority, optional due date and tag IDs. |
| GET, PATCH /tickets/{ticketId} | Read or edit ticket fields with an expected version. |
| PUT /tickets/{ticketId}/assignee | Expected version and active assignee member ID, or null to unassign. Agents can only claim unassigned tickets for themselves. |
| PUT /tickets/{ticketId}/status | Expected version and target status. Enforces PRD transitions. |
| POST /tickets/{ticketId}/archive | Expected version. Archives the ticket while retaining its history. |
| POST /tickets/{ticketId}/restore | Expected version. Restores an archived ticket. |
| GET, POST /tickets/{ticketId}/comments | List staff-authorized comments or add body and visibility (INTERNAL or PUBLIC). |
| GET /tickets/{ticketId}/activity | List chronological staff-visible activity, with comments included via the timeline projection. |
| GET, POST /tags | List or create workspace tags. |
| PATCH, DELETE /tags/{tagId} | Rename tag or remove it and its links transactionally. |
| GET /analytics/summary | Optional ISO 8601 from and to boundaries. Returns headline counts to all members. |
| GET /analytics/dashboard | Required from and to calendar dates in the workspace time zone, with to exclusive. Returns summary, breakdowns, trend and per-agent metrics. |
| GET /notifications | List current member’s notifications, optionally unread only. |
| PATCH /notifications/{notificationId} | Mark current member’s notification read. |
| GET /audit-logs | List privileged administration and ticket audit metadata, filterable by actor, action and date. |
| GET /reports | List the current member’s reports with pagination. |
| POST /reports | Request ticket CSV with the same allowlisted filters as the queue. Returns report ID and status. |
| GET /reports/{reportId} | Fetch owned report status or expiry details. |
| GET /reports/{reportId}/download | Stream owned, complete, unexpired CSV. Pending reports return 409, expired reports return 410. |

Ticket list filters include `q`, `status`, `priority`, `assigneeMemberId` (or `unassigned`), `tagId`, `createdFrom`, `createdTo` and `archived`. Allow sorting by creation, last update, priority or due date, with ID as a tie breaker and null due dates last. Use bounded cursor pagination with a default of 25 and maximum 100. Return `nextCursor` and reject cursors reused with incompatible sort or filters. Comment and activity lists use the same envelope with chronological ordering. Socket.IO emits `notification.created` to the authorized recipient with notification ID, event kind and resource ID. REST provides the durable catch-up path.

## Role-permission matrix

All permissions are scoped to active membership. The OWNER role is obtained only through workspace creation or ownership transfer. Invitation acceptance and personal profile actions apply independently of workspace role.

| Permission | OWNER | ADMIN | MANAGER | AGENT |
|---|:---:|:---:|:---:|:---:|
| Read queue and timelines, create tickets, add comments to active tickets | ✓ | ✓ | ✓ | ✓ |
| Claim an unassigned active ticket | ✓ | ✓ | ✓ | ✓ |
| Edit or transition assigned active tickets | ✓ | ✓ | ✓ | Own only |
| Edit unassigned work, assign or unassign for the team | ✓ | ✓ | ✓ | |
| Reopen CLOSED tickets, archive and restore | ✓ | ✓ | ✓ | |
| List team and tags, see summary counts and own notifications | ✓ | ✓ | ✓ | ✓ |
| Manage tags and access detailed analytics and own exports | ✓ | ✓ | ✓ | |
| Invite, change roles or remove MANAGER and AGENT members | ✓ | ✓ | | |
| Invite, grant or remove ADMIN role | ✓ | | | |
| Update organization settings and review audit logs | ✓ | ✓ | | |
| Transfer ownership | ✓ | | | |

Admins can act only on manager and agent memberships. Members cannot remove or downgrade themselves through role-management routes. Invitation revocation follows the same hierarchy as invitation creation. Historical authors and assignees remain visible after deactivation.

The implemented OpenAPI document is available at `/api/openapi.json`. Auth requests that set or use the refresh cookie require the configured frontend Origin. Verification, reset and invitation email links carry the token in the URL fragment so browser navigation does not send it to the server. The frontend reads these fragments and submits the token in the request body.

CSV report generation is asynchronous. A report may contain up to 5,000 ticket records. The download expires after 24 hours. Ticket comments and internal notes are excluded from exports.
