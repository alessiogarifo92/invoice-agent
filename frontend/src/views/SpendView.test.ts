import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";

import { ApiError } from "../api/client";
import type { Spend, SpendTotals, SpendVendor } from "../api/types";
import SpendView from "./SpendView.vue";

// A plain stub, not vi.fn(): a cleared or reset spy reports a rejected promise as the test's
// own failure even though the page catches it.
const calls: unknown[] = [];
let answer: () => Promise<Spend> = () => Promise.resolve(spend());
vi.mock("../api", () => ({
  api: {
    getSpend: (query: unknown) => {
      calls.push(query);
      return answer();
    },
  },
}));
function respond(value: Spend): void {
  answer = () => Promise.resolve(value);
}

function totals(approved: string, waiting: string, blocked: string, total: string, currency = "EUR"): SpendTotals {
  return {
    currency,
    approved: { amount: approved, count: 31 },
    waiting: { amount: waiting, count: 6, decision_count: 4, clarify_count: 2 },
    blocked: { amount: blocked, count: Number(blocked) === 0 ? 0 : 3 },
    total,
    count: 40,
  };
}

function vendor(i: number, total: string): SpendVendor {
  return { ...totals(total, "0.00", "0.00", total), vat_id: `IT0000000000${i}`, name: `Vendor ${i}`, country: "IT", known: true };
}

function spend(overrides: Partial<Spend> = {}): Spend {
  return {
    vendor: null,
    date_from: null,
    date_to: null,
    currencies: [totals("74931.75", "9380.50", "14300.00", "98612.25")],
    excluded: { processing: 1, awaiting_quota: 0, failed: 1, unreadable: 0, blocked_unreadable: 0 },
    undated: 0,
    vendors: Array.from({ length: 10 }, (_, i) => vendor(i, `${(10 - i) * 1000}.00`)),
    months: [{ ...totals("100.00", "0.00", "50.00", "150.00"), month: "2026-01" }],
    blocked_flags: { iban_not_current: 2, injection_suspected: 1 },
    blocked_invoices: [
      {
        invoice_id: "inv-1",
        proposal_id: "p-1",
        vendor_vat_id: "IT01",
        vendor_name: "Acme Components S.r.l.",
        invoice_number: "INV-37",
        issue_date: "2026-03-10",
        total: "9900.00",
        currency: "EUR",
        top_flag: "iban_not_current",
      },
    ],
    blocked_total: 3,
    years: [2026],
    invoices: [],
    ...overrides,
  };
}

async function render(path = "/spend") {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "inbox", component: { template: "<div />" } },
      { path: "/invoices/:id", name: "review", component: { template: "<div />" } },
      { path: "/spend", name: "spend", component: SpendView },
      { path: "/spend/:vatId", name: "spend-vendor", component: SpendView, props: true },
    ],
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount({ template: "<RouterView />" }, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  calls.length = 0;
});

describe("SpendView overview", () => {
  it("shows the band, the tiles, the blocked list and the top 8 vendors", async () => {
    respond(spend());
    const { wrapper } = await render();

    expect(calls).toContainEqual({ vendor: undefined });
    const band = wrapper.get("[data-testid=spend-band]");
    expect(band.classes()).toContain("band-block");
    expect(band.text()).toContain("Stopped by the checks · 3 invoices");
    expect(band.text()).toContain("€14,300.00 not paid");
    expect(band.text()).toContain("Bank account changed (2) and hidden or instruction-like text (1).");

    expect(wrapper.get("[data-testid=tile-approved]").text()).toContain("€74,931.75");
    expect(wrapper.get("[data-testid=tile-approved]").text()).toContain("76%");
    expect(wrapper.get("[data-testid=tile-waiting]").text()).toContain("4 to approve, 2 to clarify");
    expect(wrapper.get("[data-testid=not-counted]").text()).toBe(
      "Not counted: 1 still being checked and 1 could not be processed.",
    );

    const blocked = wrapper.get("[data-testid=blocked-list]");
    expect(blocked.text()).toContain("Bank account changed · Acme Components S.r.l.");
    expect(blocked.text()).toContain("iban_not_current · INV-37 · 2026-03-10");
    expect(blocked.get("a").attributes("href")).toBe("/invoices/inv-1");

    expect(wrapper.findAll("[data-testid=ledger-row]")).toHaveLength(8);
    const more = wrapper.get("[data-testid=more-vendors]");
    expect(more.text()).toBe("Show 2 more vendors (€3,000.00)");
    await more.trigger("click");
    expect(wrapper.findAll("[data-testid=ledger-row]")).toHaveLength(10);
    expect(wrapper.find("[data-testid=more-vendors]").exists()).toBe(false);
    expect(wrapper.get("[data-testid=ledger-row]").attributes("href")).toBe("/spend/IT00000000000");
  });

  it("counts a blocked invoice whose amount could not be read, without summing it", async () => {
    const readable = spend().blocked_invoices[0];
    respond(
      spend({
        currencies: [totals("10.00", "0.00", "9900.00", "9910.00")],
        excluded: { processing: 0, awaiting_quota: 0, failed: 0, unreadable: 0, blocked_unreadable: 1 },
        blocked_flags: { injection_suspected: 1, iban_not_current: 1 },
        blocked_invoices: [
          {
            ...readable,
            invoice_id: "inv-2",
            vendor_vat_id: null,
            vendor_name: null,
            invoice_number: null,
            issue_date: null,
            total: null,
            currency: null,
            top_flag: "injection_suspected",
          },
          readable,
        ],
        blocked_total: 2,
      }),
    );
    const { wrapper } = await render();

    const band = wrapper.get("[data-testid=spend-band]");
    expect(band.text()).toContain("Stopped by the checks · 2 invoices");
    expect(band.text()).toContain("€9,900.00 not paid");
    expect(band.text()).toContain("1 invoice with an unreadable amount");
    expect(wrapper.get("[data-testid=not-counted]").text()).toBe(
      "Not counted: 1 blocked without a readable total (listed with the blocked ones).",
    );
    const rows = wrapper.get("[data-testid=blocked-list]").findAll("li");
    expect(rows).toHaveLength(2);
    expect(rows[0].text()).toContain("Hidden or instruction-like text · unknown vendor");
    expect(rows[0].text()).toContain("amount unreadable");
    expect(rows[0].find(".blocked-unreadable").exists()).toBe(true);
    expect(rows[1].text()).toContain("€9,900.00");
  });

  it("offers the vendor ledger as a CSV named after the period", async () => {
    respond(spend());
    const { wrapper } = await render("/spend?period=2026");
    const link = wrapper.get("[data-testid=csv-link]");
    expect(link.attributes("download")).toBe("invoice-agent-spend-2026.csv");
    const csv = decodeURIComponent(link.attributes("href")!.replace(/^data:text\/csv;charset=utf-8,/, ""));
    const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0]).toMatch(/^vendor_name,vat_id,/);
    expect(lines).toHaveLength(12); // header, all 10 vendors (not only the top 8), final line end
  });

  it("offers no CSV when there is nothing to export", async () => {
    respond(spend({ currencies: [], vendors: [], months: [], blocked_flags: {}, blocked_invoices: [], blocked_total: 0 }));
    const { wrapper } = await render();
    expect(wrapper.find("[data-testid=csv-link]").exists()).toBe(false);
  });

  it("says nothing is blocked with the approve band", async () => {
    respond(
      spend({ currencies: [totals("10.00", "0.00", "0.00", "10.00")], blocked_flags: {}, blocked_invoices: [], blocked_total: 0 }),
    );
    const { wrapper } = await render();
    const band = wrapper.get("[data-testid=spend-band]");
    expect(band.classes()).toContain("band-approve");
    expect(band.text()).toContain("Nothing blocked");
    expect(wrapper.find("[data-testid=blocked-list]").exists()).toBe(false);
  });

  it("keeps currencies apart and drops the shares", async () => {
    respond(
      spend({ currencies: [totals("1.00", "0.00", "5.00", "6.00"), totals("2.00", "0.00", "0.00", "2.00", "USD")] }),
    );
    const { wrapper } = await render();
    expect(wrapper.get("[data-testid=spend-band]").text()).toContain("€5.00 not paid");
    expect(wrapper.findAll("[data-testid=tiles]")).toHaveLength(2);
    expect(wrapper.text()).toContain("USD · $2.00");
    expect(wrapper.get("[data-testid=tile-approved]").text()).not.toContain("%");
  });

  it("shows the empty state", async () => {
    respond(spend({ currencies: [], vendors: [], months: [], blocked_flags: {}, blocked_invoices: [], blocked_total: 0 }));
    const { wrapper } = await render();
    expect(wrapper.get("[data-testid=spend-empty]").text()).toContain("Nothing to add up yet");
  });

  it("explains a failed load", async () => {
    answer = () => Promise.reject(new ApiError("server", 500, null));
    const { wrapper } = await render();
    expect(wrapper.get("[data-testid=spend-error]").text()).toContain("The totals could not be loaded");
  });

  it("asks for the chosen year", async () => {
    respond(spend({ years: [2026, 2025] }));
    const { wrapper, router } = await render();
    await wrapper.get("[data-testid=period]").setValue("2025");
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ period: "2025" });
    expect(calls.at(-1)).toEqual({ vendor: undefined, from: "2025-01-01", to: "2025-12-31" });
  });

  it("switches the chart to a table", async () => {
    respond(spend());
    const { wrapper } = await render();
    await wrapper.get("[data-testid=chart-toggle]").trigger("click");
    expect(wrapper.get("[data-testid=month-table]").text()).toContain("Jan 2026");
    expect(wrapper.get("[data-testid=month-table]").text()).toContain("€150.00");
  });
});

describe("SpendView vendor page", () => {
  it("narrows to the vendor and lists its invoices", async () => {
    respond(
      spend({
        vendor: "IT01",
        vendors: [{ ...vendor(1, "98612.25"), vat_id: "IT01", name: "Acme Components S.r.l." }],
        invoices: [
          {
            id: "inv-1",
            status: "blocked",
            filename: "a.pdf",
            created_at: "2026-11-01T09:00:00Z",
            proposal_id: "p-1",
            final_action: "block",
            vendor_name: "Acme",
            invoice_number: "INV-37",
            total: "9900.00",
            currency: "EUR",
            top_flag: "iban_not_current",
          },
        ],
      }),
    );
    const { wrapper } = await render("/spend/IT01?period=2026");
    expect(calls).toContainEqual({ vendor: "IT01", from: "2026-01-01", to: "2026-12-31" });
    expect(wrapper.get("[data-testid=spend-title]").text()).toBe("Acme Components S.r.l.");
    expect(wrapper.text()).toContain("IT01 · IT");
    expect(wrapper.find("[data-testid=spend-band]").exists()).toBe(false);
    expect(wrapper.find("[data-testid=ledger]").exists()).toBe(false);
    expect(wrapper.findAll("[data-testid=vendor-invoices] [data-testid=case-card]")).toHaveLength(1);
  });
});

describe("SpendView on one instance for both routes", () => {
  it("never shows the previous answer under the new vendor, and shows a failed reload", async () => {
    respond(spend());
    const { wrapper, router } = await render();
    expect(wrapper.find("[data-testid=spend-band]").exists()).toBe(true);

    let release: (value: Spend) => void = () => {};
    answer = () => new Promise<Spend>((resolve) => (release = resolve));
    await router.push("/spend/IT00000000002");
    await flushPromises();
    // The overview's figures are gone while the vendor's are on their way.
    expect(wrapper.find("[data-testid=spend-loading]").exists()).toBe(true);
    expect(wrapper.find("[data-testid=spend-band]").exists()).toBe(false);
    release(spend({ vendor: "IT00000000002", vendors: [{ ...vendor(2, "8000.00"), name: "Vendor 2" }] }));
    await flushPromises();
    expect(wrapper.get("[data-testid=spend-title]").text()).toBe("Vendor 2");

    answer = () => Promise.reject(new ApiError("server", 500, null));
    await router.push("/spend/IT00000000002?period=2025");
    await flushPromises();
    expect(wrapper.get("[data-testid=spend-error]").text()).toContain("The totals could not be loaded");
  });

  it("lists a vendor's invoices even when none can be added up", async () => {
    respond(
      spend({
        vendor: "IT01",
        currencies: [],
        vendors: [],
        months: [],
        blocked_flags: {},
        blocked_invoices: [],
        blocked_total: 0,
        invoices: [
          {
            id: "inv-9",
            status: "failed",
            filename: "x.pdf",
            created_at: "2026-11-01T09:00:00Z",
            proposal_id: null,
            final_action: null,
            vendor_name: null,
            invoice_number: null,
            total: null,
            currency: null,
            top_flag: null,
          },
        ],
      }),
    );
    const { wrapper } = await render("/spend/IT01");
    expect(wrapper.find("[data-testid=spend-empty]").exists()).toBe(false);
    expect(wrapper.get("[data-testid=vendor-nothing-summed]").text()).toContain("None of this vendor's invoices");
    expect(wrapper.findAll("[data-testid=vendor-invoices] [data-testid=case-card]")).toHaveLength(1);
  });

  it("ignores a malformed period", async () => {
    respond(spend());
    const { wrapper } = await render("/spend?period=");
    expect(calls.at(-1)).toEqual({ vendor: undefined });
    expect(wrapper.findAll("[data-testid=period] option").map((o) => o.text())).toEqual(["All dates", "2026"]);
  });
});

