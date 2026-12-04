<script setup lang="ts">
// Header B "Chain mark" (DESIGN.md, #67): read → check → decide. The last node is filled:
// the decision is a person's. Decorative; the link around it carries the product name.
</script>

<template>
  <svg
    class="chain-mark"
    data-testid="chain-mark"
    viewBox="0 0 44 16"
    width="44"
    height="16"
    aria-hidden="true"
    focusable="false"
  >
    <circle cx="6" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2" />
    <circle cx="22" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2" />
    <circle cx="38" cy="8" r="5" fill="currentColor" stroke="currentColor" stroke-width="2" />
    <path d="M11 8h6M27 8h6" stroke="currentColor" stroke-width="2" />
  </svg>
</template>

<style scoped>
.chain-mark {
  flex: none;
  color: var(--accent);
}
</style>
