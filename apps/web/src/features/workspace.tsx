import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AppWindow,
  CircleCheck,
  Clock3,
  Inbox,
  FileDown,
  ShieldCheck,
  LayoutDashboard,
  LogOut,
  Plus,
  Settings,
  Ticket,
  Users,
} from "lucide-react";
import { lazy, Suspense } from "react";
import { useForm } from "react-hook-form";
import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router-dom";
import { z } from "zod";
import {
  Empty,
  Field,
  initials,
  PageTitle,
  QueryError,
  Spinner,
  titleCase,
  useToast,
} from "../components/ui";
import { api, logout, type Membership } from "../lib/api";
import { sessionKey, useSession } from "../lib/session";
import { Brand } from "./auth";
import { WorkspaceNotifications } from "./live-notifications";
import { TicketTable } from "./ticket-table";

export const orgsKey = ["organizations"];
export const scope = (orgId: string) => ["org", orgId] as const;
export const timeZone = z
  .string()
  .min(1, "Enter a time zone.")
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return !/^[+-]/.test(value);
    } catch {
      return false;
    }
  }, "Use a time zone such as America/Toronto.");
export const workspaceForm = z.object({
  name: z.string().trim().min(1, "Enter a workspace name.").max(100),
  timeZone,
});
export type Workspace = Membership & { base: string; canManage: boolean };
export function useWorkspace() {
  return useOutletContext<Workspace>();
}

function useOrganizations() {
  return useQuery({
    queryKey: orgsKey,
    queryFn: ({ signal }) => api.organizations(signal),
  });
}

function useLogOut() {
  const client = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      client.clear();
      client.setQueryData(sessionKey, null);
      void navigate("/login", { replace: true });
    },
  });
}

export function Home() {
  const organizations = useOrganizations();
  if (organizations.isPending) return <Spinner label="Loading workspaces" />;
  if (organizations.isError)
    return (
      <QueryError
        error={organizations.error}
        retry={() => void organizations.refetch()}
      />
    );
  const first = organizations.data[0];
  return (
    <Navigate
      to={first ? `/w/${first.organization.id}` : "/workspaces/new"}
      replace
    />
  );
}

export function NewWorkspace() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const signOut = useLogOut();
  const form = useForm<z.infer<typeof workspaceForm>>({
    resolver: zodResolver(workspaceForm),
    defaultValues: {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
  const create = useMutation({
    mutationFn: api.createOrg,
    onSuccess: (organization) => {
      client.setQueryData<Membership[]>(orgsKey, (current = []) => [
        ...current,
        { organization, role: "OWNER" },
      ]);
      toast("Workspace created.");
      void navigate(`/w/${organization.id}`, { replace: true });
    },
  });
  return (
    <>
      <h1>Create a workspace</h1>
      <p className="subtle">Set up your team’s shared ticket queue.</p>
      <form
        className="form-stack"
        noValidate
        onSubmit={form.handleSubmit((input) => create.mutate(input))}
      >
        <Field
          label="Workspace name"
          error={form.formState.errors.name?.message}
        >
          <input autoComplete="organization" {...form.register("name")} />
        </Field>
        <Field
          label="Time zone"
          error={form.formState.errors.timeZone?.message}
        >
          <input {...form.register("timeZone")} />
        </Field>
        {create.isError && <QueryError error={create.error} />}
        <button className="button primary full" disabled={create.isPending}>
          Create workspace
        </button>
      </form>
      <div className="auth-switch flex gap-4">
        <Link to="/">Your workspaces</Link>
        <button className="text-button" onClick={() => signOut.mutate()}>
          Sign out
        </button>
      </div>
      {signOut.isError && <QueryError error={signOut.error} />}
    </>
  );
}

const Analytics = lazy(() => import("./analytics"));

const links = [
  { to: "", label: "Overview", icon: LayoutDashboard },
  { to: "/tickets", label: "Ticket queue", icon: Inbox },
  { to: "/team", label: "Team", icon: Users },
  { to: "/settings", label: "Settings", icon: Settings },
  { to: "/reports", label: "Reports", icon: FileDown },
  { to: "/audit", label: "Audit log", icon: ShieldCheck },
] as const;
export function WorkspaceShell() {
  const { orgId } = useParams();
  const navigate = useNavigate();
  const organizations = useOrganizations();
  const session = useSession();
  const signOut = useLogOut();
  if (organizations.isPending) return <Spinner label="Loading workspaces" />;
  if (organizations.isError)
    return (
      <QueryError
        error={organizations.error}
        retry={() => void organizations.refetch()}
      />
    );
  const membership = organizations.data.find(
    ({ organization }) => organization.id === orgId,
  );
  if (!membership || !orgId)
    return (
      <main className="standalone">
        <Empty
          title="Workspace unavailable"
          description="This workspace is missing or your access has changed."
        />
        <Link className="button primary" to="/">
          Go to your workspaces
        </Link>
      </main>
    );
  const { organization, role } = membership;
  const base = `/w/${orgId}`;
  const visibleLinks = links.filter(({ to }) =>
    to === "/audit"
      ? role === "OWNER" || role === "ADMIN"
      : to === "/reports"
        ? role !== "AGENT"
        : true,
  );
  const context: Workspace = {
    ...membership,
    base,
    canManage: role !== "AGENT",
  };
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link
          to={base}
          className="brand-link"
          aria-label="SupportFlow overview"
        >
          <Brand />
        </Link>
        <label className="workspace-picker">
          <span className="workspace-icon">
            <AppWindow size={17} />
          </span>
          <select
            aria-label="Switch workspace"
            value={orgId}
            onChange={(event) =>
              void navigate(
                event.target.value === "new"
                  ? "/workspaces/new"
                  : `/w/${event.target.value}`,
              )
            }
          >
            {organizations.data.map(({ organization: item }) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
            <option value="new">Create workspace</option>
          </select>
        </label>
        <nav className="navigation" aria-label="Workspace navigation">
          {visibleLinks.map(({ to, label, icon: Icon }) => (
            <NavLink key={label} to={base + to} end={!to}>
              <Icon size={18} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-user">
          <Link
            to={`${base}/profile`}
            className="profile-link"
            aria-label="Your profile"
          >
            <span className="avatar">
              {initials(session.data?.displayName ?? "")}
            </span>
            <span>
              <strong>{session.data?.displayName}</strong>
              <small>{titleCase(role)}</small>
            </span>
          </Link>
          <button
            className="icon-button"
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
            aria-label="Sign out"
          >
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      <div className="workspace-main">
        <div className="workspace-bar">
          <span>{organization.name}</span>
          <div className="flex items-center gap-2">
            <WorkspaceNotifications id={orgId} base={base} />
            <Link className="button primary compact" to={`${base}/tickets/new`}>
              <Plus size={16} />
              New ticket
            </Link>
          </div>
        </div>
        {signOut.isError && (
          <div className="workspace-content pb-0">
            <QueryError error={signOut.error} />
          </div>
        )}
        <main className="workspace-content">
          <Outlet key={orgId} context={context} />
        </main>
      </div>
    </div>
  );
}

const metrics = [
  {
    key: "total",
    label: "Total tickets",
    icon: Ticket,
    className: "metric-purple",
  },
  { key: "open", label: "Open tickets", icon: Inbox, className: "metric-blue" },
  {
    key: "resolved",
    label: "Resolved tickets",
    icon: CircleCheck,
    className: "metric-green",
  },
  {
    key: "overdue",
    label: "Overdue tickets",
    icon: Clock3,
    className: "metric-orange",
  },
] as const;
export function Dashboard() {
  const { organization, base, canManage } = useWorkspace();
  const key = scope(organization.id);
  const summary = useQuery({
    queryKey: [...key, "summary"],
    queryFn: ({ signal }) => api.summary(organization.id, signal),
  });
  const recent = useQuery({
    queryKey: [...key, "recent"],
    queryFn: ({ signal }) =>
      api.tickets(organization.id, new URLSearchParams({ limit: "5" }), signal),
  });
  return (
    <>
      <PageTitle
        title="Overview"
        description="Track your workspace’s support queue at a glance."
      />
      {summary.isPending ? (
        <Spinner label="Loading ticket counts" />
      ) : summary.isError ? (
        <QueryError
          error={summary.error}
          retry={() => void summary.refetch()}
        />
      ) : (
        <div className="metrics">
          {metrics.map(({ key, label, icon: Icon, className }) => (
            <article className="metric card" key={key}>
              <span className={`metric-icon ${className}`}>
                <Icon size={19} />
              </span>
              <div>
                <p>{label}</p>
                <strong>{summary.data[key]}</strong>
              </div>
            </article>
          ))}
        </div>
      )}
      <section className="card dashboard-table">
        <div className="section-heading">
          <div>
            <h2>Recent tickets</h2>
            <p>Latest requests in this workspace.</p>
          </div>
          <Link to={`${base}/tickets`} className="button secondary">
            View queue
          </Link>
        </div>
        {recent.isPending ? (
          <Spinner label="Loading recent tickets" />
        ) : recent.isError ? (
          <QueryError
            error={recent.error}
            retry={() => void recent.refetch()}
          />
        ) : recent.data.data.length ? (
          <TicketTable
            tickets={recent.data.data}
            base={base}
            timeZone={organization.timeZone}
          />
        ) : (
          <Empty
            title="No tickets yet"
            description="Create a ticket to start tracking customer requests."
          />
        )}
      </section>
      {canManage && (
        <Suspense fallback={<Spinner label="Loading analytics" />}>
          <Analytics />
        </Suspense>
      )}
    </>
  );
}
