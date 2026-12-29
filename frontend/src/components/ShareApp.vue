<script setup lang="ts">
// "Share invoice-agent" (#95, DESIGN.md element 11): a row that opens a full-screen QR code to
// hold up to someone nearby, with the native share sheet and Copy link under it. A modal
// <dialog>: focus is trapped, Escape closes it, and focus goes back to the row.
import { computed, nextTick, ref } from "vue";

import { APP_NAME, QUIET_ZONE, canShare, copyLink, openShareSheet, qrShape, shareUrl } from "../lib/share";

type Notice = "copied" | "copy-failed" | "share-failed";

const NOTICES: Record<Notice, string> = {
  copied: "Link copied",
  "copy-failed": "Couldn't copy. The link is selected.",
  "share-failed": "Sharing failed. Copy the link instead.",
};

const url = shareUrl();
const host = url.replace(/^https?:\/\//, "");
const qr = qrShape(url);
const framed = `${-QUIET_ZONE} ${-QUIET_ZONE} ${qr.modules + 2 * QUIET_ZONE} ${qr.modules + 2 * QUIET_ZONE}`;

const row = ref<HTMLButtonElement | null>(null);
const dialog = ref<HTMLDialogElement | null>(null);
const link = ref<HTMLElement | null>(null);
const hasSheet = ref(false);
const sharing = ref(false);
const notice = ref<Notice | null>(null);
const message = computed(() => (notice.value ? NOTICES[notice.value] : ""));

function open(): void {
  notice.value = null;
  hasSheet.value = canShare(url);
  dialog.value?.showModal();
}

function onClose(): void {
  row.value?.focus();
}

async function share(): Promise<void> {
  // A second call while the sheet is open is refused by the browser: not a failure to report.
  if (sharing.value) return;
  sharing.value = true;
  notice.value = null;
  const result = await openShareSheet(url);
  sharing.value = false;
  if (result === "failed") notice.value = "share-failed";
}

async function copy(): Promise<void> {
  notice.value = null;
  const copied = await copyLink(url);
  notice.value = copied ? "copied" : "copy-failed";
  if (copied) return;
  await nextTick();
  if (link.value) window.getSelection()?.selectAllChildren(link.value);
}
</script>

<template>
  <button ref="row" type="button" class="share-row" aria-haspopup="dialog" data-testid="share-row" @click="open">
    <span class="row-qr" aria-hidden="true">
      <!-- One CSS px per module: any other size draws uneven modules on a 1x display. -->
      <svg
        :width="qr.modules"
        :height="qr.modules"
        :viewBox="`0 0 ${qr.modules} ${qr.modules}`"
        shape-rendering="crispEdges"
      >
        <path :d="qr.path" fill="currentColor" />
      </svg>
    </span>
    <span class="row-text">
      <span class="row-title">Share {{ APP_NAME }}</span>
      <span class="row-hint">QR code or link</span>
    </span>
    <svg class="row-chevron" viewBox="0 0 8 14" aria-hidden="true"><path d="m1 1 6 6-6 6" /></svg>
  </button>

  <dialog ref="dialog" class="share-page" aria-labelledby="share-title" data-testid="share-page" @close="onClose">
    <div class="share-layout">
      <button type="button" class="share-close" aria-label="Close" @click="dialog?.close()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m1.5 1.5 13 13m0-13-13 13" /></svg>
      </button>
      <h2 id="share-title" class="share-title">{{ APP_NAME }}</h2>
      <svg
        class="share-qr"
        :viewBox="framed"
        shape-rendering="crispEdges"
        role="img"
        :aria-label="`QR code for ${host}`"
        data-testid="share-qr"
      >
        <path :d="qr.path" fill="currentColor" />
      </svg>
      <div class="share-caption">
        <p class="share-hint">Point the camera at the code</p>
        <p class="share-link">
          <span ref="link" :class="{ picked: notice === 'copy-failed' }" data-testid="share-link">{{
            notice === "copy-failed" ? url : host
          }}</span>
        </p>
      </div>
      <div class="share-actions">
        <p class="share-notice" role="status" data-testid="share-notice">{{ message }}</p>
        <button v-if="hasSheet" type="button" class="share-btn share-btn-main" @click="share">
          <svg class="share-icon" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M9 11.5V1.5M5.5 5 9 1.5 12.5 5M4.5 8H2.5v8.5h13V8h-2" />
          </svg>
          Share
        </button>
        <button type="button" class="share-btn" :class="{ 'share-btn-main': !hasSheet }" @click="copy">
          Copy link
        </button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.share-row {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  max-width: 420px;
  min-height: 62px;
  padding: var(--space-8) var(--space-16);
  border: 1px solid var(--accent);
  border-radius: var(--radius);
  background: var(--ground);
  color: var(--ink);
  font: 400 16px/1.3 var(--font-body);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color var(--dur-fast) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .share-row:hover {
    background: var(--tint);
  }
}
.row-qr {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
}
.row-text {
  display: grid;
  flex: 1 1 auto;
}
.row-title {
  font-weight: 600;
}
.row-hint {
  font-size: 13px;
  color: var(--muted);
}
.row-chevron {
  flex: none;
  width: 6px;
  height: 12px;
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
}

.share-page {
  width: 100vw;
  max-width: none;
  height: 100dvh;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--accent);
  color: var(--ground);
  transition: opacity var(--dur-move) var(--ease-out);
}
@starting-style {
  .share-page[open] {
    opacity: 0;
  }
}
.share-page :focus-visible {
  outline-color: var(--ground);
}
.share-layout {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-sizing: border-box;
  min-height: 100%;
  padding: calc(96px + env(safe-area-inset-top)) 20px calc(20px + env(safe-area-inset-bottom));
}
.share-close {
  position: absolute;
  top: calc(14px + env(safe-area-inset-top));
  left: calc(9px + env(safe-area-inset-left));
  display: grid;
  place-items: center;
  width: var(--target);
  height: var(--target);
  padding: 0;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.share-close svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
}
.share-title {
  font-size: 34px;
  line-height: 1.3;
  text-align: center;
}
/* The white card is the SVG itself: its viewBox carries the 4-module quiet zone. */
.share-qr {
  flex: none;
  width: min(298px, 100%);
  aspect-ratio: 1;
  margin-top: var(--space-24);
  border-radius: var(--radius);
  background: var(--ground);
  color: var(--ink);
}
.share-caption {
  margin-top: var(--space-16);
  text-align: center;
}
.share-hint {
  font-weight: 500;
}
.share-link {
  font-size: 13px;
  overflow-wrap: anywhere;
  user-select: all;
}
.picked {
  padding: 2px var(--space-8);
  border-radius: 4px;
  background: var(--ground);
  color: var(--accent);
}
.share-link ::selection {
  background: var(--ground);
  color: var(--accent);
}
.share-actions {
  display: grid;
  gap: 10px;
  width: 100%;
  max-width: 420px;
  margin-top: auto;
}
.share-notice {
  min-height: 24px;
  margin-top: var(--space-16);
  font-size: 15px;
  font-weight: 500;
  text-align: center;
}
.share-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: var(--target-decision);
  padding: 0 var(--space-16);
  border: 1px solid rgba(255, 255, 255, 0.6);
  border-radius: var(--radius);
  background: transparent;
  color: var(--ground);
  font: 600 16px/1.2 var(--font-body);
  cursor: pointer;
  user-select: none;
  touch-action: manipulation;
  transition:
    background-color var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease-out);
}
.share-btn-main {
  border-color: var(--ground);
  background: var(--ground);
  color: var(--accent);
}
.share-btn:active {
  transform: scale(0.97);
}
@media (hover: hover) and (pointer: fine) {
  .share-btn:hover {
    background: rgba(255, 255, 255, 0.12);
  }
  .share-btn-main:hover {
    background: var(--approve-bg);
  }
}
.share-icon {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
}

/* Short windows: the code gives up height first, so close and both buttons stay on screen. */
@media (max-height: 720px) {
  .share-layout {
    padding-top: calc(56px + env(safe-area-inset-top));
  }
  .share-title {
    font-size: 28px;
  }
  .share-qr {
    width: min(298px, 100%, max(180px, calc(100dvh - 372px)));
    margin-top: var(--space-12);
  }
}
/* Desktop and tablets: one centred group, instead of buttons at the far bottom. */
@media (min-width: 700px) and (min-height: 721px) {
  .share-layout {
    justify-content: center;
    padding-top: var(--space-72);
  }
  .share-actions {
    max-width: 298px;
    margin-top: 0;
  }
}
/* A phone on its side: the code on the left at full height, the rest on the right. */
@media (orientation: landscape) and (max-height: 560px) {
  .share-layout {
    display: grid;
    grid-template-columns: auto minmax(0, 340px);
    grid-template-rows: 1fr auto auto auto 1fr;
    justify-content: center;
    column-gap: var(--space-48);
    padding: 20px calc(64px + env(safe-area-inset-right)) 20px calc(64px + env(safe-area-inset-left));
  }
  .share-qr {
    grid-column: 1;
    grid-row: 1 / -1;
    align-self: center;
    width: min(298px, calc(100dvh - 40px), 42vw);
    margin-top: 0;
  }
  .share-title,
  .share-caption,
  .share-actions {
    grid-column: 2;
  }
  .share-title {
    grid-row: 2;
    font-size: 28px;
  }
  .share-caption {
    grid-row: 3;
    margin-top: var(--space-4);
  }
  .share-actions {
    grid-row: 4;
    margin-top: 0;
  }
  .share-notice {
    margin-top: var(--space-8);
  }
}
@media (prefers-reduced-motion: reduce) {
  .share-btn:active {
    transform: none;
  }
}
</style>

<style>
/* The page behind must not leave a dead scrollbar beside the full-screen page. */
html:has(.share-page[open]) {
  overflow: hidden;
}
</style>
