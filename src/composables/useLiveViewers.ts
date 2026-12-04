import { onScopeDispose, watch, type Ref } from "vue";
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getLocale, translate } from "@/i18n";
import { renderMermaidToSvg } from "@/utils/documentRenderer";
import { createHtml } from "@/utils/htmlTemplate";
import {
  VIEWER_READY,
  VIEWER_UPDATE,
  type ViewerRender,
  type ViewerUpdate,
} from "@/utils/viewerEvents";

export function useLiveViewers(
  editorContent: Ref<string>,
  viewerActive: Ref<boolean>,
  viewerRender: Readonly<Ref<ViewerRender | null>>,
  markdownCss: () => string,
  showMessage: (message: string) => void,
) {
  const viewers = new Map<string, { ready: boolean; stop: UnlistenFn }>();
  let readyListener: Promise<UnlistenFn> | undefined;
  let latest: ViewerUpdate | null = null;
  let revision = 0;
  let disposed = false;

  function send(label: string, update: ViewerUpdate) {
    emitTo(label, VIEWER_UPDATE, update).catch((error) => {
      if (viewers.has(label)) console.error("Failed to update viewer:", error);
    });
  }

  watch(
    [viewerRender, markdownCss, getLocale],
    async ([rendered, css]) => {
      const currentRevision = ++revision;
      latest = null;
      if (!rendered || !viewerActive.value) return;

      let html = rendered.html;
      if (rendered.mode === "markdown") {
        if (html.includes('class="mermaid"')) {
          try {
            html = await renderMermaidToSvg(html);
          } catch {
            // 入力途中の図はソースのまま表示し、本文と次回の更新を止めない。
          }
        }
        if (currentRevision !== revision || disposed) return;
        html = createHtml(html, css, {
          title: translate("export.viewerTitle"),
          copiedLabel: translate("common.copied"),
          liveViewer: true,
        });
      }

      latest = { ...rendered, html, revision: currentRevision };
      for (const [label, viewer] of viewers) {
        if (viewer.ready) send(label, latest);
      }
    },
    { flush: "sync" },
  );

  function forgetViewer(label: string) {
    viewers.get(label)?.stop();
    viewers.delete(label);
    viewerActive.value = Array.from(viewers.values()).some((viewer) => viewer.ready);
  }

  async function openViewer() {
    if (!editorContent.value) {
      showMessage(translate("editor.emptyInput"));
      return;
    }

    const label = `viewer-live-${crypto.randomUUID()}`;
    try {
      // 受信準備の通知は最初のウィンドウを作る前から待ち受ける。
      readyListener ??= listen<{ label: string }>(
        VIEWER_READY,
        ({ payload }) => {
          const viewer = viewers.get(payload.label);
          if (!viewer) return;
          viewer.ready = true;
          if (latest) send(payload.label, latest);
          viewerActive.value = true;
        },
        { target: "main" },
      ).catch((error) => {
        readyListener = undefined;
        throw error;
      });
      await readyListener;
      if (disposed) return;

      const stop = await listen("tauri://destroyed", () => forgetViewer(label), {
        target: { kind: "WebviewWindow", label },
      });
      if (disposed) {
        stop();
        return;
      }
      viewers.set(label, { ready: false, stop });
      const win = new WebviewWindow(label, {
        url: "viewer.html",
        title: translate("export.viewerTitle"),
        width: 1000,
        height: 700,
      });
      await win.once("tauri://error", ({ payload }) => {
        forgetViewer(label);
        console.error("Failed to open viewer:", payload);
        showMessage(translate("export.viewerOpenError"));
      });
    } catch (error) {
      forgetViewer(label);
      console.error("Failed to open viewer:", error);
      showMessage(translate("export.viewerOpenError"));
    }
  }

  onScopeDispose(() => {
    disposed = true;
    void readyListener?.then(
      (stop) => stop(),
      () => {},
    );
    for (const label of viewers.keys()) forgetViewer(label);
  });

  return { openViewer };
}
