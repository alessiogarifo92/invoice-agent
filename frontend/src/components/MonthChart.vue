<script setup lang="ts">
// Spend by issue month (DESIGN.md element 9): stacked columns, one per month from the first to
// the last, with a legend and a table that says the same thing in words and numbers.
import { computed, ref } from "vue";

import type { SpendMonth } from "../api/types";
import { BUCKETS, BUCKET_LABEL, money, monthColumns, toCents } from "../lib/spend";

const props = withDefaults(defineProps<{ months: SpendMonth[]; currency: string; small?: boolean }>(), {
  small: false,
});
const columns = computed(() => monthColumns(props.months, props.currency));
const asTable = ref(false);
const summary = computed(() => {
  const cols = columns.value;
  if (!cols.length) return "";
  const top = cols.reduce((a, b) => (toCents(b.totals.total) > toCents(a.totals.total) ? b : a));
  return `${cols.length} months from ${cols[0].label} to ${cols[cols.length - 1].label}; highest ${top.label}, ${money(top.totals.total, props.currency)}.`;
});
function partHeight(amount: string, total: string): number {
  const t = toCents(total);
  return t > 0n ? Number((toCents(amount) * 10000n) / t) / 100 : 0;
}
</script>

<template>
  <div class="month-chart" :class="{ small }" data-testid="month-chart">
    <div class="chart-head">
      <ul class="legend" aria-label="Legend">
        <li v-for="key in BUCKETS" :key="key"><span class="swatch" :class="`seg-${key}`" aria-hidden="true"></span>{{ BUCKET_LABEL[key] }}</li>
      </ul>
      <button v-if="columns.length" type="button" class="btn btn-quiet" :aria-pressed="asTable" data-testid="chart-toggle" @click="asTable = !asTable">
        {{ asTable ? "Show as a chart" : "Show as a table" }}
      </button>
    </div>
    <p v-if="!columns.length" class="muted" data-testid="chart-undated">No dated invoices to place in months.</p>
    <div v-else-if="!asTable" class="columns" role="img" :aria-label="summary">
      <div v-for="col in columns" :key="col.month" class="col" :title="`${col.label}: ${money(col.totals.total, currency)}`">
        <div class="bar-area"><div class="stack" :style="{ height: `${col.height * 100}%` }">
          <template v-for="key in [...BUCKETS].reverse()" :key="key">
            <span
              v-if="toCents(col.totals[key].amount) > 0n"
              class="seg"
              :class="`seg-${key}`"
              :style="{ flexGrow: partHeight(col.totals[key].amount, col.totals.total) }"
            ></span>
          </template>
        </div></div>
        <span class="col-label mono" aria-hidden="true">{{ col.label.slice(0, 3) }}</span>
      </div>
    </div>
    <table v-else class="month-table" data-testid="month-table">
      <caption class="visually-hidden">Spend by issue month, {{ currency }}</caption>
      <thead>
        <tr><th scope="col">Month</th><th v-for="key in BUCKETS" :key="key" scope="col">{{ BUCKET_LABEL[key] }}</th><th scope="col">Total</th></tr>
      </thead>
      <tbody>
        <tr v-for="col in columns" :key="col.month">
          <th scope="row">{{ col.label }}</th>
          <td v-for="key in BUCKETS" :key="key" class="mono">{{ money(col.totals[key].amount, currency) }}</td>
          <td class="mono">{{ money(col.totals.total, currency) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.month-chart {
  display: grid;
  gap: var(--space-16);
}
.chart-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-12);
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-16);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 14px;
}
.legend li {
  display: flex;
  align-items: center;
  gap: var(--space-8);
}
.swatch {
  display: inline-block;
  width: 14px;
  height: 14px;
  border-radius: 2px;
}
.columns {
  display: flex;
  align-items: stretch;
  gap: var(--space-8);
  height: 220px;
  overflow-x: auto;
}
.small .columns {
  height: 140px;
}
.col {
  flex: 1 0 28px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: stretch;
  gap: var(--space-8);
}
.bar-area {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.seg {
  flex-basis: 0;
  min-height: 6px;
  border-radius: 2px;
}
.col-label {
  font-size: 12px;
  color: var(--muted);
  text-align: center;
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
.month-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.month-table th,
.month-table td {
  padding: var(--space-8);
  border-bottom: 1px solid var(--rule);
  text-align: right;
}
.month-table th:first-child {
  text-align: left;
}
</style>
