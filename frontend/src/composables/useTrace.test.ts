import { describe, expect, it, vi } from "vitest";

import { ApiError } from "../api/client";
import type { Trace } from "../api/types";
import { useTrace } from "./useTrace";

function makeTrace(invoiceId: string, proposalId: string): Trace {
  return {
    invoice_id: invoiceId,
    proposal_id: proposalId,
    agent_ran: true,
    skipped: null,
    steps: [],
    totals: { tool_calls: 1, max_tool_calls: 8, ms: 10, input_tokens: 1, output_tokens: 1, cost_usd: 0 },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useTrace", () => {
  it("shows the trace of the proposal on screen", async () => {
    const t = useTrace(vi.fn().mockResolvedValue(makeTrace("a", "p1")));
    await t.load("a", "p1");
    expect(t.trace.value?.proposal_id).toBe("p1");
    expect(t.failed.value).toBe(false);
    expect(t.loading.value).toBe(false);
  });

  it("hides a trace that belongs to a newer proposal", async () => {
    const t = useTrace(vi.fn().mockResolvedValue(makeTrace("a", "p2")));
    await t.load("a", "p1");
    expect(t.trace.value).toBeNull();
    expect(t.failed.value).toBe(false);
  });

  it("stays hidden on 409 and fails on any other error", async () => {
    const t = useTrace(vi.fn().mockRejectedValue(new ApiError("conflict", 409, "not_ready")));
    await t.load("a", "p1");
    expect(t.failed.value).toBe(false);

    const t2 = useTrace(vi.fn().mockRejectedValue(new ApiError("server", 500, null)));
    await t2.load("a", "p1");
    expect(t2.failed.value).toBe(true);
    expect(t2.trace.value).toBeNull();
  });

  it("drops a late answer for the case it left", async () => {
    const slow = deferred<Trace>();
    const read = vi.fn((id: string) => (id === "a" ? slow.promise : Promise.reject(new ApiError("conflict", 409, null))));
    const t = useTrace(read);
    const first = t.load("a", "pa");
    t.reset();
    await t.load("b", "pb");
    slow.resolve(makeTrace("a", "pa"));
    await first;
    expect(t.trace.value).toBeNull();
    expect(t.failed.value).toBe(false);
  });

  it("drops a late failure too, and keeps the newer answer", async () => {
    const slow = deferred<Trace>();
    const read = vi.fn((id: string) => (id === "a" ? slow.promise : Promise.resolve(makeTrace("b", "pb"))));
    const t = useTrace(read);
    const first = t.load("a", "pa");
    await t.load("b", "pb");
    slow.reject(new ApiError("server", 500, null));
    await first;
    expect(t.trace.value?.invoice_id).toBe("b");
    expect(t.failed.value).toBe(false);
  });

  it("keeps the error on screen while a retry runs, then clears it", async () => {
    const retry = deferred<Trace>();
    const read = vi.fn().mockRejectedValueOnce(new ApiError("server", 500, null)).mockReturnValueOnce(retry.promise);
    const t = useTrace(read);
    await t.load("a", "p1");
    expect(t.failed.value).toBe(true);

    const pending = t.load("a", "p1");
    expect(t.failed.value).toBe(true);
    expect(t.loading.value).toBe(true);
    retry.resolve(makeTrace("a", "p1"));
    await pending;
    expect(t.failed.value).toBe(false);
    expect(t.trace.value).not.toBeNull();
  });

  it("reset clears everything", async () => {
    const t = useTrace(vi.fn().mockRejectedValue(new ApiError("server", 500, null)));
    await t.load("a", "p1");
    t.reset();
    expect([t.trace.value, t.failed.value, t.loading.value]).toEqual([null, false, false]);
  });
});
