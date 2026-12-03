import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  dateLabel,
  Empty,
  Field,
  PageTitle,
  QueryError,
  Spinner,
  titleCase,
  useToast,
} from "../components/ui";
import { api } from "../lib/api";
import { useNotifications } from "./live-notifications";
import { scope, useWorkspace } from "./workspace";

const eventNames: Record<string, string> = {
  TICKET_CREATED: "A ticket was created",
  ASSIGNMENT_CHANGED: "A ticket was assigned to you",
  STATUS_CHANGED: "A ticket changed status",
  COMMENT_ADDED: "A ticket has a new message",
  DEADLINE_REMINDER: "A ticket is due within 24 hours",
  TICKET_OVERDUE: "A ticket is overdue",
};
const readable = (value: string) => titleCase(value.replaceAll("_", " "));

export function NotificationsPage() {
  const { base, organization } = useWorkspace();
  const query = useNotifications(organization.id);
  const client = useQueryClient();
  const mark = useMutation({
    mutationFn: (id: string) => api.notificationRead(organization.id, id),
    onSuccess: () =>
      client.invalidateQueries({
        queryKey: [...scope(organization.id), "notifications"],
      }),
  });
  const items = query.data?.pages.flatMap(({ data }) => data) ?? [];
  return (
    <>
      <PageTitle
        title="Notifications"
        description="Review new tickets, assignments, replies, and deadline alerts."
      />
      <section className="card">
        {mark.isError && <QueryError error={mark.error} />}
        {query.isPending ? (
          <Spinner label="Loading notifications" />
        ) : query.isError && !items.length ? (
          <QueryError error={query.error} retry={() => void query.refetch()} />
        ) : !items.length ? (
          <Empty
            title="You’re caught up"
            description="New workspace notifications will appear here."
          />
        ) : (
          <ul className="operations-list">
            {items.map((item) => (
              <li key={item.id}>
                <div>
                  <Link
                    to={`${base}/tickets/${item.event.resourceId}`}
                    className="ticket-link"
                    onClick={() => {
                      if (!item.readAt) mark.mutate(item.id);
                    }}
                  >
                    <strong>
                      {eventNames[item.event.kind] ?? readable(item.event.kind)}
                    </strong>
                  </Link>
                  <p className="secondary-text">
                    {dateLabel(item.createdAt, organization.timeZone)}
                  </p>
                </div>
                {!item.readAt && (
                  <button
                    className="button secondary"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate(item.id)}
                  >
                    Mark as read
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {query.isFetchNextPageError && <QueryError error={query.error} />}
        {query.hasNextPage && (
          <div className="table-footer">
            <button
              className="button secondary"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              Load more
            </button>
          </div>
        )}
      </section>
    </>
  );
}

export function AuditPage() {
  const { organization, role } = useWorkspace();
  const allowed = role === "OWNER" || role === "ADMIN";
  const [filters, setFilters] = useState<Record<string, string>>({});
  const audit = useInfiniteQuery({
    queryKey: [...scope(organization.id), "audit", filters],
    initialPageParam: "",
    enabled: allowed,
    queryFn: ({ pageParam, signal }) =>
      api.audit(organization.id, pageParam, filters, signal),
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
  });
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const action = String(values.get("action") ?? "");
    const from = String(values.get("from") ?? "");
    const to = String(values.get("to") ?? "");
    setFilters({
      ...(action ? { action } : {}),
      ...(from ? { from: new Date(from).toISOString() } : {}),
      ...(to ? { to: new Date(to).toISOString() } : {}),
    });
  }
  const entries = audit.data?.pages.flatMap(({ data }) => data) ?? [];
  if (!allowed)
    return (
      <Empty
        title="Audit log unavailable"
        description="Workspace owners and administrators can view the audit log."
      />
    );
  return (
    <>
      <PageTitle
        title="Audit log"
        description="Review who made changes to tickets and workspace settings."
      />
      <section className="card">
        <form className="filters" onSubmit={apply}>
          <Field label="Action">
            <select name="action">
              <option value="">All actions</option>
              {[
                "TICKET_CREATED",
                "TICKET_UPDATED",
                "TICKET_ARCHIVED",
                "TICKET_RESTORED",
                "ASSIGNMENT_CHANGED",
                "STATUS_CHANGED",
                "COMMENT_ADDED",
                "MEMBER_ROLE_CHANGED",
                "MEMBER_REMOVED",
                "INVITATION_CREATED",
                "INVITATION_ACCEPTED",
                "INVITATION_REVOKED",
                "ORGANIZATION_UPDATED",
                "OWNERSHIP_TRANSFERRED",
                "TAG_CREATED",
                "TAG_UPDATED",
                "TAG_REMOVED",
                "REPORT_REQUESTED",
              ].map((action) => (
                <option key={action} value={action}>
                  {readable(action)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="From (local time)">
            <input type="datetime-local" name="from" />
          </Field>
          <Field label="Before (local time)">
            <input type="datetime-local" name="to" />
          </Field>
          <button className="button secondary self-end">Apply filters</button>
        </form>
        {audit.isPending ? (
          <Spinner label="Loading audit log" />
        ) : audit.isError && !entries.length ? (
          <QueryError error={audit.error} retry={() => void audit.refetch()} />
        ) : !entries.length ? (
          <Empty
            title="No matching audit events"
            description="Change the filters or try again after workspace activity."
          />
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Actor</th>
                  <th>Time</th>
                  <th>Resource ID</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{readable(entry.action)}</td>
                    <td>{entry.actor.user.displayName}</td>
                    <td>
                      {new Date(entry.createdAt).toLocaleString(undefined, {
                        timeZone: organization.timeZone,
                      })}
                    </td>
                    <td className="font-mono">{entry.resourceId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {audit.isFetchNextPageError && <QueryError error={audit.error} />}
        {audit.hasNextPage && (
          <div className="table-footer">
            <button
              className="button secondary"
              disabled={audit.isFetchingNextPage}
              onClick={() => void audit.fetchNextPage()}
            >
              Load more
            </button>
          </div>
        )}
      </section>
    </>
  );
}

export function RequestExport({ filters }: { filters: URLSearchParams }) {
  const { base, organization } = useWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const action = useMutation({
    mutationFn: () => {
      const selected: Record<string, string> = {};
      for (const key of [
        "q",
        "status",
        "priority",
        "assigneeMemberId",
        "tagId",
        "archived",
        "createdFrom",
        "createdTo",
      ]) {
        const value = filters.get(key);
        if (value) selected[key] = value;
      }
      return api.requestReport(organization.id, selected);
    },
    onSuccess: async () => {
      await client.invalidateQueries({
        queryKey: [...scope(organization.id), "reports"],
      });
      toast("CSV report requested.");
      void navigate(`${base}/reports`);
    },
  });
  return (
    <div className="content-stack">
      <button
        className="button secondary"
        disabled={action.isPending}
        onClick={() => action.mutate()}
      >
        <Download size={16} />
        Export CSV
      </button>
      {action.isError && <QueryError error={action.error} />}
    </div>
  );
}

export function ReportsPage() {
  const { organization, canManage, base } = useWorkspace();
  const reports = useInfiniteQuery({
    queryKey: [...scope(organization.id), "reports"],
    initialPageParam: "",
    enabled: canManage,
    queryFn: ({ pageParam, signal }) =>
      api.reports(organization.id, pageParam, signal),
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
    refetchInterval: (query) =>
      query.state.data?.pages.some(({ data }) =>
        data.some(
          (report) =>
            report.status === "PENDING" &&
            Date.parse(report.expiresAt) > Date.now(),
        ),
      )
        ? 2500
        : false,
  });
  const download = useMutation({
    mutationFn: (id: string) => api.downloadReport(organization.id, id),
    onSuccess: (file) => {
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "supportflow-tickets.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const items = reports.data?.pages.flatMap(({ data }) => data) ?? [];
  if (!canManage)
    return (
      <Empty
        title="Reports unavailable"
        description="Workspace managers, admins, and owners can request reports."
      />
    );
  return (
    <>
      <PageTitle
        title="CSV reports"
        description="Download exports you requested from the ticket queue. Reports expire after 24 hours."
      >
        <Link className="button secondary" to={`${base}/tickets`}>
          View queue
        </Link>
      </PageTitle>
      <section className="card">
        {download.isError && <QueryError error={download.error} />}
        {reports.isPending ? (
          <Spinner label="Loading reports" />
        ) : reports.isError && !items.length ? (
          <QueryError
            error={reports.error}
            retry={() => void reports.refetch()}
          />
        ) : !items.length ? (
          <Empty
            title="No exports yet"
            description="Use Export CSV in the ticket queue to generate your first report."
          />
        ) : (
          <ul className="operations-list">
            {items.map((report) => {
              const expired = Date.parse(report.expiresAt) <= Date.now();
              return (
                <li key={report.id}>
                  <div className="flex items-center gap-3">
                    <FileText size={18} />
                    <div>
                      <strong>Ticket export</strong>
                      <p className="secondary-text">
                        {dateLabel(report.createdAt, organization.timeZone)} ·{" "}
                        {expired
                          ? "Expired"
                          : report.status === "FAILED"
                            ? "Failed. Try a narrower filter."
                            : readable(report.status)}
                      </p>
                    </div>
                  </div>
                  {!expired && report.status === "READY" && (
                    <button
                      className="button secondary"
                      disabled={download.isPending}
                      onClick={() => download.mutate(report.id)}
                    >
                      <Download size={16} />
                      Download CSV
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {reports.isFetchNextPageError && <QueryError error={reports.error} />}
        {reports.hasNextPage && (
          <div className="table-footer">
            <button
              className="button secondary"
              disabled={reports.isFetchingNextPage}
              onClick={() => void reports.fetchNextPage()}
            >
              Load more
            </button>
          </div>
        )}
      </section>
    </>
  );
}
