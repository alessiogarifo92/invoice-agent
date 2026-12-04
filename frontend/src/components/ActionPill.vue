<script setup lang="ts">
// The action is never colour alone: the pill always carries its word (DESIGN.md, "Palette").
import type { Action } from "../api/types";
import { ACTION_LABEL } from "../lib/status";

// `paused`: a clock before the word, so a case waiting for the budget reset reads at a glance.
defineProps<{ action: Action | null; fallback?: string; paused?: boolean }>();
</script>

<template>
  <span class="pill" :class="action ? `pill-${action}` : 'pill-none'">
    <svg
      v-if="paused && !action"
      class="pill-icon"
      data-testid="pill-clock"
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" />
      <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
    {{ action ? ACTION_LABEL[action] : (fallback ?? "No action yet") }}
  </span>
</template>

<style scoped>
.pill {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 2px 12px;
  border-radius: var(--radius-pill);
  font: 600 13px/1.2 var(--font-body);
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.pill-icon {
  flex: none;
  margin-right: 6px;
}
.pill-approve {
  background: var(--approve-bg);
  color: var(--approve);
}
.pill-clarify {
  background: var(--clarify-bg);
  color: var(--clarify);
}
.pill-block {
  background: var(--block-bg);
  color: var(--block);
}
.pill-none {
  background: var(--ground);
  color: var(--muted);
  box-shadow: inset 0 0 0 1px var(--rule);
}
</style>
