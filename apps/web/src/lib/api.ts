export type Role = "OWNER" | "ADMIN" | "MANAGER" | "AGENT";
export type Status =
  "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED";
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type User = { id: string; displayName: string; email: string };
export type Organization = { id: string; name: string; timeZone: string };
export type Membership = { organization: Organization; role: Role };
export type Member = { id: string; role: Role; user: User; createdAt: string };
export type Invitation = {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
};
export type Tag = { id: string; name: string };
export type Ticket = {
  id: string;
  number: number;
  subject: string;
  description: string;
  requesterName: string;
  requesterEmail: string;
  status: Status;
  priority: Priority;
  assigneeMemberId: string | null;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  version: number;
  tags: { tag: Tag }[];
};
export type Comment = {
  id: string;
  body: string;
  visibility: "PUBLIC" | "INTERNAL";
  author: { user: { displayName: string } };
};
export type Activity = {
  id: string;
  type: string;
  createdAt: string;
  actorMemberId: string;
  details: { previous?: string | null; next?: string | null };
  comment?: Comment;
};
export type Summary = {
  total: number;
  open: number;
  resolved: number;
  overdue: number;
};
export type Page<T> = { data: T[]; meta: { nextCursor: string | null } };
export type TicketInput = Pick<
  Ticket,
  | "subject"
  | "description"
  | "requesterEmail"
  | "requesterName"
  | "priority"
  | "dueAt"
> & { tagIds: string[] };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
let token: string | undefined;
let generation = 0;
let refreshing: Promise<boolean> | undefined;
let expired = () => {};
const apiRoot = "/api/v1";
type Options = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  responseType?: "blob";
};

async function request<T>(
  path: string,
  options: Options = {},
  access?: string,
): Promise<T> {
  const response = await fetch(apiRoot + path, {
    method: options.method ?? "GET",
    credentials: "same-origin",
    signal: options.signal,
    headers: {
      ...(options.body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
      ...(access ? { Authorization: `Bearer ${access}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      error?.error?.message ?? "The request could not be completed.",
    );
  }
  if (options.responseType === "blob") return (await response.blob()) as T;
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
}

async function withSessionLock<T>(callback: () => Promise<T>): Promise<T> {
  return navigator.locks
    ? navigator.locks.request("supportflow-session", callback)
    : callback();
}
export function setExpiryHandler(handler: () => void) {
  expired = handler;
  return () => {
    expired = () => {};
  };
}
export function clearSession() {
  generation += 1;
  token = undefined;
}
export function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  const current = generation;
  refreshing = withSessionLock(async () => {
    if (current !== generation) return false;
    try {
      const result = await request<{ data: { accessToken: string } }>(
        "/auth/refresh",
        { method: "POST" },
      );
      if (current !== generation) return false;
      token = result.data.accessToken;
      return true;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      if (current === generation) token = undefined;
      return false;
    }
  }).finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}
export async function authenticate(email: string, password: string) {
  clearSession();
  const current = generation;
  await withSessionLock(async () => {
    const { data } = await request<{ data: { accessToken: string } }>(
      "/auth/login",
      { method: "POST", body: { email, password } },
    );
    if (current === generation) token = data.accessToken;
  });
}
export async function logout() {
  const previousToken = token;
  clearSession();
  await withSessionLock(() =>
    request("/auth/logout", { method: "POST" }, previousToken),
  );
}
async function authorized<T>(path: string, options: Options = {}) {
  const current = generation;
  const usedToken = token;
  try {
    return await request<T>(path, options, usedToken);
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      error.status !== 401 ||
      options.signal?.aborted ||
      generation !== current
    )
      throw error;
    const refreshed =
      (token && token !== usedToken) || (await refreshSession());
    if (refreshed && generation === current && !options.signal?.aborted) {
      return request<T>(path, options, token);
    }
    if (generation === current) expired();
    throw error;
  }
}
async function data<T>(path: string, options?: Options): Promise<T> {
  return (await authorized<{ data: T }>(path, options)).data;
}
const org = (id: string) => `/organizations/${id}`;
const ticket = (orgId: string, ticketId: string) =>
  `${org(orgId)}/tickets/${ticketId}`;
export type Notification = {
  id: string;
  readAt: string | null;
  createdAt: string;
  event: { kind: string; resourceId: string };
};
export type AuditEntry = {
  id: string;
  action: string;
  resourceId: string;
  actorMemberId: string;
  createdAt: string;
  actor: { user: { displayName: string } };
};
export type Report = {
  id: string;
  status: "PENDING" | "READY" | "FAILED";
  createdAt: string;
  expiresAt: string;
};
export type DashboardData = Summary & {
  averageResolutionMinutes: number | null;
  statuses: { name: string; count: number }[];
  priorities: { name: string; count: number }[];
  volume: { day: string; count: number }[];
  agents: { name: string; memberId: string; resolved: number }[];
  timeZone: string;
};

export async function accessForSocket(force = false) {
  if ((force || !token) && !(await refreshSession())) return undefined;
  return token;
}

export const api = {
  notifications: (id: string, cursor: string, signal?: AbortSignal) =>
    authorized<Page<Notification> & { meta: { unreadCount: number } }>(
      `${org(id)}/notifications?${new URLSearchParams(cursor ? { cursor } : {})}`,
      { signal },
    ),
  notificationRead: (id: string, notificationId: string) =>
    data(`${org(id)}/notifications/${notificationId}`, { method: "PATCH" }),
  dashboard: (id: string, from: string, to: string, signal?: AbortSignal) =>
    data<DashboardData>(
      `${org(id)}/analytics/dashboard?${new URLSearchParams({ from, to })}`,
      { signal },
    ),
  audit: (
    id: string,
    cursor: string,
    filters: Record<string, string>,
    signal?: AbortSignal,
  ) =>
    authorized<Page<AuditEntry>>(
      `${org(id)}/audit-logs?${new URLSearchParams({ ...filters, ...(cursor ? { cursor } : {}) })}`,
      { signal },
    ),
  reports: (id: string, cursor: string, signal?: AbortSignal) =>
    authorized<Page<Report>>(
      `${org(id)}/reports?${new URLSearchParams(cursor ? { cursor } : {})}`,
      { signal },
    ),
  requestReport: (id: string, filters: Record<string, string>) =>
    data<Report>(`${org(id)}/reports`, { method: "POST", body: filters }),
  downloadReport: (id: string, reportId: string) =>
    authorized<Blob>(`${org(id)}/reports/${reportId}/download`, {
      responseType: "blob",
    }),

  account(action: string, body: unknown) {
    return request(`/auth/${action}`, { method: "POST", body });
  },
  me: (signal?: AbortSignal) => data<User>("/users/me", { signal }),
  saveProfile: (displayName: string) =>
    data<User>("/users/me", { method: "PATCH", body: { displayName } }),
  organizations: (signal?: AbortSignal) =>
    data<Membership[]>("/organizations", { signal }),
  createOrg: (body: { name: string; timeZone: string }) =>
    data<Organization>("/organizations", { method: "POST", body }),
  settings: (id: string, body: { name: string; timeZone: string }) =>
    data<Organization>(org(id), { method: "PATCH", body }),
  acceptInvitation: (token: string) =>
    data<{ organizationId: string }>("/invitations/accept", {
      method: "POST",
      body: { token },
    }),
  members: (id: string, signal?: AbortSignal) =>
    data<Member[]>(`${org(id)}/members`, { signal }),
  invitations: (id: string, signal?: AbortSignal) =>
    data<Invitation[]>(`${org(id)}/invitations`, { signal }),
  invite: (id: string, body: { email: string; role: Exclude<Role, "OWNER"> }) =>
    data<Invitation>(`${org(id)}/invitations`, { method: "POST", body }),
  revokeInvite: (id: string, invitationId: string) =>
    authorized<void>(`${org(id)}/invitations/${invitationId}`, {
      method: "DELETE",
    }),
  changeRole: (id: string, memberId: string, role: Role) =>
    data<Member>(`${org(id)}/members/${memberId}`, {
      method: "PATCH",
      body: { role },
    }),
  removeMember: (id: string, memberId: string) =>
    authorized<void>(`${org(id)}/members/${memberId}`, { method: "DELETE" }),
  transfer: (id: string, memberId: string) =>
    data<Member>(`${org(id)}/ownership-transfer`, {
      method: "POST",
      body: { memberId },
    }),
  tags: (id: string, signal?: AbortSignal) =>
    data<Tag[]>(`${org(id)}/tags`, { signal }),
  addTag: (id: string, name: string) =>
    data<Tag>(`${org(id)}/tags`, { method: "POST", body: { name } }),
  renameTag: (id: string, tagId: string, name: string) =>
    data<Tag>(`${org(id)}/tags/${tagId}`, { method: "PATCH", body: { name } }),
  deleteTag: (id: string, tagId: string) =>
    authorized<void>(`${org(id)}/tags/${tagId}`, { method: "DELETE" }),
  summary: (id: string, signal?: AbortSignal) =>
    data<Summary>(`${org(id)}/analytics/summary`, { signal }),
  tickets: (id: string, query: URLSearchParams, signal?: AbortSignal) =>
    authorized<Page<Ticket>>(`${org(id)}/tickets?${query}`, { signal }),
  ticket: (id: string, ticketId: string, signal?: AbortSignal) =>
    data<Ticket>(ticket(id, ticketId), { signal }),
  createTicket: (id: string, body: TicketInput) =>
    data<Ticket>(`${org(id)}/tickets`, { method: "POST", body }),
  editTicket: (
    id: string,
    ticketId: string,
    version: number,
    body: TicketInput,
  ) =>
    data<Ticket>(ticket(id, ticketId), {
      method: "PATCH",
      body: { ...body, version },
    }),
  assign: (
    id: string,
    ticketId: string,
    version: number,
    assigneeMemberId: string | null,
  ) =>
    data<Ticket>(`${ticket(id, ticketId)}/assignee`, {
      method: "PUT",
      body: { version, assigneeMemberId },
    }),
  status: (id: string, ticketId: string, version: number, status: Status) =>
    data<Ticket>(`${ticket(id, ticketId)}/status`, {
      method: "PUT",
      body: { version, status },
    }),
  archive: (id: string, ticketId: string, version: number, archived: boolean) =>
    data<Ticket>(
      `${ticket(id, ticketId)}/${archived ? "archive" : "restore"}`,
      { method: "POST", body: { version } },
    ),
  activity: (
    id: string,
    ticketId: string,
    cursor?: string,
    signal?: AbortSignal,
  ) =>
    authorized<Page<Activity>>(
      `${ticket(id, ticketId)}/activity?${new URLSearchParams(cursor ? { cursor } : {})}`,
      { signal },
    ),
  comment: (
    id: string,
    ticketId: string,
    body: { body: string; visibility: Comment["visibility"] },
  ) =>
    data<Comment>(`${ticket(id, ticketId)}/comments`, { method: "POST", body }),
};
export function errorMessage(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "Unable to reach SupportFlow. Please try again.";
}
