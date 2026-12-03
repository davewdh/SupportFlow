import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

const password = "E2E testing passphrase";

async function mailLink(
  request: APIRequestContext,
  email: string,
  action: string,
) {
  const params = new URLSearchParams({ query: `to:"${email}" "${action}"` });
  const url = `http://127.0.0.1:8025/view/latest.txt?${params}`;
  await expect.poll(async () => (await request.get(url)).status()).toBe(200);
  const message = await (await request.get(url)).text();
  const link = message.match(
    new RegExp(`http://127\\.0\\.0\\.1:4373/${action}#token=[A-Za-z0-9_-]+`),
  )?.[0];
  if (!link)
    throw new Error(`No ${action} link was found in the test mailbox.`);
  return link;
}

async function register(
  page: Page,
  request: APIRequestContext,
  name: string,
  email: string,
) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText("Check your inbox", { exact: false }),
  ).toBeVisible();
  await page.goto(await mailLink(request, email, "verify-email"));
  await page.getByLabel("Registration password").fill(password);
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(
    page.getByText("Your email is verified.", { exact: false }),
  ).toBeVisible();
}

async function login(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("owner creates a workspace, invites an agent, assigns a ticket, and sees the agent resolve it", async ({
  page,
  browser,
  request,
}) => {
  const suffix = randomUUID();
  const ownerEmail = `owner.${suffix}@example.test`;
  const agentEmail = `agent.${suffix}@example.test`;
  await register(page, request, "Morgan Owner", ownerEmail);
  await page.goto("/login");
  await login(page, ownerEmail);
  await page.getByLabel("Workspace name").fill("Harbour Support");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.getByRole("link", { name: "Team", exact: true }).click();
  await page.getByLabel("Email address").fill(agentEmail);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText(agentEmail, { exact: true })).toBeVisible();

  const agentContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  try {
    const agentPage = await agentContext.newPage();
    await register(agentPage, request, "Alex Agent", agentEmail);
    await agentPage.goto(
      await mailLink(request, agentEmail, "accept-invitation"),
    );
    await login(agentPage, agentEmail);
    await agentPage.getByRole("button", { name: "Accept invitation" }).click();
    await expect(
      agentPage.getByRole("heading", { name: "Overview" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "New ticket" }).click();
    await page.getByLabel("Subject").fill("Mailbox access");
    await page
      .getByLabel("Description")
      .fill("Customer cannot access their shared mailbox.");
    await page.getByLabel("Requester name").fill("Jamie Customer");
    await page.getByLabel("Requester email").fill("customer@example.test");
    await page.getByLabel("Priority", { exact: true }).selectOption("HIGH");
    await page.getByRole("button", { name: "Create ticket" }).click();
    await expect(
      page.getByRole("heading", { name: "Mailbox access" }),
    ).toBeVisible();
    await expect(
      page
        .getByLabel("Assignee", { exact: true })
        .locator("option", { hasText: "Alex Agent" }),
    ).toBeAttached();
    await page
      .getByLabel("Assignee", { exact: true })
      .selectOption({ label: "Alex Agent" });
    await expect(
      page.getByText("assigned the ticket to Alex Agent", { exact: false }),
    ).toBeVisible();

    if (process.env.TEST_REDIS_URL) {
      await agentPage.getByRole("link", { name: /^Notifications/ }).click();
      await expect(
        agentPage.getByRole("link", { name: "A ticket was assigned to you" }),
      ).toBeVisible();
    }
    await agentPage.getByRole("link", { name: "Ticket queue" }).click();
    await agentPage.getByRole("link", { name: /Mailbox access/ }).click();
    await expect(
      agentPage.getByRole("button", { name: "Archive ticket" }),
    ).toHaveCount(0);
    await agentPage.getByLabel("Change status").selectOption("IN_PROGRESS");
    await expect(
      agentPage.getByText("changed the status to In progress", {
        exact: false,
      }),
    ).toBeVisible();
    await agentPage
      .getByLabel("Message", { exact: true })
      .fill("Restored mailbox permissions.");
    await agentPage.getByRole("button", { name: "Save message" }).click();
    await expect(
      agentPage.getByText("Restored mailbox permissions."),
    ).toBeVisible();
    await agentPage.getByLabel("Change status").selectOption("RESOLVED");
    await expect(
      agentPage.getByText("changed the status to Resolved", { exact: false }),
    ).toBeVisible();
    await agentPage.reload();
    await expect(
      agentPage.getByText("Restored mailbox permissions."),
    ).toBeVisible();
    expect(
      await agentPage
        .locator("body")
        .evaluate((element) => element.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await agentPage.getByRole("button", { name: "Sign out" }).click();
    await expect(
      agentPage.getByRole("heading", { name: "Sign in" }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByText("changed the status to Resolved", { exact: false }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Audit log" }).click();
    await expect(
      page.getByRole("heading", { name: "Audit log" }),
    ).toBeVisible();
    await expect(
      page.getByRole("cell", { name: "Status changed" }).first(),
    ).toBeVisible();
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Ticket volume" }),
    ).toBeVisible();
    if (process.env.TEST_REDIS_URL) {
      await page.getByRole("link", { name: "Ticket queue" }).click();
      await page.getByRole("button", { name: "Export CSV" }).click();
      await expect(
        page.getByRole("heading", { name: "CSV reports" }),
      ).toBeVisible();
      const file = page.waitForEvent("download");
      await page
        .getByRole("button", { name: "Download CSV" })
        .click({ timeout: 12000 });
      expect(await readFile(await (await file).path(), "utf-8")).toContain(
        "Mailbox access",
      );
    }
  } finally {
    await agentContext.close();
  }
});
