<script setup lang="ts">
// Verdict A "Action band" (DESIGN.md, #67): the proposed action read at a glance. The band
// carries the action's own colours, but the word is always there too (never colour alone).
import { computed } from "vue";

import type { Action } from "../api/types";
import { ACTION_LABEL } from "../lib/status";
import { ACTION_MEANING } from "../lib/stories";
import { HEADLINES, eyebrowText } from "../lib/verdict";

const props = defineProps<{ action: Action; closedLabel?: string }>();
const eyebrow = computed(() => eyebrowText(ACTION_LABEL[props.action], props.closedLabel));
</script>

<template>
  <div class="band" :class="`band-${action}`" data-testid="verdict-band" :data-action="action">
    <p class="band-eyebrow" data-testid="verdict-eyebrow">
      <svg
        class="band-icon"
        viewBox="0 0 24 24"
        width="24"
        height="24"
        aria-hidden="true"
        focusable="false"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path v-if="action === 'block'" d="M5.6 5.6l12.8 12.8" />
        <path v-else-if="action === 'clarify'" d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 16.8v.1" />
        <path v-else d="M8 12.4l2.8 2.8L16.2 9.6" />
      </svg>
      <span>{{ eyebrow }}</span>
    </p>
    <h1 id="verdict-title" class="band-title">{{ HEADLINES[action] }}</h1>
    <p class="band-meaning" data-testid="verdict-meaning">{{ ACTION_MEANING[action] }}</p>
  </div>
</template>

<style scoped>
.band {
  display: grid;
  gap: var(--space-12);
  padding: var(--space-24) var(--space-24) var(--space-24) calc(var(--space-24) + var(--space-4));
  border-left: 6px solid var(--band-rule);
  border-radius: var(--radius);
  background: var(--band-bg);
  animation: band-in var(--dur-move) var(--ease-out);
}
.band-block {
  --band-bg: var(--block-bg);
  --band-rule: var(--block);
  --band-text: var(--block);
}
.band-clarify {
  --band-bg: var(--clarify-bg);
  --band-rule: var(--clarify);
  --band-text: var(--clarify-text);
}
.band-approve {
  --band-bg: var(--approve-bg);
  --band-rule: var(--approve);
  --band-text: var(--approve);
}
/* Only the tint fades in; the headline itself never animates (DESIGN.md, "Motion"). */
@keyframes band-in {
  from {
    background-color: var(--ground);
  }
}
.band-eyebrow {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  margin: 0;
  font: 600 14px/1.3 var(--font-body);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--band-text);
}
.band-icon {
  flex: none;
}
.band-title {
  margin: 0;
  font-size: 44px;
  line-height: 1.08;
  color: var(--ink);
}
.band-meaning {
  margin: 0;
  color: var(--ink);
}
@media (max-width: 560px) {
  .band {
    padding: var(--space-16) var(--space-16) var(--space-16) var(--space-24);
  }
  .band-title {
    font-size: 34px;
  }
}
</style>
