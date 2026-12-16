<script setup lang="ts">
// Bank change check (#90, DESIGN.md element 10, direction B with C's call log): who to call
// (the vendor record, never the invoice), what they said, and every call logged so far.
// A call is sent with the proposal's ETag and the demo token; the number is never sent.
import { computed, nextTick, ref, useId } from "vue";

import { api } from "../api";
import { ApiError, userMessage } from "../api/client";
import type { BankCheck, BankOutcome } from "../api/types";
import { useDemoToken } from "../composables/useDemoToken";
import { callLine, noteRequired, OUTCOME_CONSEQUENCE, OUTCOME_LABEL, OUTCOMES, telHref } from "../lib/bank";
import { formatDateTime } from "../lib/format";
import { ACCESS_RULE } from "../lib/stories";
import PlainProse from "./PlainProse.vue";
import TokenField from "./TokenField.vue";

const props = defineProps<{
  check: BankCheck;
  invoiceId: string;
  etag: string | null;
  canLog: boolean;
}>();
const emit = defineEmits<{ logged: []; reload: [] }>();

const store = useDemoToken();
const selected = ref<BankOutcome | null>(null);
const note = ref("");
const submitting = ref(false);
const error = ref<string | null>(null);
const noteError = ref<string | null>(null);
const needsReload = ref(false);
const noteInput = ref<HTMLTextAreaElement | null>(null);
const tokenField = ref<InstanceType<typeof TokenField> | null>(null);
const noteId = useId();

const invoiceIban = computed(() => props.check.ibans[0] ?? null);
const otherIbans = computed(() => props.check.ibans.slice(1));
const open = computed(() => props.check.state === "open");
const loggable = computed(() => open.value && props.canLog && props.check.phone !== null && props.etag !== null);
const sinceYear = computed(() => (props.check.phone_since ? props.check.phone_since.slice(0, 4) : null));

function choose(outcome: BankOutcome): void {
  selected.value = outcome;
  error.value = null;
  noteError.value = null;
}

async function submit(): Promise<void> {
  if (selected.value === null || submitting.value || !props.etag) return;
  error.value = null;
  noteError.value = null;
  if (!store.token.value) {
    error.value = "Enter the demo token to log the call.";
    await nextTick();
    tokenField.value?.focus();
    return;
  }
  const trimmed = note.value.trim();
  if (noteRequired(selected.value) && !trimmed) {
    noteError.value = "Say who at the vendor confirmed the new account.";
    noteInput.value?.focus();
    return;
  }
  submitting.value = true;
  try {
    await api.logBankCall(
      props.invoiceId,
      { outcome: selected.value, note: trimmed || null },
      props.etag,
      store.token.value,
    );
    selected.value = null;
    note.value = "";
    emit("logged");
  } catch (err) {
    if (err instanceof ApiError && err.kind === "unauthorized") {
      store.reject();
      await nextTick();
      tokenField.value?.focus();
    } else if (err instanceof ApiError && err.code === "note_required") {
      noteError.value = "Say who at the vendor confirmed the new account.";
      noteInput.value?.focus();
    } else {
      needsReload.value = err instanceof ApiError && ["stale", "precondition_required", "conflict"].includes(err.kind);
      error.value = userMessage(err);
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="bank" data-testid="bank-check" :data-state="check.state">
    <div v-if="check.state === 'confirmed'" class="result result-approve" role="status" data-testid="bank-result">
      <strong>Confirmed by phone.</strong> The vendor confirmed the new account: Approve is possible.
    </div>
    <div v-else-if="check.state === 'denied'" class="result result-block" role="status" data-testid="bank-result">
      <strong>Attempted fraud.</strong> The vendor did not change bank: the proposal is now Block.
    </div>
    <p v-else class="lead-line">
      This invoice asks for payment to an account that is not the vendor's current one. Call the vendor on the number in
      our record before approving.
    </p>

    <h3 class="sub">Who to call</h3>
    <div class="numbers">
      <div class="card card-invoice" data-testid="bank-invoice-card">
        <p class="card-eyebrow eyebrow-block">On the invoice · don't use</p>
        <p class="card-label">Account the invoice asks for</p>
        <p class="mono iban">{{ invoiceIban ?? "not readable" }}</p>
        <p v-for="other in otherIbans" :key="other" class="mono small muted">also in the document: {{ other }}</p>
        <p class="card-warn">Never call a number printed on the invoice.</p>
      </div>
      <div class="card card-record" data-testid="bank-record-card">
        <p class="card-eyebrow eyebrow-approve">In our vendor record · call this</p>
        <p v-if="check.vendor_name" class="vendor">{{ check.vendor_name }}</p>
        <template v-if="check.phone">
          <a class="mono phone" :href="telHref(check.phone)" data-testid="bank-phone">{{ check.phone }}</a>
          <p class="small muted">
            {{ check.phone_label ?? "Vendor contact"
            }}<template v-if="sinceYear"> · on file since {{ sinceYear }}</template>
          </p>
        </template>
        <p v-else class="card-warn" data-testid="bank-no-phone">
          The vendor record has no phone number. Ask for clarification instead.
        </p>
        <p v-if="check.current_ibans.length" class="small">
          Current account:
          <span class="mono">{{ check.current_ibans.join(", ") }}</span>
        </p>
      </div>
    </div>

    <form v-if="loggable" class="outcome-form" data-testid="bank-form" @submit.prevent="submit">
      <fieldset class="outcomes">
        <legend class="sub">What did the vendor say?</legend>
        <div class="outcome-grid">
          <button
            v-for="outcome in OUTCOMES"
            :key="outcome"
            type="button"
            class="outcome"
            :class="[`outcome-${outcome}`, { selected: selected === outcome }]"
            :aria-pressed="selected === outcome"
            :data-testid="`bank-outcome-${outcome}`"
            @click="choose(outcome)"
          >
            <span class="outcome-word">{{ OUTCOME_LABEL[outcome] }}</span>
            <span class="outcome-hint">{{ OUTCOME_CONSEQUENCE[outcome] }}</span>
          </button>
        </div>
      </fieldset>

      <div class="field">
        <label class="field-label" :for="noteId">
          Who did you speak to?{{ noteRequired(selected) ? " (required)" : " (optional)" }}
        </label>
        <textarea
          :id="noteId"
          ref="noteInput"
          v-model="note"
          class="input note"
          rows="2"
          maxlength="2000"
          :aria-describedby="noteError ? `${noteId}-error` : undefined"
          :aria-invalid="noteError ? 'true' : undefined"
          data-testid="bank-note"
        ></textarea>
        <p v-if="noteError" :id="`${noteId}-error`" class="field-error" role="alert">
          {{ noteError }}
        </p>
      </div>

      <TokenField ref="tokenField" :purpose="ACCESS_RULE" />

      <div>
        <button
          type="submit"
          class="btn btn-primary log-submit"
          :disabled="selected === null || submitting || needsReload"
          data-testid="bank-submit"
        >
          {{ submitting ? "Logging…" : "Log the call" }}
        </button>
      </div>

      <div v-if="error" class="banner" :class="{ 'banner-block': !needsReload }" role="alert" data-testid="bank-error">
        <p class="banner-text">{{ error }}</p>
        <button v-if="needsReload" type="button" class="btn" @click="emit('reload')">Reload the case</button>
      </div>
    </form>

    <div class="log">
      <h3 class="sub">Call log</h3>
      <ol v-if="check.calls.length" class="timeline" data-testid="bank-log">
        <li v-for="call in check.calls" :key="call.id" class="entry" :class="`entry-${call.outcome}`">
          <span class="dot" aria-hidden="true"></span>
          <p class="entry-line">{{ callLine(call) }}</p>
          <p class="mono small muted">{{ call.actor }} · {{ formatDateTime(call.created_at) }}</p>
          <PlainProse v-if="call.note" :text="call.note" class="entry-note" />
        </li>
      </ol>
      <p v-else class="muted small" data-testid="bank-log-empty">No call logged yet.</p>
      <p class="muted small">The number is fixed to the vendor record; it cannot be typed in.</p>
    </div>
  </div>
</template>

<style scoped>
.bank {
  display: grid;
  gap: var(--space-24);
}
.lead-line {
  line-height: 1.5;
}
.sub {
  font: 600 17px/1.3 var(--font-display);
  margin: 0 0 var(--space-12);
  padding: 0;
}
.result {
  padding: var(--space-16);
  border-radius: var(--radius);
  line-height: 1.5;
}
.result-approve {
  background: var(--approve-bg);
}
.result-block {
  background: var(--block-bg);
}
.result-block strong {
  color: var(--block);
}
.numbers {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-12);
  margin-top: calc(-1 * var(--space-12));
}
.card {
  display: grid;
  align-content: start;
  gap: var(--space-8);
  padding: var(--space-16);
  border-radius: var(--radius);
  min-width: 0;
  overflow-wrap: anywhere;
}
.card-invoice {
  background: var(--block-bg);
}
.card-record {
  background: var(--tint);
  border: 2px solid var(--approve);
}
.card-eyebrow {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.eyebrow-block {
  color: var(--block);
}
.eyebrow-approve {
  color: var(--approve);
}
.card-label {
  font-size: 14px;
  color: var(--muted);
}
.iban {
  font-size: 15px;
}
.card-warn {
  font-weight: 600;
}
.vendor {
  font-weight: 600;
}
.phone {
  display: inline-flex;
  align-items: center;
  min-height: var(--target);
  font-size: 24px;
  font-weight: 600;
  color: var(--ink);
  text-decoration: none;
}
.phone:hover {
  text-decoration: underline;
}
.small {
  font-size: 14px;
}
.outcome-form {
  display: grid;
  gap: var(--space-24);
}
.outcomes {
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
.outcome-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-12);
}
.outcome {
  display: grid;
  align-content: start;
  justify-items: start;
  gap: var(--space-4);
  min-height: 88px;
  padding: var(--space-12) var(--space-16);
  border: 1px solid var(--rule);
  border-radius: var(--radius);
  color: var(--ink);
  text-align: left;
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    border-color var(--dur-base) var(--ease-out),
    box-shadow var(--dur-base) var(--ease-out);
}
.outcome-confirmed {
  background: var(--approve-bg);
}
.outcome-denied {
  background: var(--block-bg);
}
.outcome-no_answer {
  background: var(--tint);
}
.outcome-word {
  font: 600 17px/1.2 var(--font-display);
}
.outcome-hint {
  color: var(--muted);
  font-size: 14px;
  line-height: 1.4;
}
.outcome.selected {
  border-color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--ink);
}
@media (hover: hover) and (pointer: fine) {
  .outcome:not(.selected):hover {
    border-color: var(--muted);
  }
}
.note {
  resize: vertical;
  min-height: 72px;
}
.log-submit {
  min-height: var(--target-decision);
  padding: 0 var(--space-24);
}
.timeline {
  list-style: none;
  /* Room for the 12px dots centred on the line, inside the reading column. */
  margin: 0 0 var(--space-12) 6px;
  padding: 0 0 0 var(--space-24);
  border-left: 2px solid var(--rule);
  display: grid;
  gap: var(--space-16);
}
.entry {
  position: relative;
  display: grid;
  gap: var(--space-4);
}
.dot {
  position: absolute;
  left: calc(-1 * var(--space-24) - 7px);
  top: 6px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--muted);
}
.entry-confirmed .dot {
  background: var(--approve);
}
.entry-denied .dot {
  background: var(--block);
}
.entry-line {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.entry-note {
  color: var(--muted);
}
@media (max-width: 560px) {
  .numbers,
  .outcome-grid {
    grid-template-columns: 1fr;
  }
  .outcome {
    min-height: 72px;
  }
  .phone {
    font-size: 22px;
  }
  .log-submit {
    width: 100%;
  }
}
</style>
