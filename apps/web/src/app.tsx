import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { Empty, Spinner, ToastProvider } from "./components/ui";
import {
  AcceptInvitation,
  AccountEmail,
  AccountToken,
  AuthLayout,
  Login,
  Register,
} from "./features/auth";
import {
  Dashboard,
  Home,
  NewWorkspace,
  WorkspaceShell,
} from "./features/workspace";
import { Protected } from "./lib/session";

const Team = lazy(() =>
  import("./features/team").then(({ Team }) => ({ default: Team })),
);
const SettingsPage = lazy(() =>
  import("./features/settings").then(({ SettingsPage }) => ({
    default: SettingsPage,
  })),
);
const Profile = lazy(() =>
  import("./features/settings").then(({ Profile }) => ({ default: Profile })),
);
const TicketQueue = lazy(() =>
  import("./features/tickets").then(({ TicketQueue }) => ({
    default: TicketQueue,
  })),
);
const TicketFormPage = lazy(() =>
  import("./features/tickets").then(({ TicketFormPage }) => ({
    default: TicketFormPage,
  })),
);
const TicketDetail = lazy(() =>
  import("./features/tickets").then(({ TicketDetail }) => ({
    default: TicketDetail,
  })),
);
const NotificationsPage = lazy(() =>
  import("./features/operations").then(({ NotificationsPage }) => ({
    default: NotificationsPage,
  })),
);
const ReportsPage = lazy(() =>
  import("./features/operations").then(({ ReportsPage }) => ({
    default: ReportsPage,
  })),
);
const AuditPage = lazy(() =>
  import("./features/operations").then(({ AuditPage }) => ({
    default: AuditPage,
  })),
);

function NotFound() {
  return (
    <main className="standalone">
      <Empty
        title="Page not found"
        description="The address may have changed or the page may have been removed."
      />
      <Link to="/" className="button primary">
        Go to your workspaces
      </Link>
    </main>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route
          path="/forgot-password"
          element={<AccountEmail mode="forgot-password" />}
        />
        <Route
          path="/resend-verification"
          element={<AccountEmail mode="resend-verification" />}
        />
        <Route
          path="/verify-email"
          element={<AccountToken mode="verify-email" />}
        />
        <Route
          path="/reset-password"
          element={<AccountToken mode="reset-password" />}
        />
      </Route>
      <Route element={<Protected />}>
        <Route index element={<Home />} />
        <Route element={<AuthLayout />}>
          <Route path="/workspaces/new" element={<NewWorkspace />} />
          <Route path="/accept-invitation" element={<AcceptInvitation />} />
        </Route>
        <Route path="/w/:orgId" element={<WorkspaceShell />}>
          <Route index element={<Dashboard />} />
          <Route path="tickets" element={<TicketQueue />} />
          <Route path="tickets/new" element={<TicketFormPage />} />
          <Route path="tickets/:ticketId" element={<TicketDetail />} />
          <Route
            path="tickets/:ticketId/edit"
            element={<TicketFormPage editing />}
          />
          <Route path="team" element={<Team />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="profile" element={<Profile />} />
        </Route>
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

const client = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 20_000, retry: false },
    mutations: { retry: false },
  },
});

export function App() {
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <ToastProvider>
          <Suspense fallback={<Spinner label="Loading page" />}>
            <AppRoutes />
          </Suspense>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
