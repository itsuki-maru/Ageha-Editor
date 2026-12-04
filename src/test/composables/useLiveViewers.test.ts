import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, effectScope, nextTick, ref } from "vue";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useLiveViewers } from "@/composables/useLiveViewers";
import type { DocumentMode } from "@/interface";
import { VIEWER_READY, VIEWER_UPDATE, type ViewerUpdate } from "@/utils/viewerEvents";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(),
  emitTo: vi.fn<(label: string, event: string, update: ViewerUpdate) => Promise<void>>(),
  renderMermaid: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen, emitTo: mocks.emitTo }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: vi.fn().mockImplementation(function () {
    return { once: vi.fn().mockResolvedValue(() => {}) };
  }),
}));
vi.mock("@/utils/documentRenderer", () => ({ renderMermaidToSvg: mocks.renderMermaid }));
vi.mock("@/i18n", () => ({ getLocale: () => "ja", translate: (key: string) => key }));

let activeScope: ReturnType<typeof effectScope>;

function subject() {
  const active = ref(false);
  const content = ref("initial");
  const css = ref("body { color: navy; }");
  const source = ref<{ html: string; mode: DocumentMode; documentKey: string } | null>(null);
  const show = vi.fn();
  const { openViewer } = activeScope.run(() =>
    useLiveViewers(
      content,
      active,
      computed(() => (active.value ? source.value : null)),
      () => css.value,
      show,
    ),
  )!;
  async function open() {
    await openViewer();
    const calls = vi.mocked(WebviewWindow).mock.calls;
    return calls[calls.length - 1][0];
  }
  function update(html: string, mode: DocumentMode = "markdown") {
    source.value = { mode, html, documentKey: "example.md" };
  }
  return { open, openViewer, content, update, css, active, show };
}

function fire(event: string, target: string, payload?: unknown) {
  const call = mocks.listen.mock.calls.find(([name, , options]) => {
    if (name !== event) return false;
    if (event === "tauri://destroyed") {
      return options.target.kind === "WebviewWindow" && options.target.label === target;
    }
    return options.target === target;
  });
  if (!call) throw new Error(`Missing listener for ${event} on ${target}`);
  call[1]({ event, payload });
}

function lastUpdate(label: string): ViewerUpdate {
  const calls = mocks.emitTo.mock.calls.filter(
    ([to, event]) => to === label && event === VIEWER_UPDATE,
  );
  return calls[calls.length - 1][2];
}

describe("useLiveViewers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listen.mockResolvedValue(() => {});
    mocks.emitTo.mockResolvedValue(undefined);
    activeScope = effectScope();
  });
  afterEach(() => {
    activeScope.stop();
    vi.restoreAllMocks();
  });

  it("空のエディタでは新しい窓を作らず入力を促す", async () => {
    const { openViewer, content, show } = subject();
    content.value = "";
    await openViewer();
    expect(show).toHaveBeenCalledWith("editor.emptyInput");
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("受信準備ができた窓だけに初回を配信し、閉じた窓を外す", async () => {
    const { open, active, update } = subject();
    const first = await open();
    update("<p>Current</p>");
    fire(VIEWER_READY, "main", { label: "unrelated" });
    expect(active.value).toBe(false);
    expect(mocks.emitTo).not.toHaveBeenCalled();

    fire(VIEWER_READY, "main", { label: first });
    expect(active.value).toBe(true);
    const initial = lastUpdate(first);
    expect(initial.documentKey).toBe("example.md");
    expect(initial.html).toContain("<p>Current</p>");
    const second = await open();
    expect(mocks.emitTo).toHaveBeenCalledTimes(1);
    fire(VIEWER_READY, "main", { label: second });
    expect(lastUpdate(second)).toEqual(initial);

    update("<section>Slide</section>", "slides");
    expect(lastUpdate(first).html).toBe("<section>Slide</section>");
    expect(lastUpdate(second)).toEqual(lastUpdate(first));
    expect(lastUpdate(second).revision).toBeGreaterThan(initial.revision);

    fire("tauri://destroyed", first);
    expect(active.value).toBe(true);
    mocks.emitTo.mockClear();
    update("<p>Remaining</p>");
    expect(mocks.emitTo).toHaveBeenCalledOnce();
    expect(lastUpdate(second).html).toContain("<p>Remaining</p>");
    fire("tauri://destroyed", second);
    expect(active.value).toBe(false);
    update("<p>Closed</p>");
    expect(mocks.emitTo).toHaveBeenCalledTimes(1);
  });

  it("一つの窓で通知が失敗しても他の窓へ送り、CSS 変更や全削除も続けて配信する", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { open, update, css, content } = subject();
    const first = await open();
    const second = await open();
    fire(VIEWER_READY, "main", { label: first });
    fire(VIEWER_READY, "main", { label: second });
    mocks.emitTo.mockRejectedValueOnce(new Error("window busy"));
    update("<p>Hello</p>");
    await nextTick();
    expect(lastUpdate(second).html).toContain("<p>Hello</p>");

    css.value = "body { color: lime; }";
    expect(lastUpdate(first).html).toContain(css.value);
    expect(lastUpdate(second)).toEqual(lastUpdate(first));
    content.value = "";
    update("");
    const doc = new DOMParser().parseFromString(lastUpdate(first).html, "text/html");
    expect(doc.querySelector("main")?.textContent).toBe("");
    expect(lastUpdate(second)).toEqual(lastUpdate(first));
  });

  it("古い図の描画完了を破棄し、入力途中の図でも最新の本文を届ける", async () => {
    const { open, update } = subject();
    const label = await open();
    fire(VIEWER_READY, "main", { label });
    let resolveDiagram!: (html: string) => void;
    mocks.renderMermaid.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveDiagram = resolve;
      }),
    );
    update('<pre class="mermaid">old</pre>');
    const second = await open();
    fire(VIEWER_READY, "main", { label: second });
    expect(mocks.emitTo).not.toHaveBeenCalled();
    mocks.renderMermaid.mockRejectedValueOnce(new Error("incomplete"));
    update('<p>New</p><pre class="mermaid">graph</pre>');
    await nextTick();
    const latest = lastUpdate(second);
    expect(latest.html).toContain('<p>New</p><pre class="mermaid">graph</pre>');
    resolveDiagram("<svg>old</svg>");
    await nextTick();
    expect(mocks.emitTo).toHaveBeenCalledTimes(2);
    expect(lastUpdate(label)).toEqual(latest);
    mocks.renderMermaid.mockResolvedValueOnce("<svg>fixed</svg>");
    update('<pre class="mermaid">graph TD; A--&gt;B;</pre>');
    await nextTick();
    expect(lastUpdate(label).html).toContain("<svg>fixed</svg>");
  });

  it("受信準備の購読に失敗しても次回開き直せる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { open, openViewer, active, show } = subject();
    mocks.listen.mockRejectedValueOnce(new Error("listener unavailable"));
    await openViewer();
    expect(WebviewWindow).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith("export.viewerOpenError");
    const label = await open();
    // 失敗した最初の購読は通知を受け取れない。
    const readyCalls = mocks.listen.mock.calls.filter(([event]) => event === VIEWER_READY);
    expect(readyCalls).toHaveLength(2);
    readyCalls[1][1]({ payload: { label } });
    expect(active.value).toBe(true);
  });
});
