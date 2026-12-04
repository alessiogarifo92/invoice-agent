// "How the agent got here" (#71): the trace of the case on screen, read after its proposal.
// - A late answer for another case or another proposal never lands: each read has a number,
//   and the trace must describe the proposal being shown (the endpoint always serves the newest).
// - 409 means no finished run yet: nothing to show, not an error.
// - A retry keeps the error note on screen until it answers, so focus stays on its button.
import { ref, shallowRef } from "vue";

import { api } from "../api";
import { ApiError } from "../api/client";
import type { Trace } from "../api/types";

export function useTrace(read: (invoiceId: string) => Promise<Trace> = (id) => api.getTrace(id)) {
  const trace = shallowRef<Trace | null>(null);
  const failed = ref(false);
  const loading = ref(false);
  let latest = 0;

  async function load(invoiceId: string, proposalId: string): Promise<void> {
    const request = ++latest;
    loading.value = true;
    try {
      const loaded = await read(invoiceId);
      if (request !== latest) return;
      // A newer run replaced the proposal on screen: its steps would describe another proposal.
      trace.value = loaded.proposal_id === proposalId ? loaded : null;
      failed.value = false;
    } catch (err) {
      if (request !== latest) return;
      trace.value = null;
      failed.value = !(err instanceof ApiError && err.kind === "conflict");
    } finally {
      if (request === latest) loading.value = false;
    }
  }

  function reset(): void {
    latest++;
    trace.value = null;
    failed.value = false;
    loading.value = false;
  }

  return { trace, failed, loading, load, reset };
}
