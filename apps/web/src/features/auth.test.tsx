import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "../app";
import { clearSession } from "../lib/api";

afterEach(() => {
  cleanup();
  clearSession();
  vi.unstubAllGlobals();
});

function renderApp(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function response(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("account screens", () => {
  it("validates account creation without submitting bad input", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderApp("/register");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Enter your name.")).toBeTruthy();
    expect(screen.getByText("Enter a valid email address.")).toBeTruthy();
    expect(screen.getByText("Use at least 12 characters.")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("redirects a signed-out visitor from a protected route and shows login errors", async () => {
    const fetch = vi.fn<(path: string) => Promise<Response>>(async () =>
      response({ error: { message: "Invalid credentials" } }, 401),
    );
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderApp("/workspaces/new");
    expect(
      await screen.findByRole("heading", { name: "Sign in" }),
    ).toBeTruthy();
    await user.type(
      screen.getByLabelText("Email address"),
      "agent@example.test",
    );
    await user.type(screen.getByLabelText("Password"), "bad-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Invalid credentials",
    );
    expect(
      fetch.mock.calls.some(([path]) => path === "/api/v1/auth/login"),
    ).toBe(true);
  });
});
