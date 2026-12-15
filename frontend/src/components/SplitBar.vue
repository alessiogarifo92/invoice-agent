<script setup lang="ts">
// One row's split of approved / waiting / blocked (DESIGN.md element 9): segments 2px apart,
// at least 6px wide, zero buckets not drawn. Blocked is striped, so it never relies on hue
// alone; the words sit next to the bar wherever it is used.
import { computed } from "vue";

import type { SpendTotals } from "../api/types";
import { BUCKET_LABEL, segments, share } from "../lib/spend";

const props = defineProps<{ totals: SpendTotals }>();
const parts = computed(() => segments(props.totals));
const label = computed(() =>
  parts.value.map((p) => `${BUCKET_LABEL[p.key]} ${share(props.totals[p.key].amount, props.totals.total)}`).join(", "),
);
</script>

<template>
  <span class="split" role="img" :aria-label="label || 'Nothing to split'">
    <span
      v-for="part in parts"
      :key="part.key"
      class="seg"
      :class="`seg-${part.key}`"
      :style="{ flexGrow: part.fraction }"
    ></span>
  </span>
</template>

<style scoped>
.split {
  display: flex;
  gap: 2px;
  width: 100%;
  height: 10px;
}
.seg {
  flex-basis: 0;
  min-width: 6px;
  border-radius: 2px;
}
.seg-approved {
  background: var(--approve);
}
.seg-waiting {
  background: var(--clarify);
}
.seg-blocked {
  background: repeating-linear-gradient(135deg, var(--block) 0 4px, #e8968c 4px 7px);
}
</style>
