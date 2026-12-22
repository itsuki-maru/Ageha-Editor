import { onScopeDispose, watch, type Ref } from "vue";
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { TEXT_FILE_EXTENSIONS } from "@/constants";
import { getLocale, translate } from "@/i18n";
import { DIFF_READY, DIFF_UPDATE, type DiffMode, type DiffUpdate } from "@/utils/diffEvents";

interface DiffOptions {
  editorContent: Readonly<Ref<string>>;
  activeFilePath: Readonly<Ref<string>>;
  savedContent: Readonly<Ref<string | null>>;
  documentVersion: Readonly<Ref<number>>;
  selectFile: (name: string, extensions: string[]) => Promise<string | undefined>;
  readFile: (path: string) => Promise<string | undefined>;
  showMessage: (message: string) => void;
}

interface DiffWindow {
  source?: { mode: "file" | "text"; path: string; text: string };
  ready: boolean;
  created: Promise<WebviewWindow>;
  stop: UnlistenFn;
}

// 作成中に文書を切り替えた場合も、ネイティブの窓ができてから破棄する。
function createWindow(label: string): Promise<WebviewWindow> {
  return new Promise((resolve, reject) => {
    const win = new WebviewWindow(label, {
      url: "diff.html",
      title: translate("diff.title"),
      width: 1100,
      height: 720,
      minWidth: 620,
      minHeight: 320,
    });
    Promise.all([
      win.once("tauri://created", () => resolve(win)),
      win.once("tauri://error", ({ payload }) => reject(payload)),
    ]).catch(reject);
  });
}

export function useDiffWindows(options: DiffOptions) {
  const { editorContent, activeFilePath, savedContent, documentVersion, showMessage } = options;
  const windows = new Map<string, DiffWindow>();
  let readyListener: Promise<UnlistenFn> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let generation = 0;

  function send(label: string, { source }: DiffWindow) {
    const original = source?.text ?? savedContent.value;
    if (original === null) return;
    const currentPath = activeFilePath.value.replace(/^\*/, "");
    const update: DiffUpdate = {
      revision: ++revision,
      mode: source?.mode ?? "saved",
      original,
      current: editorContent.value,
      originalPath: source?.path ?? currentPath,
      currentPath,
      locale: getLocale(),
    };
    emitTo(label, DIFF_UPDATE, update).catch((error) => {
      if (windows.has(label)) console.error("Failed to update diff window:", error);
    });
  }

  watch([editorContent, savedContent, activeFilePath, getLocale], () => {
    // 連続入力中も定期的に最新の本文を送り、入力が止まるまで待たせない。
    if (!windows.size || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      for (const [label, entry] of windows) {
        if (entry.ready) send(label, entry);
      }
    }, 120);
  });

  function forget(label: string) {
    windows.get(label)?.stop();
    windows.delete(label);
  }

  async function closeDiffWindows() {
    generation++;
    clearTimeout(timer);
    timer = undefined;
    await Promise.all(
      Array.from(windows, async ([label, entry]) => {
        forget(label);
        const win = await entry.created.catch(() => undefined);
        await win?.destroy().catch((error) => console.error("Failed to close diff window:", error));
      }),
    );
  }

  watch(documentVersion, closeDiffWindows, { flush: "sync" });

  async function openDiff(mode: DiffMode, input = "") {
    const start = generation;
    let source: DiffWindow["source"];
    if (mode === "file") {
      const path = await options.selectFile(translate("file.markdownFilter"), [
        ...TEXT_FILE_EXTENSIONS,
      ]);
      if (!path || start !== generation) return;
      const text = await options.readFile(path);
      if (start !== generation) return;
      if (text === undefined) {
        showMessage(translate("diff.readError"));
        return;
      }
      source = { mode, path, text };
    } else if (mode === "text") {
      source = { mode, path: "", text: input };
    } else if (savedContent.value === null) {
      return;
    }

    const label = `diff-${crypto.randomUUID()}`;
    try {
      readyListener ??= listen<{ label: string }>(
        DIFF_READY,
        ({ payload }) => {
          const entry = windows.get(payload.label);
          if (!entry) return;
          entry.ready = true;
          send(payload.label, entry);
        },
        { target: "main" },
      ).catch((error) => {
        readyListener = undefined;
        throw error;
      });
      await readyListener;
      if (start !== generation) return;
      const stop = await listen("tauri://destroyed", () => forget(label), {
        target: { kind: "WebviewWindow", label },
      });
      if (start !== generation) {
        stop();
        return;
      }
      const created = createWindow(label);
      windows.set(label, { source, ready: false, created, stop });
      await created;
    } catch (error) {
      forget(label);
      if (start !== generation) return;
      console.error("Failed to open diff window:", error);
      showMessage(translate("export.viewerOpenError"));
    }
  }

  onScopeDispose(() => {
    void closeDiffWindows();
    void readyListener?.then(
      (stop) => stop(),
      () => {},
    );
  });

  return { openDiff, closeDiffWindows };
}
