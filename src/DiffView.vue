<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef } from "vue";
import { emitTo, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import * as ace from "ace-builds";
import "ace-builds/src-noconflict/mode-markdown";
import "ace-builds/src-noconflict/ext-searchbox";
import "ace-builds/src-noconflict/ext-diff";
import { EDITOR_FONT_SIZE } from "@/constants";
import { setLocale, useI18n } from "@/i18n";
import { DIFF_READY, DIFF_UPDATE, type DiffUpdate } from "@/utils/diffEvents";

const { createDiffView }: typeof import("ace-builds/src-noconflict/ext-diff") =
  ace.require("ace/ext/diff");
const { t } = useI18n();
const left = ref<HTMLElement>();
const right = ref<HTMLElement>();
const data = shallowRef<DiffUpdate>();
const count = ref(0);
const failed = ref(false);
const selected = ref(-1);
let originalEditor: ace.Ace.Editor;
let currentEditor: ace.Ace.Editor;
let view: ReturnType<typeof createDiffView>;
let stop: UnlistenFn | undefined;

function fileName(path?: string) {
  return path?.split(/[/\\]/).pop() || t("diff.untitled");
}

function createPane(element: HTMLElement) {
  const editor = ace.edit(element);
  editor.setOptions({
    mode: "ace/mode/markdown",
    readOnly: true,
    showPrintMargin: false,
    fontSize: EDITOR_FONT_SIZE,
    useWorker: false,
  });
  return editor;
}

function navigate(direction: -1 | 1) {
  const size = view.chunks.length;
  if (!size) return;
  const index = selected.value < 0 && direction < 0 ? 0 : selected.value;
  selected.value = (index + direction + size) % size;
  const change = view.chunks[selected.value];
  // 追加だけの箇所は右側の実在する行を基準にする。
  const added = change.old.isEmpty();
  const editor = added ? currentEditor : originalEditor;
  const other = added ? originalEditor : currentEditor;
  const row = added ? change.new.start.row : change.old.start.row;
  editor.selection.moveTo(row, 0);
  editor.scrollToLine(row, true, false);
  other.session.setScrollTop(editor.session.getScrollTop());
}

function display(update: DiffUpdate) {
  const previous = data.value;
  if (previous && update.revision <= previous.revision) return;
  data.value = update;
  setLocale(update.locale);
  document.documentElement.lang = update.locale;
  if (previous?.locale !== update.locale) {
    originalEditor.setOption("textInputAriaLabel", t("diff." + update.mode));
    currentEditor.setOption("textInputAriaLabel", t("diff.current"));
  }
  if (previous?.original === update.original && previous.current === update.current) return;

  // 本文の再設定で先頭へ戻らないよう、比較中の位置を維持する。
  const top = originalEditor.session.getScrollTop();
  if (previous?.original !== update.original) originalEditor.session.setValue(update.original);
  if (previous?.current !== update.current) currentEditor.session.setValue(update.current);
  originalEditor.session.setScrollTop(top);
  currentEditor.session.setScrollTop(top);
  selected.value = -1;
}

onMounted(async () => {
  originalEditor = createPane(left.value!);
  currentEditor = createPane(right.value!);
  view = createDiffView(
    { editorA: originalEditor, editorB: currentEditor },
    { wrap: true, folding: false },
  );
  view.onInput();
  // Ace が入力イベントで行内差分と行位置を計算した後、同じ結果を件数表示に使う。
  const updateCount = () => (count.value = view.chunks.length);
  originalEditor.on("input", updateCount);
  currentEditor.on("input", updateCount);
  try {
    const win = getCurrentWebviewWindow();
    stop = await win.listen<DiffUpdate>(DIFF_UPDATE, ({ payload }) => display(payload));
    await emitTo("main", DIFF_READY, { label: win.label });
  } catch (error) {
    console.error("Failed to start comparison:", error);
    failed.value = true;
  }
});

onUnmounted(() => {
  stop?.();
  view.destroy();
});
</script>

<template>
  <main>
    <header>
      <strong>{{ t("diff." + (data?.mode ?? "saved")) }}</strong>
      <span v-if="data?.originalPath" :title="data.originalPath">{{
        fileName(data.originalPath)
      }}</span>
    </header>
    <header>
      <strong>{{ t("diff.current") }}</strong>
      <span :title="data?.currentPath">{{ fileName(data?.currentPath) }}</span>
    </header>
    <div ref="left" class="pane"></div>
    <div ref="right" class="pane"></div>
    <footer>
      <span class="read-only">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <rect x="5" y="10" width="14" height="11" rx="2" />
          <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
        </svg>
        {{ t("diff.readOnly") }}
      </span>
      <span v-if="failed" role="alert">{{ t("export.viewerOpenError") }}</span>
      <span v-else-if="data" role="status">
        <template v-if="selected >= 0">{{ selected + 1 }} / {{ count }}</template>
        <template v-else>{{ count ? t("diff.changes", { count }) : t("diff.noChanges") }}</template>
      </span>
      <button :disabled="!count" @click="navigate(-1)">↑ {{ t("diff.previous") }}</button>
      <button :disabled="!count" @click="navigate(1)">↓ {{ t("diff.next") }}</button>
    </footer>
  </main>
</template>

<style scoped>
main {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: 46px minmax(0, 1fr) 42px;
  height: 100vh;
  background: #f5f7f8;
  color: #24333f;
  font:
    13px system-ui,
    sans-serif;
}

header,
footer,
.read-only {
  display: flex;
  align-items: center;
  gap: 8px;
}

header {
  min-width: 0;
  padding: 0 14px;
  border-bottom: 1px solid #d4dce0;
}

header + header,
.pane + .pane {
  border-left: 1px solid #d4dce0;
}

header strong {
  flex: none;
  color: #526270;
}

header + header strong {
  color: #116956;
}

header span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pane :deep(.ace_list) {
  color: #304155;
}

.pane :deep(.ace_heading) {
  color: #165b7c;
}

.pane :deep(.ace_diff.delete.inline:not(.empty)) {
  background-color: #ffb9b6;
}

.pane :deep(.ace_diff.insert.inline:not(.empty)) {
  background-color: #a7edc6;
}

footer {
  grid-column: span 2;
  padding: 0 12px;
  border-top: 1px solid #d4dce0;
}

.read-only {
  color: #526270;
  margin-right: auto;
}

button {
  padding: 4px 10px;
  background: white;
  border: 1px solid #c5cfd3;
  border-radius: 5px;
  font: inherit;
  color: inherit;
  cursor: pointer;
}

button:hover:enabled {
  color: #116956;
  border-color: #116956;
}

button:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
