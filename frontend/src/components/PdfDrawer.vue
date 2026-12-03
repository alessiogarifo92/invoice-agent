<script setup lang="ts">
// The PDF beside the case (DESIGN.md, "Thesis"; #38). On a wide viewport it is a resizable,
// non-modal panel docked on the right: the case stays readable and scrollable next to it, so
// the reviewer can compare evidence with the document. The handle drags, or works by keyboard
// (a vertical separator), and the width is remembered per browser. Below DOCKED_MIN_VIEWPORT
// (a phone, a small window, a high browser zoom) it is a full-screen modal <dialog> instead:
// focus is trapped, Escape closes it. Either way focus moves in on open and back to the
// trigger on close. Browsers without an inline PDF viewer get the link instead of a frame.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import {
  PANEL_DEFAULT_RATIO,
  PANEL_MAX_RATIO,
  PANEL_MIN_PX,
  PRESETS,
  isDocked,
  loadRatio,
  percentOf,
  ratioForKey,
  ratioFromPointer,
  saveRatio,
  widthFor,
} from "../lib/panelWidth";

const props = defineProps<{
  open: boolean;
  src: string;
  filename: string;
  markers: Array<{ number: number; title: string }>;
}>();
const emit = defineEmits<{
  close: [];
  // The docked panel's width in px while it is open beside the case, else null.
  dock: [width: number | null];
}>();

const dialog = ref<HTMLDialogElement | null>(null);
const inlineViewer = typeof navigator !== "undefined" && navigator.pdfViewerEnabled === true;
const viewport = ref(typeof window !== "undefined" ? window.innerWidth : 1280);
const ratio = ref(loadRatio() ?? PANEL_DEFAULT_RATIO);
const dragging = ref(false);
const docked = computed(() => isDocked(viewport.value));
const width = computed(() => widthFor(ratio.value, viewport.value));
const percent = computed(() => percentOf(ratio.value, viewport.value));
const minPercent = computed(() => percentOf(PANEL_MIN_PX / viewport.value, viewport.value));
const maxPercent = Math.round(PANEL_MAX_RATIO * 100);
let opener: HTMLElement | null = null;
let reopening = false;

function show(): void {
  const el = dialog.value;
  if (!el) return;
  if (docked.value) {
    if (typeof el.show === "function") el.show();
    else el.setAttribute("open", "");
  } else if (typeof el.showModal === "function") {
    el.showModal();
  } else {
    el.setAttribute("open", "");
  }
}

watch(
  () => props.open,
  async (open) => {
    const el = dialog.value;
    if (!el) return;
    if (open && !el.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      show();
      await nextTick();
      el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  },
);

// Crossing the breakpoint while open (resize, zoom) reopens the panel in the other mode.
watch(docked, async () => {
  const el = dialog.value;
  if (!el?.open) return;
  reopening = true;
  el.close();
  show();
  reopening = false;
  await nextTick();
  el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
});

watch(
  [() => props.open, docked, width],
  ([open, isDockedNow, px]) => emit("dock", open && isDockedNow ? px : null),
  { immediate: true },
);

function onClose(): void {
  if (reopening) return;
  emit("close");
  opener?.focus();
  opener = null;
}

function onBackdrop(event: MouseEvent): void {
  if (!docked.value && event.target === dialog.value) dialog.value?.close();
}

// A non-modal dialog gets no Escape handling from the browser: the page does it.
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (docked.value && dialog.value?.open) {
    event.preventDefault();
    dialog.value.close();
  }
}

function onResize(): void {
  viewport.value = window.innerWidth;
}

function setRatio(next: number, remember = true): void {
  ratio.value = next;
  if (remember) saveRatio(next);
}

function onHandleKey(event: KeyboardEvent): void {
  const next = ratioForKey(event.key, ratio.value, viewport.value);
  if (next === null) return;
  event.preventDefault();
  setRatio(next);
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  event.preventDefault();
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  dragging.value = true;
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value) return;
  setRatio(ratioFromPointer(event.clientX, viewport.value), false);
}

function onPointerUp(event: PointerEvent): void {
  if (!dragging.value) return;
  dragging.value = false;
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  saveRatio(ratio.value);
}

function isPreset(presetRatio: number): boolean {
  return Math.abs(width.value - widthFor(presetRatio, viewport.value)) <= 2;
}

onMounted(() => {
  window.addEventListener("resize", onResize);
  document.addEventListener("keydown", onKeydown);
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", onResize);
  document.removeEventListener("keydown", onKeydown);
  emit("dock", null);
});

</script>

<template>
  <dialog
    ref="dialog"
    class="drawer"
    :class="{ docked, dragging }"
    :style="docked ? { '--panel-width': `${width}px` } : undefined"
    aria-labelledby="pdf-drawer-title"
    data-testid="pdf-drawer"
    :data-mode="docked ? 'docked' : 'fullscreen'"
    @close="onClose"
    @click="onBackdrop"
  >
    <div
      v-if="docked"
      class="drawer-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the PDF panel"
      aria-controls="pdf-drawer-panel"
      :aria-valuenow="percent"
      :aria-valuemin="minPercent"
      :aria-valuemax="maxPercent"
      :aria-valuetext="`${percent}% of the window`"
      tabindex="0"
      data-testid="pdf-resize"
      @keydown="onHandleKey"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    ></div>
    <div id="pdf-drawer-panel" class="drawer-panel">
      <header class="drawer-head">
        <div class="drawer-title">
          <h2 id="pdf-drawer-title">The invoice PDF</h2>
          <p class="mono muted drawer-file">{{ filename }}</p>
        </div>
        <div class="drawer-actions">
          <div v-if="docked" class="drawer-sizes" role="group" aria-label="Panel width">
            <button
              v-for="preset in PRESETS"
              :key="preset.label"
              type="button"
              class="btn"
              :aria-pressed="isPreset(preset.ratio)"
              @click="setRatio(widthFor(preset.ratio, viewport) / viewport)"
            >
              {{ preset.label }}
            </button>
          </div>
          <button type="button" class="btn" data-autofocus @click="dialog?.close()">Close</button>
        </div>
      </header>
      <ol v-if="markers.length" class="drawer-key" aria-label="Evidence in this case">
        <li v-for="m in markers" :key="m.number">
          <span class="key-number mono" aria-hidden="true">{{ m.number }}</span>
          <span>{{ m.title }}</span>
        </li>
      </ol>
      <iframe v-if="open && inlineViewer" class="drawer-frame" :src="src" :title="`PDF of ${filename}`"></iframe>
      <p v-else-if="!inlineViewer" class="drawer-fallback">
        This browser does not show PDFs inside the page. Open it in its own tab instead.
      </p>
      <p class="drawer-open">
        <a class="btn" :href="src" target="_blank" rel="noopener noreferrer">Open the PDF in a new tab</a>
      </p>
    </div>
  </dialog>
</template>

<style scoped>
.drawer {
  position: fixed;
  inset: 0 0 0 auto;
  z-index: 40;
  width: 100vw;
  max-width: 100vw;
  height: 100dvh;
  max-height: 100dvh;
  margin: 0 0 0 auto;
  padding: 0;
  border: 0;
  border-left: 1px solid var(--rule);
  background: var(--ground);
  color: var(--ink);
  transform: translateX(0);
  transition: transform var(--dur-move) var(--ease-in-out);
}
@starting-style {
  .drawer[open] {
    transform: translateX(100%);
  }
}
.drawer.docked {
  width: var(--panel-width, 50vw);
  box-shadow: -8px 0 24px rgba(20, 22, 31, 0.08);
}
.drawer.dragging {
  transition: none;
  user-select: none;
}
/* The iframe would swallow the pointer while dragging over it. */
.drawer.dragging .drawer-frame {
  pointer-events: none;
}
.drawer-handle {
  position: absolute;
  inset: 0 auto 0 -6px;
  width: 12px;
  cursor: col-resize;
  touch-action: none;
  z-index: 1;
}
.drawer-handle::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 4px;
  width: 4px;
  height: 48px;
  margin-top: -24px;
  border-radius: 2px;
  background: var(--rule);
  transition: background var(--dur-fast) var(--ease-out);
}
.drawer-handle:hover::after,
.drawer.dragging .drawer-handle::after {
  background: var(--muted);
}
.drawer-handle:focus-visible {
  outline: none;
}
.drawer-handle:focus-visible::after {
  background: var(--accent);
  box-shadow: 0 0 0 3px var(--ground), 0 0 0 5px var(--accent);
}
.drawer-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-8);
}
.drawer-sizes {
  display: inline-flex;
  gap: var(--space-4);
}
.drawer-sizes .btn[aria-pressed="true"] {
  background: var(--ink);
  color: var(--ground);
  border-color: var(--ink);
}
.drawer::backdrop {
  background: rgba(20, 22, 31, 0.32);
}
.drawer-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-16);
  height: 100%;
  padding: calc(var(--space-16) + env(safe-area-inset-top)) var(--space-24)
    calc(var(--space-16) + env(safe-area-inset-bottom));
}
.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-16);
}
.drawer-title {
  min-width: 0;
}
.drawer-file {
  overflow-wrap: anywhere;
}
.drawer-key {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-8) var(--space-16);
  font-size: 14px;
}
.drawer-key li {
  display: inline-flex;
  align-items: center;
  gap: var(--space-8);
}
.key-number {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--ink);
  color: var(--ground);
  font-size: 12px;
}
.drawer-frame {
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  border: 1px solid var(--rule);
  border-radius: var(--radius);
  background: var(--tint);
}
.drawer-fallback {
  padding: var(--space-16);
  border-radius: var(--radius);
  background: var(--tint);
}
@media (max-width: 560px) {
  .drawer {
    border-left: 0;
  }
  .drawer-panel {
    padding-left: var(--space-16);
    padding-right: var(--space-16);
  }
  .drawer-open .btn {
    width: 100%;
  }
}
</style>
