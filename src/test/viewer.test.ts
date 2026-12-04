import { beforeEach, describe, expect, it, vi } from "vitest";
import { VIEWER_READY, VIEWER_UPDATE, type ViewerUpdate } from "@/utils/viewerEvents";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(),
  emitTo: vi.fn(),
  openUrl: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@tauri-apps/api/event", () => ({ emitTo: mocks.emitTo }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "viewer-test", listen: mocks.listen }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mocks.openUrl }));

const frame = () => document.querySelector<HTMLIFrameElement>("#viewer-frame")!;
const videoUrl = "https://www.youtube-nocookie.com/embed/AbCdEf123_-";
let receive: (event: { payload: ViewerUpdate }) => void;

function send(revision: number, html: string, mode: ViewerUpdate["mode"] = "markdown") {
  receive({ payload: { revision, mode, html, documentKey: "document.md" } });
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  document.body.innerHTML = '<iframe id="viewer-frame" sandbox="allow-same-origin"></iframe>';
  mocks.listen.mockImplementation(async (_name, callback) => {
    receive = callback;
  });
  await import("@/viewer");
});

describe("閲覧ウィンドウ", () => {
  it("受信準備を通知し、最新の版を表示する", () => {
    expect(mocks.listen).toHaveBeenCalledWith(VIEWER_UPDATE, expect.any(Function));
    expect(mocks.emitTo).toHaveBeenCalledWith("main", VIEWER_READY, { label: "viewer-test" });
    send(2, '<h1>new</h1><a href="https://example.com/">公式サイト</a>');
    send(1, "<h1>old</h1>");
    const doc = frame().contentDocument!;
    expect(doc.querySelector("h1")?.textContent).toBe("new");
    doc.querySelector("a")!.click();
    expect(mocks.openUrl).toHaveBeenCalledWith("https://example.com/");
    send(3, "");
    expect(frame().contentDocument!.body.textContent).toBe("");
  });

  it("公式の埋め込みだけを許可し、Markdown側のスクリプトは無効にする", () => {
    send(1, `<iframe src="${videoUrl}"></iframe><iframe src="https://example.com/"></iframe>
      <iframe src="${videoUrl}" srcdoc="other"></iframe><script>void 0</script>`);
    const doc = frame().contentDocument!;
    expect(frame().hasAttribute("sandbox")).toBe(false);
    expect(doc.head.firstElementChild?.getAttribute("content")).toContain("script-src 'none'");
    expect([...doc.querySelectorAll("iframe")].map((el) => el.src)).toEqual([videoUrl]);
    expect(doc.querySelector("script")).toBeNull();
    send(2, `<iframe src="${videoUrl}"></iframe>`, "slides");
    expect(frame().getAttribute("sandbox")).toBe("allow-same-origin");
  });

  it("通常のMarkdownはスクリプト無効のフレームで表示し、遷移済みの窓でも更新できる", () => {
    send(1, "<p>one</p>");
    expect(frame().getAttribute("sandbox")).toBe("allow-same-origin");
    Object.defineProperty(frame(), "contentDocument", { value: null });
    send(2, "<p>two</p>");
    expect(frame().contentDocument!.body.textContent).toBe("two");
  });
});
