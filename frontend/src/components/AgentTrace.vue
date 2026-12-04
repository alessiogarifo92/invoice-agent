<script setup lang="ts">
// "How the agent got here" (#71, DESIGN.md "Case steps"): the agent's run as numbered steps
// in plain words, records in mono underneath, and one tool detail open at a time.
import { computed, ref } from "vue";

import type { Trace } from "../api/types";
import { traceView } from "../lib/trace";

const props = defineProps<{ trace: Trace }>();

const view = computed(() => traceView(props.trace));
const open = ref<number | null>(null);

function toggle(number: number): void {
  open.value = open.value === number ? null : number;
}
</script>

<template>
  <div v-if="view" class="trace" data-testid="agent-trace">
    <p class="trace-intro">
      The rules flagged this invoice, so the agent looked things up before proposing. It can only
      read. Each lookup whose result it could cite is listed here; sending its proposal counts as
      one of its calls.
    </p>
    <ul class="trace-chips" aria-label="This run in numbers">
      <li v-for="chip in view.chips" :key="chip" class="trace-chip mono" data-testid="trace-chip">{{ chip }}</li>
    </ul>
    <p v-if="view.untimed" class="small muted" data-testid="trace-untimed">
      This case ran before lookup times were recorded, so its lookups show no time.
    </p>
    <ol class="trace-steps">
      <li
        v-for="step in view.steps"
        :key="step.number"
        class="trace-step"
        :class="`step-${step.kind}`"
        :data-testid="`trace-step-${step.kind}`"
      >
        <span class="step-number" :class="`tone-${step.tone}`" aria-hidden="true">{{ step.number }}</span>
        <div class="step-body">
          <p :id="`trace-title-${step.number}`" class="step-title">
            <span v-if="step.tone === 'refused'" class="refused-label">Refused · </span>{{ step.title }}
          </p>
          <p v-if="step.text" class="step-text">{{ step.text }}</p>
          <p v-if="step.meta || step.detail" class="step-meta mono">
            <span v-if="step.meta">{{ step.meta }}</span>
            <template v-if="step.detail">
              <span v-if="step.meta" aria-hidden="true"> · </span>
              <button
                type="button"
                class="detail-toggle"
                :aria-expanded="open === step.number"
                :aria-controls="`trace-detail-${step.number}`"
                :aria-describedby="`trace-title-${step.number}`"
                data-testid="trace-detail-toggle"
                @click="toggle(step.number)"
              >
                {{ open === step.number ? "hide details" : "show details" }}
              </button>
            </template>
          </p>
          <div
            v-if="step.detail"
            :id="`trace-detail-${step.number}`"
            class="detail"
            :class="{ 'detail-open': open === step.number }"
            :hidden="open !== step.number"
            data-testid="trace-detail"
          >
            <div class="detail-clip">
            <dl class="detail-inner mono">
              <div><dt>asked</dt><dd>{{ step.detail.asked }}</dd></div>
              <div><dt>returned</dt><dd>{{ step.detail.returned }}</dd></div>
              <div>
                <dt>cited</dt>
                <dd>{{ step.detail.cited ? "yes, by the proposal" : "no, looked at only" }}</dd>
              </div>
            </dl>
            </div>
          </div>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.trace {
  display: grid;
  gap: var(--space-16);
}
.trace-intro {
  margin: 0;
  color: var(--muted);
}
.trace-chips {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-8);
}
.trace-chip {
  padding: var(--space-8) var(--space-12);
  border-radius: var(--radius-pill);
  background: var(--tint);
  font-size: 13px;
  line-height: 1;
}
.trace-steps {
  list-style: none;
  margin: 0;
  padding: 0;
}
.trace-step {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr);
  gap: var(--space-16);
  padding: var(--space-16) 0;
  border-bottom: 1px solid var(--rule);
}
.trace-step:last-child {
  border-bottom: 0;
}
.step-number {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-pill);
  background: var(--tint);
  color: var(--ink);
  font: 600 13px/1 var(--font-body);
}
.tone-clarify {
  background: var(--clarify-bg);
  color: var(--clarify-text);
}
.tone-block,
.tone-refused {
  background: var(--block-bg);
  color: var(--block);
}
.tone-approve {
  background: var(--approve-bg);
  color: var(--approve);
}
.step-body {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
.step-title {
  margin: 0;
  font-weight: 600;
}
.refused-label {
  color: var(--block);
}
.step-text {
  margin: 0;
  font-size: 15px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.step-meta {
  margin: 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.detail-toggle {
  /* A 44px tall target that does not push the mono line apart: negative margins of half the
     difference between the target and the line height (1.4em, set on .step-meta). */
  display: inline-flex;
  align-items: center;
  min-height: var(--target);
  margin: calc((1.4em - var(--target)) / 2) 0;
  border: 0;
  padding: 0 var(--space-4);
  background: none;
  color: var(--accent);
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
  vertical-align: baseline;
  cursor: pointer;
  touch-action: manipulation;
}
@media (hover: hover) and (pointer: fine) {
  .detail-toggle:hover {
    color: var(--ink);
  }
}
.detail {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--dur-move) var(--ease-out),
    opacity var(--dur-move) var(--ease-out);
}
.detail[hidden] {
  display: none;
}
.detail-open {
  grid-template-rows: 1fr;
  opacity: 1;
}
@starting-style {
  .detail-open {
    grid-template-rows: 0fr;
    opacity: 0;
  }
}
.detail-clip {
  min-height: 0;
  overflow: hidden;
}
.detail-inner {
  margin: var(--space-8) 0 0;
  padding: var(--space-12) var(--space-16);
  border-radius: var(--radius);
  background: var(--tint);
  font-size: 13px;
  line-height: 1.6;
}
.detail-inner div {
  display: grid;
  grid-template-columns: 9ch minmax(0, 1fr);
  gap: var(--space-8);
}
.detail-inner dt {
  color: var(--muted);
}
.detail-inner dd {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
