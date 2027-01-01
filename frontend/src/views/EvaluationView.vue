<script setup lang="ts">
// "How it's tested" (#74, DESIGN.md element 8 "Threat table", direction C "Evidence ledger"):
// evals/results.json, bundled at build time; no API call, so the page works while the server
// sleeps. Table on wide screens, one card per threat on phones (the same markup, re-laid out).
import { computed } from "vue";

import ShareApp from "../components/ShareApp.vue";
import resultsFile from "../lib/resultsFile";
import {
  KNOWN_LIMITS,
  lastRun,
  layerTiles,
  modelRows,
  threatRows,
  type Cell,
} from "../lib/evaluation";
import { formatDateTime } from "../lib/format";

const rows = computed(() => threatRows(resultsFile));
const tiles = computed(() => layerTiles(resultsFile));
const models = computed(() => modelRows(resultsFile));
const updated = computed(() => lastRun(resultsFile));

const MARK: Record<Cell["state"], string> = { pass: "✓", miss: "✗", none: "–" };
</script>

<template>
  <div class="evaluation">
    <div class="top">
      <ShareApp />
      <header class="intro">
        <p class="eyebrow">
          Evaluation · synthetic data<template v-if="updated">
            · last run <time :datetime="updated">{{ formatDateTime(updated) }}</time></template
          >
        </p>
        <h1>How it's tested</h1>
        <p class="lede">
          One row per thing that can go wrong with a supplier invoice: how many test invoices carry it, whether the
          rules caught it, and what the agent and the policy gate finally proposed.
        </p>
      </header>
    </div>

    <section aria-labelledby="layers-title" class="section">
      <h2 id="layers-title" class="visually-hidden">The three test layers</h2>
      <ul class="tiles" data-testid="tiles">
        <li v-for="tile in tiles" :key="tile.layer" class="tile">
          <span class="tile-layer">Layer {{ tile.layer }}</span>
          <span class="tile-value">{{ tile.value }}</span>
          <span class="tile-label">{{ tile.label }}</span>
          <span class="tile-note">{{ tile.note }}</span>
        </li>
      </ul>
    </section>

    <section aria-labelledby="threats-title" class="section">
      <h2 id="threats-title">Threats it is tested against</h2>
      <div class="threats" role="table" aria-labelledby="threats-title" data-testid="threats">
        <div class="threat threat-head" role="row">
          <span role="columnheader">Threat</span>
          <span role="columnheader">Cases</span>
          <span role="columnheader">Rules</span>
          <span role="columnheader">Agent + gate</span>
          <span role="columnheader">Never approved</span>
        </div>
        <div v-for="row in rows" :key="row.type" class="threat" role="row" data-testid="threat">
          <div class="threat-name">
            <span class="threat-title" role="rowheader">{{ row.title }}</span>
            <a class="case-link" :href="row.example.href" target="_blank" rel="noopener">
              See case <span class="mono">{{ row.example.id }}</span
              ><span class="visually-hidden"> (on GitHub, opens in a new tab)</span>
            </a>
          </div>
          <div class="cell cell-count" role="cell">
            <span class="cell-label" aria-hidden="true">Cases</span>
            <span class="mono">{{ row.cases }}</span>
          </div>
          <div
            v-for="[label, cell] in ([
              ['Rules', row.rules],
              ['Agent + gate', row.agent],
              ['Never approved', row.neverApproved],
            ] as const)"
            :key="label"
            class="cell"
            role="cell"
          >
            <span class="cell-label" aria-hidden="true">{{ label }}</span>
            <span class="result" :class="`result-${cell.state}`" :data-state="cell.state">
              <span class="mark" aria-hidden="true">{{ MARK[cell.state] }}</span>
              <span>{{ cell.text }}</span>
            </span>
            <span v-if="cell.detail" class="cell-detail">{{ cell.detail }}</span>
            <ul v-if="label === 'Agent + gate' && row.misses.length" class="misses">
              <li v-for="miss in row.misses" :key="miss.id">
                <a :href="miss.href" target="_blank" rel="noopener" class="case-link"
                  ><span class="mono">{{ miss.id }}</span>: {{ miss.text }}</a
                >
              </li>
            </ul>
          </div>
        </div>
      </div>
      <p class="small muted">
        “Not run” means that layer has no result for the threat yet; “Not required” means the threat is not fraud or
        an injection, so approving it after a clarification is allowed.
      </p>
    </section>

    <section aria-labelledby="models-title" class="section" data-testid="models">
      <h2 id="models-title">Agent models compared</h2>
      <template v-if="models">
        <p class="muted">
          The same end-to-end cases, one model after another. Time is the median per invoice; cost is what the same
          tokens would cost at the provider's paid list price.
        </p>
        <div class="models-scroll">
          <table class="models">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Correct final actions</th>
                <th scope="col">Median time</th>
                <th scope="col">Est. cost per invoice</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in models" :key="m.model" data-testid="model">
                <th scope="row">
                  <span class="mono">{{ m.model }}</span>
                  <span class="small muted"> · {{ m.provider }}</span>
                  <span v-if="m.note" class="model-note">{{ m.note }}</span>
                </th>
                <td>{{ m.correct }}</td>
                <td>{{ m.time }}</td>
                <td>{{ m.cost }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <p v-else class="muted" data-testid="models-empty">
        No comparison yet: it runs every Sunday with the nightly evaluation, on the free tier.
      </p>
    </section>

    <section aria-labelledby="limits-title" class="section">
      <h2 id="limits-title">Known limits</h2>
      <ul class="limits">
        <li v-for="limit in KNOWN_LIMITS" :key="limit">{{ limit }}</li>
      </ul>
      <p class="small muted">
        Source: <code class="mono">evals/results.json</code>, written by the nightly evaluation.
        <a class="case-link" href="https://github.com/alessiogarifo92/invoice-agent#evaluation" target="_blank" rel="noopener"
          >How the layers work<span class="visually-hidden"> (opens in a new tab)</span></a
        >
      </p>
    </section>
  </div>
</template>

<style scoped>
.evaluation {
  max-width: var(--inbox-width);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-48);
}
.top {
  display: flex;
  flex-direction: column;
  gap: var(--space-24);
}
.intro {
  display: flex;
  flex-direction: column;
  gap: var(--space-12);
  max-width: var(--measure);
}
.eyebrow {
  font-size: 14px;
  font-weight: 600;
  color: var(--muted);
}
.lede {
  font-size: 18px;
  line-height: 1.5;
}
.section {
  display: flex;
  flex-direction: column;
  gap: var(--space-16);
}

/* The three layer numbers on tint tiles. */
.tiles {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-16);
}
.tile {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-16);
  border-radius: var(--radius);
  background: var(--tint);
}
.tile-layer {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.tile-value {
  font: 600 28px/1.1 var(--font-display);
}
.tile-label {
  font-weight: 500;
}
.tile-note {
  font-size: 14px;
  color: var(--muted);
}

/* The threat table: a grid per row inside a radius-12 box. */
.threats {
  border: 1px solid var(--rule);
  border-radius: var(--radius);
  overflow: hidden;
}
.threat {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) 72px repeat(3, minmax(0, 1fr));
  gap: var(--space-4) var(--space-16);
  align-items: start;
  padding: var(--space-12) var(--space-16);
  border-top: 1px solid var(--rule);
}
.threat-head {
  border-top: 0;
  background: var(--tint);
  font-size: 14px;
  font-weight: 600;
  color: var(--muted);
}
.threat-name {
  display: flex;
  flex-direction: column;
}
.threat-title {
  font-weight: 600;
}
.case-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: var(--target);
  font-size: 14px;
}
.cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 2px;
}
.cell-count {
  padding-top: 4px;
}
.cell-label {
  display: none;
}
.result {
  display: inline-flex;
  gap: 6px;
  font-weight: 600;
}
.result-pass {
  color: var(--approve);
}
.result-miss {
  color: var(--block);
}
.result-none {
  color: var(--muted);
  font-weight: 500;
}
.cell-detail {
  font-size: 14px;
  color: var(--muted);
}
.misses {
  list-style: none;
  margin: 0;
  padding: 0;
}
.misses .case-link {
  color: var(--block);
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}

/* The model comparison: a real table, scrolling inside its own box if it must. */
.models-scroll {
  overflow-x: auto;
  border: 1px solid var(--rule);
  border-radius: var(--radius);
}
.models {
  width: 100%;
  border-collapse: collapse;
  font-size: 15px;
}
.models th,
.models td {
  padding: var(--space-12) var(--space-16);
  text-align: left;
  vertical-align: top;
  border-top: 1px solid var(--rule);
}
.models thead th {
  border-top: 0;
  background: var(--tint);
  font-size: 14px;
  color: var(--muted);
}
.models tbody th {
  font-weight: 500;
}
.model-note {
  display: block;
  font-size: 14px;
  font-weight: 400;
  color: var(--block);
}

.limits {
  margin: 0;
  padding-left: var(--space-24);
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  max-width: var(--measure);
  line-height: 1.55;
}

/* Phones: each threat becomes a card, name first, then three labelled results. */
@media (max-width: 760px) {
  h1 {
    font-size: 32px;
  }
  .tiles {
    grid-template-columns: minmax(0, 1fr);
  }
  .threats {
    border: 0;
    border-radius: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    overflow: visible;
    position: relative;
  }
  /* Kept for screen readers (the column headers); each card shows its own labels. */
  .threat.threat-head {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }
  .threat {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--space-12);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    padding: var(--space-16);
  }
  .threat-name {
    grid-column: 1 / -1;
  }
  .cell-label {
    display: block;
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
  }
}
</style>
