import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AudioWaveform, CircleCheck, Headphones } from "lucide-react";
import { useForm } from "react-hook-form";
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { z } from "zod";
import { Field, Notice, Spinner, useToast } from "../components/ui";
import { api, authenticate, errorMessage } from "../lib/api";
import { sessionKey, useSession } from "../lib/session";

const email = z.email("Enter a valid email address.").max(254);
const password = z.string().min(12, "Use at least 12 characters.").max(128);
const secret = z.string().min(1, "Enter your password.").max(128);
const name = z.string().trim().min(1, "Enter your name.").max(100);
const formSchema = z.object({ email, password, displayName: name });
const loginSchema = formSchema
  .pick({ email: true, password: true })
  .extend({ password: secret });
const emailSchema = formSchema.pick({ email: true });
const verifySchema = z.object({ password });
const messages = {
  register:
    "Check your inbox for a verification link. You’ll need your registration password to verify.",
  "forgot-password":
    "If an account exists for this email, you’ll receive a reset link.",
  "resend-verification":
    "If this email needs verification, a new link will arrive shortly.",
};

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-icon">
        <AudioWaveform size={21} strokeWidth={2.8} />
      </span>
      <span>SupportFlow</span>
    </div>
  );
}

export function AuthLayout() {
  return (
    <div className="auth-layout">
      <aside className="auth-aside">
        <Brand />
        <div className="auth-story">
          <div className="auth-feature-icon">
            <Headphones size={28} />
          </div>
          <p className="auth-headline">A shared inbox for your support team.</p>
          <p>
            Assign requests, keep the conversation in one place, and see what
            needs attention.
          </p>
        </div>
        <svg
          className="auth-pattern"
          viewBox="0 0 560 280"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
        >
          {Array.from({ length: 9 }, (_, i) => (
            <path
              key={i}
              d={`M-30 ${220 + i * 12} C100 ${220 + i * 12} 150 ${60 + i * 12} 285 ${100 + i * 12} S450 ${125 + i * 12} 590 ${5 + i * 12}`}
              stroke="currentColor"
            />
          ))}
        </svg>
      </aside>
      <main className="auth-main">
        <div className="auth-mobile-brand">
          <Brand />
        </div>
        <div className="auth-form">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

function safeNext(state: unknown) {
  const next = (state as { next?: unknown } | null)?.next;
  return typeof next === "string" && /^\/(?!\/)[^\\]*$/.test(next) ? next : "/";
}

export function Login() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const session = useSession();
  const next = safeNext(location.state);
  const form = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
  });
  const login = useMutation({
    mutationFn: async (input: z.infer<typeof loginSchema>) => {
      await authenticate(input.email, input.password);
      return api.me();
    },
    onSuccess: (user) => {
      client.clear();
      client.setQueryData(sessionKey, user);
      void navigate(next, { replace: true });
    },
  });
  if (session.isPending) return <Spinner label="Checking your session" />;
  if (session.data) return <Navigate to={next} replace />;
  return (
    <>
      <h1>Sign in</h1>
      <p className="subtle">Access your SupportFlow workspace.</p>
      <form
        className="form-stack"
        noValidate
        onSubmit={form.handleSubmit((input) => login.mutate(input))}
      >
        <Field
          label="Email address"
          error={form.formState.errors.email?.message}
        >
          <input
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            {...form.register("email")}
          />
        </Field>
        <Field label="Password" error={form.formState.errors.password?.message}>
          <input
            type="password"
            autoComplete="current-password"
            {...form.register("password")}
          />
        </Field>
        <Link className="auth-forgot" to="/forgot-password">
          Forgot password?
        </Link>
        {login.isError && <Notice error message={errorMessage(login.error)} />}
        <button className="button primary full" disabled={login.isPending}>
          {login.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p className="auth-switch">
        New to SupportFlow?{" "}
        <Link to="/register" state={location.state}>
          Create an account
        </Link>
      </p>
    </>
  );
}

export function Register() {
  const location = useLocation();
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
  });
  const action = useMutation({
    mutationFn: (input: z.infer<typeof formSchema>) =>
      api.account("register", input),
  });
  return (
    <>
      <h1>Create an account</h1>
      <p className="subtle">
        Start a workspace or join one you’ve been invited to.
      </p>
      {action.isSuccess ? (
        <Confirmation message={messages.register} />
      ) : (
        <form
          className="form-stack"
          noValidate
          onSubmit={form.handleSubmit((input) => action.mutate(input))}
        >
          <Field
            label="Full name"
            error={form.formState.errors.displayName?.message}
          >
            <input autoComplete="name" {...form.register("displayName")} />
          </Field>
          <Field
            label="Email address"
            error={form.formState.errors.email?.message}
          >
            <input
              type="email"
              autoComplete="email"
              {...form.register("email")}
            />
          </Field>
          <Field
            label="Password"
            error={form.formState.errors.password?.message}
          >
            <input
              type="password"
              autoComplete="new-password"
              placeholder="At least 12 characters"
              {...form.register("password")}
            />
          </Field>
          {action.isError && (
            <Notice error message={errorMessage(action.error)} />
          )}
          <button className="button primary full" disabled={action.isPending}>
            Create account
          </button>
        </form>
      )}
      <p className="auth-switch">
        Already registered?{" "}
        <Link to="/login" state={location.state}>
          Sign in
        </Link>{" "}
        <span aria-hidden="true">·</span>{" "}
        <Link to="/resend-verification">Resend verification</Link>
      </p>
    </>
  );
}

function Confirmation({ message }: { message: string }) {
  return (
    <div className="auth-confirmation" role="status">
      <CircleCheck size={24} />
      <p>{message}</p>
    </div>
  );
}

export function AccountEmail({
  mode,
}: {
  mode: "forgot-password" | "resend-verification";
}) {
  const form = useForm<z.infer<typeof emailSchema>>({
    resolver: zodResolver(emailSchema),
  });
  const action = useMutation({
    mutationFn: (input: z.infer<typeof emailSchema>) =>
      api.account(mode, input),
  });
  return (
    <>
      <h1>
        {mode === "forgot-password"
          ? "Reset your password"
          : "Resend verification"}
      </h1>
      <p className="subtle">Enter the email address you used to register.</p>
      {action.isSuccess ? (
        <Confirmation message={messages[mode]} />
      ) : (
        <form
          className="form-stack"
          noValidate
          onSubmit={form.handleSubmit((input) => action.mutate(input))}
        >
          <Field
            label="Email address"
            error={form.formState.errors.email?.message}
          >
            <input
              type="email"
              autoComplete="email"
              {...form.register("email")}
            />
          </Field>
          {action.isError && (
            <Notice error message={errorMessage(action.error)} />
          )}
          <button className="button primary full" disabled={action.isPending}>
            Send email
          </button>
        </form>
      )}
      <p className="auth-switch">
        <Link to="/login">Back to sign in</Link>
      </p>
    </>
  );
}

function useLinkToken() {
  return new URLSearchParams(useLocation().hash.slice(1)).get("token") ?? "";
}

export function AccountToken({
  mode,
}: {
  mode: "verify-email" | "reset-password";
}) {
  const token = useLinkToken();
  const verifying = mode === "verify-email";
  const form = useForm<z.infer<typeof verifySchema>>({
    resolver: zodResolver(verifySchema),
  });
  const action = useMutation({
    mutationFn: (input: z.infer<typeof verifySchema>) =>
      api.account(mode, { ...input, token }),
  });
  return (
    <>
      <h1>{verifying ? "Verify your email" : "Choose a new password"}</h1>
      {!token ? (
        <Notice
          error
          message="The link is missing its token. Request a new email and open its link."
        />
      ) : action.isSuccess ? (
        <Confirmation
          message={
            verifying
              ? "Your email is verified. You can now sign in."
              : "Your password has been updated. Sign in with your new password."
          }
        />
      ) : (
        <form
          className="form-stack"
          noValidate
          onSubmit={form.handleSubmit((input) => action.mutate(input))}
        >
          <Field
            label={verifying ? "Registration password" : "New password"}
            error={form.formState.errors.password?.message}
          >
            <input
              type="password"
              autoComplete={verifying ? "current-password" : "new-password"}
              {...form.register("password")}
            />
          </Field>
          {action.isError && (
            <Notice error message={errorMessage(action.error)} />
          )}
          <button className="button primary full" disabled={action.isPending}>
            {verifying ? "Verify email" : "Save password"}
          </button>
        </form>
      )}
      <p className="auth-switch">
        <Link to="/login">Sign in</Link> <span aria-hidden="true">·</span>{" "}
        <Link to={verifying ? "/resend-verification" : "/forgot-password"}>
          Request a new link
        </Link>
      </p>
    </>
  );
}

export function AcceptInvitation() {
  const token = useLinkToken();
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const action = useMutation({
    mutationFn: () => api.acceptInvitation(token),
    onSuccess: async ({ organizationId }) => {
      await client.invalidateQueries({ queryKey: ["organizations"] });
      toast("Invitation accepted.");
      void navigate(`/w/${organizationId}`, { replace: true });
    },
  });
  return (
    <>
      <h1>Join a workspace</h1>
      <p className="subtle">
        Sign in with the email address that received the invitation.
      </p>
      {!token && (
        <Notice error message="This link is missing its invitation token." />
      )}
      {action.isError && <Notice error message={errorMessage(action.error)} />}
      <button
        className="button primary full"
        disabled={!token || action.isPending}
        onClick={() => action.mutate()}
      >
        Accept invitation
      </button>
      <p className="auth-switch">
        <Link to="/">Go to your workspaces</Link>
      </p>
    </>
  );
}
