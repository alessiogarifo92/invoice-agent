<script setup lang="ts">
// Spend by vendor (#81, DESIGN.md element 9 "Band + ledger"): what the checked invoices add up
// to, by what happened to them. Without `vatId` it is the overview (band, tiles, blocked list,
// vendor ledger, months); with it, one vendor's page (tiles, blocked list, months, invoices).
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import { api } from "../api";
import { isUnreachable, userMessage } from "../api/client";
import type { Spend } from "../api/types";
import CaseCard from "../components/CaseCard.vue";
import MonthChart from "../components/MonthChart.vue";
import SplitBar from "../components/SplitBar.vue";
import { csvFileName, csvHref, vendorLedgerCsv } from "../lib/csv";
import { usePolling } from "../composables/usePolling";
import { useServerHealth } from "../composables/useServer";
import { flagTitle } from "../lib/flags";
import {
  blockedAmount,
  blockedHeadlines,
  blockedSentence,
  excludedSentence,
  money,
  periodRange,
  periods,
  rankVendors,
  share,
  tiles,
  vendorLine,
  vendorName,
} from "../lib/spend";

const props = defineProps<{ vatId?: string }>();
const route = useRoute();
const router = useRouter();
const health = useServerHealth();

const period = computed(() => {
  const value = route.query.period;
  return typeof value === "string" && /^\d{4}$/.test(value) ? value : "all";
});

// One instance serves both routes, so every answer carries the vendor and period it was for:
// an answer for another key reads as still loading, never as the page now asked for.
const key = computed(() => `${props.vatId ?? ""}|${period.value}`);
const errorKey = ref<string | null>(null);
const polling = usePolling<{ key: string; spend: Spend }>(
  async () => {
    const asked = key.value;
    try {
      return { key: asked, spend: await api.getSpend({ vendor: props.vatId, ...periodRange(period.value) }) };
    } catch (err) {
      errorKey.value = asked;
      throw err;
    }
  },
  { isDone: () => true },
);
onMounted(() => polling.start());
watch(key, () => {
  showAll.value = false;
  polling.refresh();
});
const error = computed(() => (errorKey.value === key.value ? polling.error.value : null));
watch(error, (err) => {
  if (isUnreachable(err)) health.reportUnreachable();
});

const data = computed(() => (polling.data.value?.key === key.value ? polling.data.value.spend : null));
const loading = computed(() => data.value === null && error.value === null);
const failedFirstLoad = computed(() => data.value === null && error.value !== null);

// The API lists every year with invoices whatever the period, so the choices never shrink.
const periodOptions = computed(() => {
  const years = new Set(data.value?.years ?? []);
  if (period.value !== "all") years.add(Number(period.value));
  return periods([...years].sort((a, b) => b - a));
});
function setPeriod(value: string): void {
  void router.replace({ query: value === "all" ? {} : { period: value } });
}

const currencies = computed(() => data.value?.currencies ?? []);
const single = computed(() => currencies.value.length === 1);
// The vendor page still lists its invoices when none of them can be added up.
const empty = computed(
  () => data.value !== null && currencies.value.length === 0 && (!props.vatId || data.value.invoices.length === 0),
);
const headlines = computed(() => blockedHeadlines(currencies.value, data.value?.excluded.blocked_unreadable ?? 0));
const sentence = computed(() => blockedSentence(data.value?.blocked_flags ?? {}));
const notCounted = computed(() => (data.value ? excludedSentence(data.value.excluded, data.value.undated) : null));

const showAll = ref(false);
const ranking = computed(() => rankVendors(data.value?.vendors ?? []));
const ledger = computed(() => (showAll.value ? [...ranking.value.shown, ...ranking.value.rest] : ranking.value.shown));

// The vendor page's heading: the record name, else as printed, else the VAT id.
const vendorRow = computed(() => data.value?.vendors[0] ?? null);
const title = computed(() => (props.vatId ? (vendorRow.value ? vendorName(vendorRow.value) : props.vatId) : "Spend by vendor"));
// The ledger as CSV, from the answer on screen (#88); no link when there is nothing to export.
const csv = computed(() => {
  const vendors = data.value?.vendors ?? [];
  if (!vendors.length) return null;
  return { href: csvHref(vendorLedgerCsv(vendors)), name: csvFileName(period.value, props.vatId) };
});

const periodQuery = computed(() => (period.value === "all" ? {} : { period: period.value }));

function day(iso: string | null): string {
  return iso ?? "no date";
}
</script>

<template>
  <div class="spend">
    <header class="spend-head">
      <RouterLink v-if="vatId" class="back" :to="{ name: 'spend', query: periodQuery }">← All vendors</RouterLink>
      <div class="title-row">
        <div class="title-text">
          <h1 data-testid="spend-title">{{ title }}</h1>
          <p v-if="vatId" class="mono vendor-id">
            {{ vatId }}<template v-if="vendorRow?.country"> · {{ vendorRow.country }}</template>
            <template v-if="vendorRow && !vendorRow.known"> · not in the vendor records</template>
          </p>
        </div>
        <div class="period-box">
          <label class="field period">
            <span class="field-label">Period</span>
            <select class="input" :value="period" data-testid="period" @change="setPeriod(($event.target as HTMLSelectElement).value)">
              <option v-for="p in periodOptions" :key="p.value" :value="p.value">{{ p.label }}</option>
            </select>
          </label>
          <a v-if="csv && !loading" class="csv-link" :href="csv.href" :download="csv.name" data-testid="csv-link">Download CSV</a>
        </div>
      </div>
      <p class="muted">
        Synthetic invoices only, by what the checks and the reviewer did with them. Each currency is
        added up on its own, never converted; the period is the invoice's issue date.
      </p>
    </header>

    <div v-if="loading" class="skeletons" aria-busy="true" data-testid="spend-loading">
      <span class="visually-hidden">Loading the totals…</span>
      <div v-for="n in 3" :key="n" class="skeleton skeleton-card" aria-hidden="true"></div>
    </div>

    <div v-else-if="failedFirstLoad" class="state" role="alert" data-testid="spend-error">
      <h2>{{ isUnreachable(error) ? "Waiting for the server" : "The totals could not be loaded" }}</h2>
      <p>{{ userMessage(error) }} This page retries on its own.</p>
      <button type="button" class="btn" @click="polling.refresh()">Try again now</button>
    </div>

    <div v-else-if="empty" class="state" data-testid="spend-empty">
      <h2>Nothing to add up{{ period === "all" ? " yet" : ` in ${period}` }}</h2>
      <p>
        Totals appear once invoices have been checked.
        <template v-if="notCounted">{{ notCounted }}</template>
      </p>
      <RouterLink class="btn" to="/">Go to the inbox</RouterLink>
    </div>

    <template v-else-if="data">
      <p v-if="vatId && !currencies.length" class="muted" data-testid="vendor-nothing-summed">
        None of this vendor's invoices{{ period === "all" ? "" : ` from ${period}` }} can be added up yet.
        <template v-if="notCounted">{{ notCounted }}</template>
      </p>
      <section
        v-if="!vatId"
        class="band"
        :class="data.blocked_total ? 'band-block' : 'band-approve'"
        aria-labelledby="band-title"
        data-testid="spend-band"
      >
        <p class="band-eyebrow">Stopped by the checks · {{ data.blocked_total }} {{ data.blocked_total === 1 ? "invoice" : "invoices" }}</p>
        <h2 id="band-title" class="band-title">
          <template v-if="headlines.length">
            <span v-for="line in headlines" :key="line" class="band-line">{{ line }}</span>
          </template>
          <template v-else>Nothing blocked</template>
        </h2>
        <p class="band-meaning">
          {{ data.blocked_total ? sentence : "None of the invoices in this period was stopped by the checks." }}
        </p>
      </section>

      <section v-for="c in currencies" :key="c.currency" class="currency" :aria-label="`Totals in ${c.currency}`">
        <h2 v-if="!single" class="currency-title mono">{{ c.currency }} · {{ money(c.total, c.currency) }}</h2>
        <ul class="tiles" data-testid="tiles">
          <li v-for="t in tiles(c, single)" :key="t.key" class="tile" :class="`tile-${t.key}`" :data-testid="`tile-${t.key}`">
            <span class="tile-label">{{ t.label }}<template v-if="t.share"> · {{ t.share }}</template></span>
            <span class="tile-amount mono">{{ t.amount }}</span>
            <span class="tile-count">{{ t.count }}</span>
          </li>
        </ul>
      </section>
      <p v-if="notCounted && currencies.length" class="muted" data-testid="not-counted">{{ notCounted }}</p>

      <section v-if="data.blocked_invoices.length" class="section" aria-labelledby="blocked-title">
        <h2 id="blocked-title">Blocked invoices</h2>
        <ol class="blocked" data-testid="blocked-list">
          <li v-for="(b, i) in data.blocked_invoices" :key="b.invoice_id">
            <RouterLink class="blocked-row" :to="{ name: 'review', params: { id: b.invoice_id } }">
              <span class="blocked-n mono" aria-hidden="true">{{ i + 1 }}</span>
              <span class="blocked-main">
                <span class="blocked-head">
                  <span class="blocked-title">{{ b.top_flag ? flagTitle(b.top_flag) : "Blocked" }} · {{ b.vendor_name ?? b.vendor_vat_id ?? "unknown vendor" }}</span>
                  <span class="mono blocked-amount" :class="{ 'blocked-unreadable': b.total === null }">{{ blockedAmount(b.total, b.currency) }}</span>
                </span>
                <span class="mono blocked-meta">{{ b.top_flag ?? "no_flag" }} · {{ b.invoice_number ?? "no number" }} · {{ day(b.issue_date) }}</span>
              </span>
            </RouterLink>
          </li>
        </ol>
        <p v-if="data.blocked_total > data.blocked_invoices.length" class="muted small">
          {{ data.blocked_invoices.length }} of {{ data.blocked_total }} blocked invoices: unreadable amounts first, then the largest.
        </p>
      </section>

      <section v-if="!vatId" class="section" aria-labelledby="ledger-title">
        <h2 id="ledger-title">Vendors</h2>
        <div class="ledger" data-testid="ledger">
          <div class="ledger-row ledger-header" aria-hidden="true">
            <span>Vendor</span><span class="num">Invoices</span><span class="num">Approved</span><span class="num">Waiting</span>
            <span class="num">Blocked</span><span class="num">Total</span><span>Split</span>
          </div>
          <ul class="ledger-list">
            <li v-for="v in ledger" :key="`${v.vat_id}-${v.currency}`">
              <RouterLink
                class="ledger-row ledger-link"
                :to="{ name: 'spend-vendor', params: { vatId: v.vat_id }, query: periodQuery }"
                data-testid="ledger-row"
              >
                <span class="vendor">
                  <span class="vendor-name">{{ vendorName(v) }}</span>
                  <span class="mono vendor-meta">{{ v.vat_id }}<template v-if="v.country"> · {{ v.country }}</template><span class="phone-only"> · {{ v.count }} {{ v.count === 1 ? "invoice" : "invoices" }}</span></span>
                </span>
                <span class="num mono desk-only"><span class="visually-hidden">Invoices: </span>{{ v.count }}</span>
                <span class="num mono desk-only"><span class="visually-hidden">Approved: </span>{{ money(v.approved.amount, v.currency) }}</span>
                <span class="num mono desk-only waiting"><span class="visually-hidden">Waiting: </span>{{ money(v.waiting.amount, v.currency) }}</span>
                <span class="num mono desk-only blocked-text"><span class="visually-hidden">Blocked: </span>{{ money(v.blocked.amount, v.currency) }}</span>
                <span class="num mono total"><span class="visually-hidden">Total: </span>{{ money(v.total, v.currency) }}</span>
                <span class="split-cell">
                  <SplitBar :totals="v" />
                  <span class="mono share desk-only" v-if="single">{{ share(v.total, currencies[0].total) }}</span>
                </span>
                <span class="phone-only phone-line">{{ vendorLine(v) }}</span>
              </RouterLink>
            </li>
          </ul>
        </div>
        <button v-if="ranking.rest.length && !showAll" type="button" class="btn more" data-testid="more-vendors" @click="showAll = true">
          Show {{ ranking.rest.length }} more {{ ranking.rest.length === 1 ? "vendor" : "vendors" }} ({{ ranking.restTotal }})
        </button>
      </section>

      <section v-if="currencies.length" class="section" aria-labelledby="months-title">
        <h2 id="months-title">By month</h2>
        <div v-for="c in currencies" :key="c.currency" class="month-block">
          <h3 v-if="!single" class="mono">{{ c.currency }}</h3>
          <MonthChart :months="data.months" :currency="c.currency" :small="Boolean(vatId)" />
        </div>
      </section>

      <section v-if="vatId" class="section" aria-labelledby="invoices-title">
        <h2 id="invoices-title">Invoices</h2>
        <ul class="cases" data-testid="vendor-invoices">
          <CaseCard v-for="card in data.invoices" :key="card.id" :card="card" />
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
.spend {
  max-width: var(--inbox-width);
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-32);
}
.spend-head {
  display: grid;
  gap: var(--space-16);
}
.back {
  justify-self: start;
  min-height: var(--target);
  display: inline-flex;
  align-items: center;
}
.title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-16);
}
.title-text {
  display: grid;
  gap: var(--space-4);
}
.vendor-id {
  margin: 0;
  color: var(--muted);
  font-size: 14px;
}
.period {
  min-width: 160px;
}
.period-box {
  display: grid;
  gap: var(--space-4);
  justify-items: start;
}
.csv-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 14px;
}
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
.band-approve {
  --band-bg: var(--approve-bg);
  --band-rule: var(--approve);
  --band-text: var(--approve);
}
.band-eyebrow {
  margin: 0;
  font-weight: 600;
  color: var(--band-text);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  font-size: 13px;
}
.band-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 40px;
  line-height: 1.1;
  display: grid;
}
.band-meaning {
  margin: 0;
}
@keyframes band-in {
  from {
    background: var(--ground);
  }
}
.currency {
  display: grid;
  gap: var(--space-12);
}
.currency-title {
  margin: 0;
  font-size: 18px;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-16);
  margin: 0;
  padding: 0;
  list-style: none;
}
.tile {
  display: grid;
  gap: var(--space-8);
  padding: var(--space-16) var(--space-24);
  border-radius: var(--radius);
}
.tile-approved {
  background: var(--approve-bg);
}
.tile-waiting {
  background: var(--clarify-bg);
}
.tile-blocked {
  background: var(--block-bg);
}
.tile-label {
  font-weight: 600;
}
.tile-amount {
  font-size: 24px;
  font-weight: 600;
}
.tile-count {
  font-size: 14px;
  color: var(--muted);
}
.tile-waiting .tile-count {
  color: var(--clarify-text);
}
.section {
  display: grid;
  gap: var(--space-16);
}
.section h2 {
  margin: 0;
}
.blocked {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: var(--space-8);
}
.blocked-row {
  display: flex;
  gap: var(--space-16);
  align-items: flex-start;
  min-height: var(--target);
  padding: var(--space-12);
  border-radius: var(--radius);
  color: inherit;
  text-decoration: none;
}
.blocked-row:hover {
  background: var(--tint);
}
.blocked-n {
  flex: 0 0 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--block-bg);
  color: var(--block);
  display: grid;
  place-items: center;
  font-size: 13px;
  font-weight: 600;
}
.blocked-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: var(--space-4);
}
.blocked-head {
  display: flex;
  justify-content: space-between;
  gap: var(--space-12);
  flex-wrap: wrap;
}
.blocked-title {
  font-weight: 600;
}
.blocked-amount {
  font-weight: 600;
}
.blocked-unreadable {
  font-family: inherit;
  font-style: italic;
  color: var(--muted);
}
.blocked-meta {
  font-size: 13px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.ledger {
  border: 1px solid var(--rule);
  border-radius: var(--radius);
  overflow: hidden;
}
.ledger-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.ledger-row {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) 0.7fr repeat(4, minmax(0, 1.1fr)) minmax(0, 1.3fr);
  gap: var(--space-12);
  align-items: center;
  padding: var(--space-12) var(--space-16);
}
.ledger-header {
  background: var(--tint);
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
}
.ledger-list li + li .ledger-link {
  border-top: 1px solid var(--rule);
}
.ledger-link {
  min-height: var(--target);
  color: inherit;
  text-decoration: none;
}
.ledger-link:hover {
  background: var(--tint);
}
.ledger-link:focus-visible {
  outline-offset: -3px;
}
.num {
  text-align: right;
  font-size: 14px;
}
.vendor {
  display: grid;
  min-width: 0;
}
.vendor-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.vendor-meta {
  font-size: 13px;
  color: var(--muted);
}
.waiting {
  color: var(--clarify-text);
}
.blocked-text {
  color: var(--block);
}
.total {
  font-weight: 600;
}
.split-cell {
  display: flex;
  align-items: center;
  gap: var(--space-8);
}
.share {
  font-size: 13px;
  color: var(--muted);
  min-width: 3ch;
  text-align: right;
}
.phone-only {
  display: none;
}
.more {
  justify-self: start;
}
.month-block {
  display: grid;
  gap: var(--space-8);
}
.month-block h3 {
  margin: 0;
}
.cases {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: var(--space-12);
}
.state {
  display: grid;
  justify-items: start;
  gap: var(--space-12);
  padding: var(--space-32);
  border-radius: var(--radius);
  background: var(--tint);
}
.state h2,
.state p {
  margin: 0;
}
.skeletons {
  display: grid;
  gap: var(--space-12);
}
.skeleton-card {
  height: 96px;
}
@media (max-width: 760px) {
  .band-title {
    font-size: 30px;
  }
  .tiles {
    grid-template-columns: minmax(0, 1fr);
  }
  .ledger-header,
  .desk-only {
    display: none;
  }
  .phone-only {
    display: inline;
  }
  .ledger-row {
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: var(--space-8);
  }
  .split-cell,
  .phone-line {
    grid-column: 1 / -1;
  }
  .phone-line {
    font-size: 14px;
    color: var(--muted);
  }
}
</style>
