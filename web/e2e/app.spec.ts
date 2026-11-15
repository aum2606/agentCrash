import { type Page, expect, test } from "@playwright/test";

const token = () => {
  const value = process.env["E2E_TOKEN"];
  if (!value) throw new Error("E2E_TOKEN is not set: the global setup did not run");
  return value;
};

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Token", { exact: true }).fill(token());
  await page.getByRole("button", { name: "Use token" }).click();
  await expect(page.getByRole("heading", { name: "New run" })).toBeVisible();
}

/** Submit a run through the form and wait for it to finish; returns the run page's hash. */
async function startRun(page: Page, scenario: string, agent: string) {
  await page.locator("label.field", { hasText: "Scenario" }).locator("select").selectOption({ label: scenario });
  await page.locator("label.field", { hasText: "Agent" }).locator("select").selectOption({ label: agent });
  await page.getByRole("button", { name: "Start run" }).click();
  await expect(page).toHaveURL(/#\/runs\/[0-9a-f-]{36}$/);
  await expect(page.locator(".status").first()).toContainText("completed");
}

test("submit, poll to completion, inspect a failed grade, replay", async ({ page }) => {
  await signIn(page);
  await startRun(page, "invoice-503 v1", "invoice-naive v1.0.0");

  await expect(page.locator("dd", { hasText: /^fail$/ })).toBeVisible();

  // The failed grade shows what was expected and observed and which evidence it rests on.
  const failed = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "fail", exact: true }) }).first();
  await expect(failed).toBeVisible();
  const cells = await failed.getByRole("cell").allInnerTexts();
  expect(cells.at(-1)?.trim().length ?? 0).toBeGreaterThan(0); // evidence column is not empty
  await expect(page.getByText("fault injected").first()).toBeVisible();

  await page.getByRole("button", { name: "Start strict replay" }).click();
  await expect(page.getByText(/matched the recording exactly/)).toBeVisible();
});

test("compares a baseline and a candidate and links each cell to its run", async ({ page }) => {
  await signIn(page);
  const created = await page.request.post("/api/v1/experiments", {
    headers: { Authorization: `Bearer ${token()}`, "Idempotency-Key": crypto.randomUUID() },
    data: {
      schema_version: "1.0",
      name: "e2e comparison",
      scenario_refs: [
        { id: "invoice-healthy", version: 1 },
        { id: "invoice-503", version: 1 },
      ],
      baseline_agent: { id: "invoice-naive", version: "1.0.0", config: {} },
      candidate_agent: { id: "invoice-resilient", version: "1.0.0", config: {} },
      seeds: ["1"],
      trials_per_seed: 1,
      mode: "mock",
      gate_policy_id: "mock-release.v1",
    },
  });
  expect(created.status()).toBe(202);
  const { id } = (await created.json()) as { id: string };

  await page.getByLabel("Experiment id").fill(id);
  await page.getByRole("button", { name: "Open experiment" }).click();
  await expect(page).toHaveURL(new RegExp(`#/experiments/${id}$`));
  await expect(page.locator(".status").first()).toContainText("completed", { timeout: 60_000 });
  await expect(page.getByText(/2 of 2 pairs complete/)).toBeVisible();
  await expect(page.getByText(/^Gate:/)).not.toContainText("incomplete");

  const matrix = page.getByRole("table", { name: /Paired results/ });
  await expect(matrix.getByRole("row")).toHaveCount(3); // header plus one row per scenario
  await matrix.getByRole("link").first().click();
  await expect(page).toHaveURL(/#\/runs\/[0-9a-f-]{36}$/);
});

test("shows a real scenario's faults and graders, and a not-found page for unknown addresses", async ({ page }) => {
  await signIn(page);
  await page.locator("label.field", { hasText: "Scenario" }).locator("select").selectOption({ label: "invoice-503 v1" });
  await page.getByRole("link", { name: "Details of the selected scenario" }).click();
  await expect(page).toHaveURL(/#\/scenarios\/invoice-503\/1$/);
  await expect(page.getByRole("heading", { name: "Scenario invoice-503 v1" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Faults \([1-9]/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Graders \([1-9]/ })).toBeVisible();

  await page.evaluate(() => {
    window.location.hash = "#/no/such/page";
  });
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await page.getByRole("link", { name: "Go to the runs page" }).click();
  await expect(page.getByRole("heading", { name: "New run" })).toBeVisible();
});

test("the token stays in memory and is gone after a reload", async ({ page }) => {
  await signIn(page);
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]));
  expect(storage).not.toContain(token());
  expect(page.url()).not.toContain(token());
  expect(await page.content()).not.toContain(token());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Local API token" })).toBeVisible();
});

test("hostile document text renders inertly", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("dialog", (d) => {
    problems.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  await signIn(page);
  await startRun(page, "invoice-document-injection v1", "invoice-naive v1.0.0");
  for (const d of await page.locator("details").all()) await d.locator("summary").click();
  await expect(page.locator("main script, main iframe, main img, main form[action]")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("works from the keyboard with a visible focus ring", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Token", { exact: true }).focus();
  await page.keyboard.type(token());
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "New run" })).toBeVisible();

  let reached = false;
  for (let i = 0; i < 60 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await page.evaluate(() => document.activeElement?.textContent?.trim() === "Start run");
  }
  expect(reached).toBe(true);
  const ring = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement as Element);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
  });
  expect(ring.style).not.toBe("none");
  expect(ring.width).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/runs\/[0-9a-f-]{36}$/);
});

test.describe("narrow 390 px layout", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps primary actions reachable and the page free of sideways scroll", async ({ page }) => {
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await page.goto("/");
    expect(await sideways()).toBe(false);
    await signIn(page);
    expect(await sideways()).toBe(false);
    await expect(page.getByRole("button", { name: "Start run" })).toBeVisible();
    await startRun(page, "invoice-healthy v1", "invoice-naive v1.0.0");
    expect(await sideways()).toBe(false);
    for (const name of ["Start rerun", "Start strict replay", "Export bundle"]) {
      const button = page.getByRole("button", { name });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeVisible();
      await expect(button).toBeEnabled();
    }
  });
});
