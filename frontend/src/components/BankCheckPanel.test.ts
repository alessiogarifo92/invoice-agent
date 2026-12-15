import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../api/client";
import type { BankCall, BankCheck } from "../api/types";
import { useDemoToken } from "../composables/useDemoToken";
import BankCheckPanel from "./BankCheckPanel.vue";

const sent: unknown[][] = [];
let answer: () => Promise<unknown> = () => Promise.resolve({ result: {}, etag: '"p.2"' });
vi.mock("../api", () => ({
  api: {
    logBankCall: (...args: unknown[]) => {
      sent.push(args);
      return answer();
    },
  },
}));

const PHONE = "+39 02 5550 1847";

function check(overrides: Partial<BankCheck> = {}): BankCheck {
  return {
    state: "open",
    ibans: ["IT60X0542811101000000123456"],
    vendor_name: "Mannoia Packaging Synthetica S.r.l.",
    phone: PHONE,
    phone_label: "Accounts receivable",
    phone_since: "2024-01-01",
    current_ibans: ["IT02A0301503200000003517230"],
    calls: [],
    ...overrides,
  };
}

function call(outcome: BankCall["outcome"], note: string | null = null): BankCall {
  return { id: `c-${outcome}`, outcome, iban: "IT60X", phone: PHONE, note, actor: "rev-1", created_at: "2026-12-15T10:00:00Z" };
}

function mountPanel(props: Partial<{ check: BankCheck; etag: string | null; canLog: boolean }> = {}) {
  return mount(BankCheckPanel, {
    props: { check: check(), invoiceId: "inv-1", etag: '"p.1"', canLog: true, ...props },
  });
}

beforeEach(() => {
  sent.length = 0;
  answer = () => Promise.resolve({ result: {}, etag: '"p.2"' });
  useDemoToken().save("demo-token");
});

describe("BankCheckPanel", () => {
  it("shows the invoice's account apart from the record number to call", () => {
    const wrapper = mountPanel();
    const invoiceCard = wrapper.get("[data-testid=bank-invoice-card]").text();
    expect(invoiceCard).toContain("don't use");
    expect(invoiceCard).toContain("IT60X0542811101000000123456");
    expect(invoiceCard).not.toContain(PHONE);
    const phone = wrapper.get("[data-testid=bank-phone]");
    expect(phone.text()).toBe(PHONE);
    expect(phone.attributes("href")).toBe("tel:+390255501847");
    expect(wrapper.get("[data-testid=bank-record-card]").text()).toContain("on file since 2024");
    expect(wrapper.get("[data-testid=bank-log-empty]").text()).toMatch(/No call/);
  });

  it("logs no answer with the ETag and no phone number", async () => {
    const wrapper = mountPanel();
    await wrapper.get("[data-testid=bank-outcome-no_answer]").trigger("click");
    await wrapper.get("[data-testid=bank-form]").trigger("submit");
    await flushPromises();
    expect(sent).toEqual([["inv-1", { outcome: "no_answer", note: null }, '"p.1"', "demo-token"]]);
    expect(wrapper.emitted("logged")).toHaveLength(1);
  });

  it("asks who confirmed before sending a confirmation", async () => {
    const wrapper = mountPanel();
    await wrapper.get("[data-testid=bank-outcome-confirmed]").trigger("click");
    await wrapper.get("[data-testid=bank-form]").trigger("submit");
    expect(sent).toEqual([]);
    expect(wrapper.text()).toContain("Say who at the vendor confirmed");
    await wrapper.get("[data-testid=bank-note]").setValue("  Giulia Rossi, AR  ");
    await wrapper.get("[data-testid=bank-form]").trigger("submit");
    await flushPromises();
    expect(sent[0]?.[1]).toEqual({ outcome: "confirmed", note: "Giulia Rossi, AR" });
  });

  it("offers a reload when the case changed meanwhile", async () => {
    answer = () => Promise.reject(new ApiError("stale", 412, "stale_proposal"));
    const wrapper = mountPanel();
    await wrapper.get("[data-testid=bank-outcome-denied]").trigger("click");
    await wrapper.get("[data-testid=bank-form]").trigger("submit");
    await flushPromises();
    expect(wrapper.get("[data-testid=bank-error]").text()).toMatch(/Reload/);
    expect(wrapper.get("[data-testid=bank-submit]").attributes("disabled")).toBeDefined();
    expect(wrapper.emitted("logged")).toBeUndefined();
  });

  it("lists every call against the record number, notes as plain text", () => {
    const wrapper = mountPanel({ check: check({ calls: [call("no_answer"), call("no_answer", "<b>voicemail</b>")] }) });
    const log = wrapper.get("[data-testid=bank-log]");
    expect(log.findAll("li")).toHaveLength(2);
    expect(log.text()).toContain(`Called ${PHONE} (record): no answer`);
    expect(log.text()).toContain("<b>voicemail</b>");
    expect(log.find("b").exists()).toBe(false);
  });

  it("closes the form and states the result once a call settled it", () => {
    const confirmed = mountPanel({ check: check({ state: "confirmed", calls: [call("confirmed", "Giulia")] }) });
    expect(confirmed.find("[data-testid=bank-form]").exists()).toBe(false);
    expect(confirmed.get("[data-testid=bank-result]").text()).toMatch(/Approve is possible/);
    const denied = mountPanel({ check: check({ state: "denied", calls: [call("denied")] }) });
    expect(denied.get("[data-testid=bank-result]").text()).toMatch(/Attempted fraud/);
    expect(denied.get("[data-testid=bank-log]").text()).toContain("did not change bank");
  });

  it("cannot log without a record phone or once the case is decided", () => {
    const noPhone = mountPanel({ check: check({ phone: null }) });
    expect(noPhone.find("[data-testid=bank-form]").exists()).toBe(false);
    expect(noPhone.get("[data-testid=bank-no-phone]").text()).toMatch(/clarification/);
    expect(mountPanel({ canLog: false }).find("[data-testid=bank-form]").exists()).toBe(false);
  });
});
