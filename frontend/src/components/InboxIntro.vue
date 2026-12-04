<script setup lang="ts">
// The inbox intro (#57): what the app does, where to start, what the actions mean. It renders
// before the cases load (the free host may still be waking up): story links then point to the
// sample PDFs, and switch to the cases once the inbox has them.
import { computed } from "vue";
import { RouterLink } from "vue-router";

import type { Action, InvoiceCard } from "../api/types";
import { ACTION_MEANING, STORIES, storyTarget } from "../lib/stories";
import ActionPill from "./ActionPill.vue";

const props = defineProps<{ cards: readonly InvoiceCard[] }>();

const STEPS = [
  ["Read", "The PDF's fields are extracted and every value is tied to the text."],
  ["Check", "Rules compare it with purchase orders, contracts and vendor records; an AI agent can only raise the risk."],
  ["You decide", "A person approves, asks for clarification or blocks. Every step is logged."],
] as const;

const ACTIONS: Action[] = ["block", "clarify", "approve"];

const stories = computed(() => STORIES.map((story) => ({ ...story, target: storyTarget(story, props.cards) })));
</script>

<template>
  <section class="intro" aria-labelledby="intro-title" data-testid="inbox-intro">
    <p id="intro-title" class="intro-lead">
      AI checks supplier invoices before anyone pays them. The rules come first, the agent can
      only raise the risk, and a person makes the call.
    </p>

    <ol class="steps">
      <li v-for="([title, text], i) in STEPS" :key="title" class="step">
        <span class="step-n mono" aria-hidden="true">{{ i + 1 }}</span>
        <span class="step-body">
          <strong class="step-title">{{ title }}</strong>
          <span class="step-text">{{ text }}</span>
        </span>
      </li>
    </ol>

    <div class="stories">
      <h2>Start with a story</h2>
      <ul class="story-list" data-testid="stories">
        <li v-for="story in stories" :key="story.seed">
          <RouterLink
            v-if="story.target.kind === 'case'"
            class="story"
            :to="{ name: 'review', params: { id: story.target.id } }"
            data-testid="story"
          >
            <span class="story-hook">{{ story.hook }}</span>
            <span class="story-ref mono">{{ story.seed }}</span>
          </RouterLink>
          <a v-else class="story" :href="story.target.href" target="_blank" rel="noopener" data-testid="story">
            <span class="story-hook">{{ story.hook }}</span>
            <span class="story-ref mono">{{ story.seed }} · sample PDF</span>
          </a>
        </li>
      </ul>
    </div>

    <details class="meanings" data-testid="action-meanings">
      <summary>What do Block, Clarify and Approve mean?</summary>
      <dl>
        <div v-for="action in ACTIONS" :key="action" class="meaning">
          <dt><ActionPill :action="action" /></dt>
          <dd>{{ ACTION_MEANING[action] }}</dd>
        </div>
      </dl>
    </details>
  </section>
</template>

<style scoped>
.intro {
  display: grid;
  gap: var(--space-24);
}
.intro-lead {
  margin: 0;
  max-width: 62ch;
  font-size: 19px;
  line-height: 1.5;
  color: var(--ink);
}
.steps {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-16);
}
.step {
  display: flex;
  gap: var(--space-12);
  align-items: start;
}
.step-n {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-pill);
  background: var(--tint);
  color: var(--accent);
  font-size: 14px;
}
.step-body {
  display: grid;
  gap: var(--space-4);
}
.step-title {
  font-family: var(--font-display);
}
.step-text {
  color: var(--muted);
  font-size: 15px;
}
.stories {
  display: grid;
  gap: var(--space-8);
}
.stories h2 {
  margin: 0;
  font-family: var(--font-body);
  font-size: 14px;
  font-weight: 600;
  color: var(--muted);
}
.story-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-8) var(--space-12);
}
.story {
  display: grid;
  gap: var(--space-4);
  min-height: var(--target);
  padding: var(--space-12) var(--space-16);
  border: 1px solid var(--rule);
  border-radius: var(--radius);
  color: var(--ink);
  text-decoration: none;
  transition:
    border-color var(--dur-fast) var(--ease-out),
    background-color var(--dur-fast) var(--ease-out);
}
.story:hover {
  border-color: var(--accent);
}
.story:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.story-ref {
  color: var(--muted);
  font-size: 13px;
}
.meanings summary {
  min-height: var(--target);
  display: flex;
  align-items: center;
  cursor: pointer;
  color: var(--accent);
}
.meanings dl {
  margin: var(--space-8) 0 0;
  display: grid;
  gap: var(--space-8);
}
.meaning {
  display: flex;
  gap: var(--space-12);
  align-items: center;
}
.meaning dt {
  flex: none;
  width: 88px;
}
.meaning dd {
  margin: 0;
}
@media (max-width: 760px) {
  .steps,
  .story-list {
    grid-template-columns: 1fr;
  }
  .intro-lead {
    font-size: 17px;
  }
}
</style>
