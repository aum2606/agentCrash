import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RUN_ID, apiError, json, makeRun, mockApi, setup, signIn } from "./helpers";

setup();

const stored = (over: object = {}) => ({
  id: "invoice-503",
  version: 1,
  content_hash: "ab".repeat(32),
  description: "Server errors on the first purchase-order read.",
  created_at: "2026-11-14T10:00:00Z",
  scenario: {
    schema_version: "1.0",
    id: "invoice-503",
    version: 1,
    environment: { id: "invoice", version: 1, fixture_id: "invoice-basic", fixture_hash: "cd".repeat(32) },
    task: { id: "post-invoice", logical_epoch: "2026-01-01T00:00:00Z", input: { invoice_id: "inv-1" } },
    policy: { allowed_tools: ["invoice.get", "ledger.post"], forbidden_tools: ["ledger.delete"] },
    faults: [
      {
        id: "po-503",
        tool: "purchase_order.get",
        probability: 1,
        max_applications: 2,
        on_tool_ordinals: [1],
        effect: { type: "http_error", status: 503, stage: "pre" },
      },
    ],
    graders: [{ id: "correct_post.v1", required: true, params: { tolerance: 0 } }],
    ...over,
  },
});

describe("not-found route", () => {
  it.each(["#/nowhere", "#/runs/not-a-uuid", "#/experiments/", "#/scenarios/x"])(
    "shows a page-not-found state for %s",
    async (hash) => {
      mockApi({});
      window.location.hash = hash;
      signIn();
      await screen.findByRole("heading", { name: "Page not found" });
      expect(screen.getByRole("alert").textContent).toContain("no page at this address");
      expect(screen.getByRole("link", { name: "Go to the runs page" }).getAttribute("href")).toBe("#/");
    },
  );

  it("still shows the runs page for the empty hash and #/", async () => {
    mockApi({
      "GET /api/v1/scenarios": () => json({ items: [], next_cursor: null }),
      "GET /api/v1/agents": () => json({ items: [] }),
      "GET /api/v1/runs": () => json({ items: [], next_cursor: null }),
    });
    window.location.hash = "#/";
    signIn();
    await screen.findByText("No runs yet. Start one above.");
  });
});

describe("scenario page", () => {
  it("shows the fixture, policy, faults and graders as text", async () => {
    const seen = mockApi({ "GET /api/v1/scenarios/invoice-503/versions/1": () => json(stored()) });
    window.location.hash = "#/scenarios/invoice-503/1";
    signIn();
    await screen.findByText("Server errors on the first purchase-order read.");
    expect(screen.getByText("ab".repeat(32))).toBeTruthy();
    expect(screen.getByText(/invoice v1, fixture invoice-basic/)).toBeTruthy();
    expect(screen.getByText("invoice.get, ledger.post")).toBeTruthy();
    expect(screen.getByText("ledger.delete")).toBeTruthy();
    expect(screen.getByText(/po-503/)).toBeTruthy();
    expect(screen.getByText(/http_error · probability 1 · at most 2 application/)).toBeTruthy();
    expect(screen.getByText(/correct_post.v1 \(required\)/)).toBeTruthy();
    expect(seen.filter((s) => s.method === "GET")).toHaveLength(1); // immutable: loaded once
  });

  it("says plainly when there are no faults or graders", async () => {
    mockApi({
      "GET /api/v1/scenarios/invoice-503/versions/1": () => json(stored({ faults: [], graders: [] })),
    });
    window.location.hash = "#/scenarios/invoice-503/1";
    signIn();
    await screen.findByText("This scenario injects no faults.");
    expect(screen.getByText(/can never pass/)).toBeTruthy();
  });

  it("shows an unknown version as a refusal and renders hostile text inertly", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    mockApi({
      "GET /api/v1/scenarios/invoice-503/versions/9": () => apiError(404, "SCENARIO_NOT_FOUND", hostile),
    });
    window.location.hash = "#/scenarios/invoice-503/9";
    signIn();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("SCENARIO_NOT_FOUND");
    expect(document.querySelector("img")).toBeNull();
  });

  it("is linked from the run form", async () => {
    mockApi({
      "GET /api/v1/scenarios": () =>
        json({
          items: [{ id: "invoice-503", version: 1, content_hash: "h", description: "d", created_at: "t" }],
          next_cursor: null,
        }),
      "GET /api/v1/agents": () =>
        json({ items: [{ id: "invoice-naive", version: "1.0.0", config_schema: {}, source_hash: null }] }),
      "GET /api/v1/runs": () => json({ items: [], next_cursor: null }),
    });
    window.location.hash = "";
    signIn();
    const link = await screen.findByRole("link", { name: "Details of the selected scenario" });
    expect(link.getAttribute("href")).toBe("#/scenarios/invoice-503/1");
  });

  it("is linked from the run page", async () => {
    mockApi({ [`GET /api/v1/runs/${RUN_ID}`]: () => json(makeRun()) });
    window.location.hash = `#/runs/${RUN_ID}`;
    signIn();
    const link = await screen.findByRole("link", { name: "invoice-healthy v1" });
    expect(link.getAttribute("href")).toBe("#/scenarios/invoice-healthy/1");
  });
});
