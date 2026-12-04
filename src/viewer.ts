import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { openUrl } from "@tauri-apps/plugin-opener";
import { VIEWER_READY, VIEWER_UPDATE, type ViewerUpdate } from "./utils/viewerEvents";
import installViewerInteractions from "./utils/viewerInteractions.js";

let frame = document.querySelector<HTMLIFrameElement>("#viewer-frame")!;
let documentKey: string | undefined;
let latestRevision = -1;

const youtubeEmbedUrl = /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}$/;

// Markdown の専用記法で生成された動画だけを別オリジンのプレイヤーで再生する。
function hasMarkdownPlayer(mode: ViewerUpdate["mode"], doc: Document) {
  if (mode !== "markdown") return false;
  let hasPlayer = false;
  for (const player of doc.querySelectorAll("iframe")) {
    if (youtubeEmbedUrl.test(player.getAttribute("src") ?? "") && !player.hasAttribute("srcdoc")) {
      hasPlayer = true;
    } else {
      player.remove();
    }
  }
  return hasPlayer;
}

function display({ revision, html, mode, documentKey: nextKey }: ViewerUpdate) {
  if (revision <= latestRevision) return;
  latestRevision = revision;

  const position = documentKey === nextKey ? frame.contentDocument?.defaultView?.scrollY ?? 0 : 0;
  documentKey = nextKey;
  // 新しいフレームに切り替えると、古い文書の目次タイマーや監視もまとめて破棄される。
  const rendered = new DOMParser().parseFromString(html, "text/html");
  for (const element of rendered.querySelectorAll("script, base, meta[http-equiv]")) {
    element.remove();
  }
  const hasPlayer = hasMarkdownPlayer(mode, rendered);
  const nextFrame = frame.cloneNode(false) as HTMLIFrameElement;
  if (hasPlayer) nextFrame.removeAttribute("sandbox");
  else nextFrame.setAttribute("sandbox", "allow-same-origin");
  frame.replaceWith(nextFrame);
  frame = nextFrame;
  const view = frame.contentWindow!;
  const doc = frame.contentDocument!;

  // 本文を追加する前に、その文書を通じて実行されるスクリプトや読み込める子フレームを制限する。
  const policy = hasPlayer
    ? `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src https://www.youtube-nocookie.com/embed/">`
    : "";
  doc.open();
  doc.write(`<!doctype html><html><head>${policy}</head><body></body></html>`);
  doc.close();
  doc.head.append(...rendered.head.children);
  doc.body.replaceWith(rendered.body);
  if (doc.body.dataset.copiedLabel !== undefined) {
    installViewerInteractions(view, doc, doc.body.dataset.copiedLabel);
  }
  doc.addEventListener("click", (event) => {
    const anchor = (event.target as Element | null)?.closest?.("a[href]");
    const href = anchor?.getAttribute("href");
    if (!href || href.startsWith("#")) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(href)) void openUrl(href).catch(console.error);
  });
  if (position > 0) restoreScroll(view, doc, position);
}

function restoreScroll(view: Window, doc: Document, top: number) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const restore = () => {
    if (controller.signal.aborted || doc !== frame.contentDocument) return;
    view.scrollTo({ top, behavior: "instant" });
    if (view.scrollY >= top - 1) stop();
  };
  restore();
  if (controller.signal.aborted) return;
  // 画像の読み込みで文書の高さが確定するまで補正する。操作を始めたら読者を優先する。
  const options = { capture: true, signal: controller.signal };
  doc.addEventListener("load", restore, options);
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    doc.addEventListener(event, stop, options);
  }
  void doc.fonts?.ready.then(restore);
}

async function startViewer() {
  const viewer = getCurrentWebviewWindow();
  await viewer.listen<ViewerUpdate>(VIEWER_UPDATE, ({ payload }) => display(payload));
  await emitTo("main", VIEWER_READY, { label: viewer.label });
}

void startViewer().catch(console.error);
