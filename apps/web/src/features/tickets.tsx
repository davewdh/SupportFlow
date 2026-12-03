import { zodResolver } from "@hookform/resolvers/zod";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Archive,
  ChevronLeft,
  MessageSquare,
  Pencil,
  Search,
  Tag as TagIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { z } from "zod";
import {
  dateLabel,
  Empty,
  Field,
  initials,
  Notice,
  PageTitle,
  priorities,
  PriorityBadge,
  QueryError,
  Spinner,
  StatusBadge,
  statusNames,
  statuses,
  titleCase,
  useToast,
} from "../components/ui";
import {
  api,
  ApiError,
  type Activity,
  type Member,
  type Status,
  type Tag,
  type Ticket,
  type TicketInput,
} from "../lib/api";
import { useSession } from "../lib/session";
import { RequestExport } from "./operations";
import { TicketTable } from "./ticket-table";
import { scope, useWorkspace } from "./workspace";

const sorts = [
  ["createdAt:desc", "Newest first"],
  ["createdAt:asc", "Oldest first"],
  ["updatedAt:desc", "Recently updated"],
  ["priority:desc", "Highest priority"],
  ["dueAt:asc", "Due soonest"],
] as const;
const filterNames = [
  "q",
  "status",
  "priority",
  "assigneeMemberId",
  "tagId",
  "archived",
] as const;
export function useMembers(orgId: string) {
  return useQuery({
    queryKey: [...scope(orgId), "members"],
    queryFn: ({ signal }) => api.members(orgId, signal),
  });
}
export function useTags(orgId: string) {
  return useQuery({
    queryKey: [...scope(orgId), "tags"],
    queryFn: ({ signal }) => api.tags(orgId, signal),
  });
}

export function TicketQueue() {
  const { base, organization, canManage } = useWorkspace();
  const id = organization.id;
  const [params, setParams] = useSearchParams();
  const members = useMembers(id);
  const tags = useTags(id);
  const list = useInfiniteQuery({
    queryKey: [...scope(id), "tickets", params.toString()],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams(params);
      if (pageParam) query.set("cursor", pageParam);
      return api.tickets(id, query, signal);
    },
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
  });
  const tickets = list.data?.pages.flatMap((page) => page.data) ?? [];
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of filterNames) {
      const value = String(form.get(key) ?? "").trim();
      if (value) next.set(key, value);
    }
    const [sort, direction] = String(form.get("order")).split(":");
    if (sort && direction && (sort !== "createdAt" || direction !== "desc")) {
      next.set("sort", sort);
      next.set("direction", direction);
    }
    setParams(next);
  }
  return (
    <>
      <PageTitle
        title="Ticket queue"
        description="Search requests, see who owns them, and review their progress."
      >
        {canManage && <RequestExport filters={params} />}
      </PageTitle>
      <section className="card">
        <form className="filters" key={params.toString()} onSubmit={apply}>
          <label className="search-field">
            <Search size={17} />
            <input
              name="q"
              aria-label="Search tickets"
              placeholder="Search tickets…"
              defaultValue={params.get("q") ?? ""}
              maxLength={100}
            />
          </label>
          <select
            name="status"
            aria-label="Filter by status"
            defaultValue={params.get("status") ?? ""}
          >
            <option value="">All statuses</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {statusNames[status]}
              </option>
            ))}
          </select>
          <select
            name="priority"
            aria-label="Filter by priority"
            defaultValue={params.get("priority") ?? ""}
          >
            <option value="">All priorities</option>
            {priorities.map((priority) => (
              <option key={priority} value={priority}>
                {titleCase(priority)}
              </option>
            ))}
          </select>
          <select
            name="assigneeMemberId"
            aria-label="Filter by assignee"
            defaultValue={params.get("assigneeMemberId") ?? ""}
          >
            <option value="">All assignees</option>
            <option value="unassigned">Unassigned</option>
            {members.data?.map((member) => (
              <option key={member.id} value={member.id}>
                {member.user.displayName}
              </option>
            ))}
          </select>
          <select
            name="tagId"
            aria-label="Filter by tag"
            defaultValue={params.get("tagId") ?? ""}
          >
            <option value="">All tags</option>
            {tags.data?.map((tag) => (
              <option value={tag.id} key={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
          <select
            name="archived"
            aria-label="Filter by archive state"
            defaultValue={params.get("archived") ?? ""}
          >
            <option value="">Active</option>
            <option value="true">Archived</option>
          </select>
          <select
            name="order"
            aria-label="Sort tickets"
            defaultValue={`${params.get("sort") ?? "createdAt"}:${params.get("direction") ?? "desc"}`}
          >
            {sorts.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <button className="button secondary" type="submit">
            Apply filters
          </button>
          {params.size > 0 && (
            <button
              className="text-button"
              type="button"
              onClick={() => setParams({})}
            >
              Clear
            </button>
          )}
        </form>
        {list.isPending ? (
          <Spinner label="Loading tickets" />
        ) : list.isError && !tickets.length ? (
          <QueryError error={list.error} retry={() => void list.refetch()} />
        ) : tickets.length ? (
          <TicketTable
            tickets={tickets}
            base={base}
            members={members.data ?? []}
            timeZone={organization.timeZone}
          />
        ) : (
          <Empty
            title="No tickets found"
            description={
              params.size
                ? "Try changing or clearing your filters."
                : "Create a ticket to add a request to the queue."
            }
          />
        )}
        {(list.hasNextPage || list.isFetchNextPageError) && (
          <div className="table-footer">
            {list.isFetchNextPageError && <QueryError error={list.error} />}
            <button
              className="button secondary"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {list.isFetchingNextPage ? "Loading…" : "Load more tickets"}
            </button>
          </div>
        )}
      </section>
    </>
  );
}

const ticketSchema = z.object({
  subject: z.string().trim().min(1, "Enter a subject.").max(200),
  description: z.string().trim().min(1, "Describe the request.").max(10000),
  requesterName: z
    .string()
    .trim()
    .min(1, "Enter the requester’s name.")
    .max(100),
  requesterEmail: z.email("Enter a valid email address.").max(254),
  priority: z.enum(priorities),
  dueAt: z
    .string()
    .refine(
      (value) => !value || Number.isFinite(new Date(value).getTime()),
      "Enter a valid deadline.",
    ),
  tagIds: z.array(z.string()).max(25),
});
function localDateTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function TicketFormPage({ editing = false }: { editing?: boolean }) {
  const { base, organization, canManage } = useWorkspace();
  const { ticketId } = useParams();
  const tags = useTags(organization.id);
  const members = useMembers(organization.id);
  const session = useSession();
  const ticket = useTicket(organization.id, editing ? ticketId : undefined);
  const current = ticket.data;
  const ownId = members.data?.find(
    ({ user }) => user.id === session.data?.id,
  )?.id;
  const back = current ? `${base}/tickets/${current.id}` : `${base}/tickets`;
  return (
    <>
      <Link className="back-link" to={back}>
        <ChevronLeft size={16} />
        {editing ? "Back to ticket" : "Back to queue"}
      </Link>
      <PageTitle
        title={editing ? "Edit ticket" : "New ticket"}
        description="Record the request and the details your team needs to act."
      />
      {(editing && ticket.isPending) ||
      tags.isPending ||
      (editing && !canManage && members.isPending) ? (
        <Spinner label="Loading ticket form" />
      ) : ticket.isError ? (
        <QueryError error={ticket.error} retry={() => void ticket.refetch()} />
      ) : tags.isError ? (
        <QueryError error={tags.error} retry={() => void tags.refetch()} />
      ) : editing &&
        (!current ||
          current.archivedAt ||
          (!canManage && (!ownId || current.assigneeMemberId !== ownId))) ? (
        <Notice
          error
          message="You don’t have permission to edit this ticket."
        />
      ) : (
        <TicketForm
          key={current?.id ?? "new"}
          initial={current}
          tags={tags.data}
        />
      )}
    </>
  );
}

function TicketForm({ initial, tags }: { initial?: Ticket; tags: Tag[] }) {
  const { base, organization } = useWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const form = useForm<z.infer<typeof ticketSchema>>({
    resolver: zodResolver(ticketSchema),
    defaultValues: {
      subject: initial?.subject ?? "",
      description: initial?.description ?? "",
      requesterName: initial?.requesterName ?? "",
      requesterEmail: initial?.requesterEmail ?? "",
      priority: initial?.priority ?? "MEDIUM",
      dueAt: localDateTime(initial?.dueAt),
      tagIds: initial?.tags.map(({ tag }) => tag.id) ?? [],
    },
  });
  const [loadedVersion, setLoadedVersion] = useState(initial?.version);
  const save = useMutation({
    mutationFn: (input: z.infer<typeof ticketSchema>) => {
      const body: TicketInput = {
        ...input,
        dueAt: input.dueAt ? new Date(input.dueAt).toISOString() : null,
      };
      return initial && loadedVersion !== undefined
        ? api.editTicket(organization.id, initial.id, loadedVersion, body)
        : api.createTicket(organization.id, body);
    },
    onSuccess: async (ticket) => {
      await client.invalidateQueries({ queryKey: scope(organization.id) });
      toast(initial ? "Ticket updated." : `Ticket #${ticket.number} created.`);
      void navigate(`${base}/tickets/${ticket.id}`);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409 && initial) {
        void client.invalidateQueries({
          queryKey: [...scope(organization.id), "ticket", initial.id],
        });
      }
    },
  });
  return (
    <form
      className="card edit-card form-stack"
      noValidate
      onSubmit={form.handleSubmit((input) => save.mutate(input))}
    >
      <Field label="Subject" error={form.formState.errors.subject?.message}>
        <input
          placeholder="What does the customer need help with?"
          {...form.register("subject")}
        />
      </Field>
      <Field
        label="Description"
        error={form.formState.errors.description?.message}
      >
        <textarea rows={5} {...form.register("description")} />
      </Field>
      <div className="form-grid">
        <Field
          label="Requester name"
          error={form.formState.errors.requesterName?.message}
        >
          <input {...form.register("requesterName")} />
        </Field>
        <Field
          label="Requester email"
          error={form.formState.errors.requesterEmail?.message}
        >
          <input type="email" {...form.register("requesterEmail")} />
        </Field>
        <Field label="Priority">
          <select {...form.register("priority")}>
            {priorities.map((priority) => (
              <option key={priority} value={priority}>
                {titleCase(priority)}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Due date and time (local time)"
          error={form.formState.errors.dueAt?.message}
        >
          <input type="datetime-local" {...form.register("dueAt")} />
        </Field>
      </div>
      {tags.length > 0 && (
        <fieldset className="tag-options">
          <legend>Tags</legend>
          {tags.map((tag) => (
            <label key={tag.id}>
              <input
                type="checkbox"
                value={tag.id}
                {...form.register("tagIds")}
              />
              {tag.name}
            </label>
          ))}
        </fieldset>
      )}
      {form.formState.errors.tagIds?.message && (
        <Notice error message={form.formState.errors.tagIds.message} />
      )}
      {initial && loadedVersion !== initial.version ? (
        <Notice
          error
          message="This ticket changed while you were editing. Review the current version before saving."
          retry={() => {
            form.reset({
              ...initial,
              dueAt: localDateTime(initial.dueAt),
              tagIds: initial.tags.map(({ tag }) => tag.id),
            });
            setLoadedVersion(initial.version);
            save.reset();
          }}
        />
      ) : (
        save.isError && <QueryError error={save.error} />
      )}
      <div className="form-actions">
        <Link
          className="button secondary"
          to={initial ? `${base}/tickets/${initial.id}` : `${base}/tickets`}
        >
          Cancel
        </Link>
        <button
          className="button primary"
          disabled={
            save.isPending || (!!initial && loadedVersion !== initial.version)
          }
        >
          {initial ? "Save ticket" : "Create ticket"}
        </button>
      </div>
    </form>
  );
}

function useTicket(orgId: string, ticketId?: string) {
  return useQuery({
    queryKey: [...scope(orgId), "ticket", ticketId],
    queryFn: ({ signal }) => api.ticket(orgId, ticketId!, signal),
    enabled: !!ticketId,
    retry: false,
  });
}
const transitions: Record<Status, readonly Status[]> = {
  OPEN: ["IN_PROGRESS", "RESOLVED"],
  IN_PROGRESS: ["WAITING_FOR_CUSTOMER", "RESOLVED"],
  WAITING_FOR_CUSTOMER: ["IN_PROGRESS", "RESOLVED"],
  RESOLVED: ["CLOSED", "IN_PROGRESS"],
  CLOSED: ["IN_PROGRESS"],
};
export function TicketDetail() {
  const workspace = useWorkspace();
  const { base, organization, canManage } = workspace;
  const { ticketId } = useParams();
  const ticket = useTicket(organization.id, ticketId);
  const members = useMembers(organization.id);
  const session = useSession();
  if (ticket.isPending) return <Spinner label="Loading ticket" />;
  if (ticket.isError)
    return (
      <QueryError error={ticket.error} retry={() => void ticket.refetch()} />
    );
  const current = ticket.data;
  const own = members.data?.find(({ user }) => user.id === session.data?.id);
  const canEdit =
    !current.archivedAt &&
    (canManage || (!!own && current.assigneeMemberId === own.id));
  return (
    <>
      <Link className="back-link" to={`${base}/tickets`}>
        <ChevronLeft size={16} />
        Back to queue
      </Link>
      <PageTitle
        title={current.subject}
        description={`Ticket #${current.number} · Created ${dateLabel(current.createdAt, organization.timeZone)}`}
      >
        {canEdit && (
          <Link
            className="button secondary"
            to={`${base}/tickets/${current.id}/edit`}
          >
            <Pencil size={16} />
            Edit ticket
          </Link>
        )}
      </PageTitle>
      <div className="detail-layout">
        <div className="detail-main">
          <section className="card detail-card">
            <h2>Request</h2>
            <p className="body-text">{current.description}</p>
          </section>
          <Timeline ticket={current} members={members.data ?? []} />
        </div>
        <aside className="card detail-card ticket-properties">
          <h2>Ticket details</h2>
          <dl className="property-list">
            <div>
              <dt>Status</dt>
              <dd>
                <StatusBadge status={current.status} />
              </dd>
            </div>
            <div>
              <dt>Priority</dt>
              <dd>
                <PriorityBadge priority={current.priority} />
              </dd>
            </div>
            <div>
              <dt>Requester</dt>
              <dd>
                {current.requesterName}
                <small>{current.requesterEmail}</small>
              </dd>
            </div>
            <div>
              <dt>Due date</dt>
              <dd>
                {current.dueAt
                  ? dateLabel(current.dueAt, organization.timeZone)
                  : "No deadline"}
              </dd>
            </div>
            {current.tags.length > 0 && (
              <div>
                <dt>
                  <TagIcon size={14} />
                  Tags
                </dt>
                <dd className="flex flex-wrap gap-1">
                  {current.tags.map(({ tag }) => (
                    <span key={tag.id} className="tag">
                      {tag.name}
                    </span>
                  ))}
                </dd>
              </div>
            )}
          </dl>
          {members.isError ? (
            <QueryError
              error={members.error}
              retry={() => void members.refetch()}
            />
          ) : (
            <TicketControls
              ticket={current}
              members={members.data ?? []}
              ownId={own?.id}
              canEdit={canEdit}
            />
          )}
        </aside>
      </div>
    </>
  );
}
type Action =
  | { kind: "status"; value: Status }
  | { kind: "assign"; value: string | null }
  | { kind: "archive"; value: boolean };
function TicketControls({
  ticket,
  members,
  ownId,
  canEdit,
}: {
  ticket: Ticket;
  members: Member[];
  ownId?: string;
  canEdit: boolean;
}) {
  const { canManage, organization } = useWorkspace();
  const client = useQueryClient();
  const toast = useToast();
  const id = organization.id;
  const action = useMutation({
    mutationFn: (action: Action) => {
      switch (action.kind) {
        case "assign":
          return api.assign(id, ticket.id, ticket.version, action.value);
        case "status":
          return api.status(id, ticket.id, ticket.version, action.value);
        case "archive":
          return api.archive(id, ticket.id, ticket.version, action.value);
      }
    },
    onSuccess: async (updated) => {
      client.setQueryData([...scope(id), "ticket", ticket.id], updated);
      await client.invalidateQueries({ queryKey: scope(id) });
      toast("Ticket updated.");
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409)
        void client.invalidateQueries({
          queryKey: [...scope(id), "ticket", ticket.id],
        });
    },
  });
  const assignee = members.find(({ id }) => id === ticket.assigneeMemberId);
  return (
    <div className="form-stack ticket-controls">
      {!ticket.archivedAt && canManage ? (
        <Field label="Assignee">
          <select
            disabled={action.isPending}
            value={ticket.assigneeMemberId ?? ""}
            onChange={(event) =>
              action.mutate({
                kind: "assign",
                value: event.target.value || null,
              })
            }
          >
            <option value="">Unassigned</option>
            {ticket.assigneeMemberId && !assignee && (
              <option value={ticket.assigneeMemberId}>Former member</option>
            )}
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.user.displayName}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <div className="assignee-label">
          <span>Assignee</span>
          <strong>
            {assignee?.user.displayName ??
              (ticket.assigneeMemberId ? "Former member" : "Unassigned")}
          </strong>
        </div>
      )}
      {!ticket.archivedAt &&
        !ticket.assigneeMemberId &&
        ownId &&
        !canManage && (
          <button
            className="button secondary"
            disabled={action.isPending}
            onClick={() => action.mutate({ kind: "assign", value: ownId })}
          >
            Assign to me
          </button>
        )}
      {canEdit && (ticket.status !== "CLOSED" || canManage) && (
        <Field label="Change status">
          <select
            value={ticket.status}
            disabled={action.isPending}
            onChange={(event) =>
              action.mutate({
                kind: "status",
                value: event.target.value as Status,
              })
            }
          >
            <option value={ticket.status}>{statusNames[ticket.status]}</option>
            {transitions[ticket.status].map((status) => (
              <option key={status} value={status}>
                {statusNames[status]}
              </option>
            ))}
          </select>
        </Field>
      )}
      {ticket.archivedAt && <Notice message="This ticket is archived." />}
      {canManage && (
        <button
          className="button secondary"
          disabled={action.isPending}
          onClick={() =>
            action.mutate({ kind: "archive", value: !ticket.archivedAt })
          }
        >
          <Archive size={16} />
          {ticket.archivedAt ? "Restore ticket" : "Archive ticket"}
        </button>
      )}
      {action.isError && <QueryError error={action.error} />}
    </div>
  );
}

const commentInput = z.object({
  body: z.string().trim().min(1, "Enter a message.").max(10000),
  visibility: z.enum(["INTERNAL", "PUBLIC"]),
});
const activityNames: Record<string, string> = {
  TICKET_CREATED: "created the ticket",
  TICKET_UPDATED: "edited the ticket",
  TICKET_ARCHIVED: "archived the ticket",
  TICKET_RESTORED: "restored the ticket",
  ASSIGNMENT_CHANGED: "changed the assignee",
  STATUS_CHANGED: "changed the status",
};

function describeActivity(activity: Activity, names: Map<string, string>) {
  if (activity.type === "STATUS_CHANGED")
    return `changed the status to ${statusNames[activity.details.next as Status] ?? "another status"}`;
  if (activity.type === "ASSIGNMENT_CHANGED")
    return activity.details.next
      ? `assigned the ticket to ${names.get(activity.details.next) ?? "a former member"}`
      : "unassigned the ticket";
  return activityNames[activity.type] ?? "updated the ticket";
}
function Timeline({ ticket, members }: { ticket: Ticket; members: Member[] }) {
  const { organization } = useWorkspace();
  const id = organization.id;
  const key = [...scope(id), "activity", ticket.id];
  const client = useQueryClient();
  const toast = useToast();
  const activity = useInfiniteQuery({
    queryKey: key,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      api.activity(id, ticket.id, pageParam, signal),
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
  });
  const form = useForm<z.infer<typeof commentInput>>({
    resolver: zodResolver(commentInput),
    defaultValues: { body: "", visibility: "INTERNAL" },
  });
  const post = useMutation({
    mutationFn: (input: z.infer<typeof commentInput>) =>
      api.comment(id, ticket.id, input),
    onSuccess: async (_, input) => {
      form.reset({ body: "", visibility: input.visibility });
      await client.invalidateQueries({ queryKey: key });
      toast("Message saved.");
    },
  });
  const names = new Map(members.map(({ id, user }) => [id, user.displayName]));
  const events = activity.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <section className="card detail-card">
      <h2 className="flex items-center gap-2">
        <MessageSquare size={18} />
        Activity
      </h2>
      {activity.isPending ? (
        <Spinner label="Loading activity" />
      ) : activity.isError && !events.length ? (
        <QueryError
          error={activity.error}
          retry={() => void activity.refetch()}
        />
      ) : events.length === 0 ? (
        <Empty
          title="No activity yet"
          description="Updates and notes will appear here."
        />
      ) : (
        <ol className="timeline">
          {events.map((event) => {
            const author =
              event.comment?.author.user.displayName ??
              names.get(event.actorMemberId) ??
              "Former member";
            return (
              <li key={event.id}>
                <span className="avatar small">{initials(author)}</span>
                <div>
                  <div className="event-byline">
                    <strong>{author}</strong>{" "}
                    {event.comment ? (
                      <span className="tag">
                        {event.comment.visibility === "INTERNAL"
                          ? "Internal note"
                          : "Public reply"}
                      </span>
                    ) : (
                      <span>{describeActivity(event, names)}</span>
                    )}
                    <time dateTime={event.createdAt}>
                      {dateLabel(event.createdAt, organization.timeZone)}
                    </time>
                  </div>
                  {event.comment && (
                    <p className="body-text">{event.comment.body}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {activity.isFetchNextPageError && <QueryError error={activity.error} />}
      {activity.hasNextPage && (
        <button
          className="button secondary"
          onClick={() => void activity.fetchNextPage()}
          disabled={activity.isFetchingNextPage}
        >
          Load more activity
        </button>
      )}
      {!ticket.archivedAt && (
        <form
          className="form-stack comment-form"
          noValidate
          onSubmit={form.handleSubmit((input) => post.mutate(input))}
        >
          <Field label="Message type">
            <select {...form.register("visibility")}>
              <option value="INTERNAL">Internal note</option>
              <option value="PUBLIC">Public reply</option>
            </select>
          </Field>
          <Field label="Message" error={form.formState.errors.body?.message}>
            <textarea rows={3} {...form.register("body")} />
          </Field>
          {form.watch("visibility") === "PUBLIC" && (
            <p className="secondary-text">
              Public replies are saved and queued for email delivery to the
              requester.
            </p>
          )}
          {post.isError && <QueryError error={post.error} />}
          <button
            className="button primary self-start"
            disabled={post.isPending}
          >
            Save message
          </button>
        </form>
      )}
    </section>
  );
}
