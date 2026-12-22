import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick } from "vue";
import * as ace from "ace-builds";
import DiffView from "@/DiffView.vue";
import { DIFF_READY, DIFF_UPDATE, type DiffUpdate } from "@/utils/diffEvents";

const mocks = vi.hoisted(() => ({ listen: vi.fn(), emit: vi.fn(), stop: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emitTo: mocks.emit }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "diff-test", listen: mocks.listen }),
}));

let app: ReturnType<typeof createApp>;
let panes: ace.Ace.Editor[];
let receive: (event: { payload: DiffUpdate }) => void;

function update(
  revision: number,
  original: string,
  current: string,
  mode: DiffUpdate["mode"] = "saved",
) {
  receive({
    payload: {
      revision,
      original,
      current,
      mode,
      originalPath:
        mode === "text" ? "" : mode === "file" ? "C:\\files\\比較.txt" : "/files/test.md",
      currentPath: "/files/test.md",
      locale: "ja",
    },
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  // jsdom にないスクロールバー描画だけを代替し、比較は実際の Ace を使用する。
  const context: Partial<CanvasRenderingContext2D> = {
    clearRect() {},
    fillRect() {},
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as CanvasRenderingContext2D,
  );
  mocks.listen.mockImplementation(async (_, handler) => {
    receive = handler;
    return mocks.stop;
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp(DiffView);
  app.mount(host);
  await nextTick();
  panes = Array.from(host.querySelectorAll<HTMLElement>(".pane"), (el) => ace.edit(el));
});

afterEach(() => {
  app.unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("差分比較画面", () => {
  it("左右を読み取り専用にし、受信後に日本語の変更と保存による解消を反映する", async () => {
    expect(mocks.listen).toHaveBeenCalledWith(DIFF_UPDATE, expect.any(Function));
    expect(mocks.emit).toHaveBeenCalledWith("main", DIFF_READY, { label: "diff-test" });
    expect(panes.map((ed) => ed.getReadOnly())).toEqual([true, true]);
    update(2, "# 資料\n価格は100円", "# 資料\n価格は200円");
    update(1, "古い基準", "古い内容");
    await vi.waitFor(() => expect(document.body.textContent).toContain("変更 1 か所"));
    expect(panes.map((ed) => ed.getValue())).toEqual([
      "# 資料\n価格は100円",
      "# 資料\n価格は200円",
    ]);
    update(3, "# 資料\n価格は200円", "# 資料\n価格は200円");
    await vi.waitFor(() => expect(document.body.textContent).toContain("差分はありません"));
    expect(document.querySelector("button")?.disabled).toBe(true);
  });

  it("別ファイルの本文を文字列として表示し、全文削除を比較できる", async () => {
    const original = "<img src=x>\n本文";
    update(1, original, "", "file");
    await vi.waitFor(() => expect(document.body.textContent).toContain("変更 1 か所"));
    expect(document.querySelector("header")?.textContent).toContain("比較.txt");
    expect(document.querySelector("img")).toBeNull();
    expect(panes.map((ed) => ed.getValue())).toEqual([original, ""]);
  });

  it("入力テキストにファイル名を表示せず、改行や空白を保持して比較する", async () => {
    const input = "  先頭\n\n末尾  \n";
    update(1, input, "  先頭\n\n末尾\n", "text");
    await vi.waitFor(() => expect(document.body.textContent).toContain("変更 1 か所"));
    expect(document.querySelector("header")?.textContent).toBe("入力テキスト");
    expect(panes[0].getValue()).toBe(input);
  });

  it("行末の空白を含む差分を前後に移動し、改行コードだけの違いは無視する", async () => {
    const original = "本文\n\n## 見出し\n\n結論";
    update(1, original, "本文  \n\n## 見出し\n\nまとめ");
    const [previous, next] = document.querySelectorAll<HTMLButtonElement>("footer button");
    await vi.waitFor(() => expect(document.body.textContent).toContain("変更 2 か所"));
    previous.click();
    await nextTick();
    expect(document.querySelector("[role=status]")?.textContent).toContain("2 / 2");
    next.click();
    await nextTick();
    expect(document.querySelector("[role=status]")?.textContent).toContain("1 / 2");
    update(2, original, original.replace(/\n/g, "\r\n"));
    await vi.waitFor(() => expect(document.body.textContent).toContain("差分はありません"));
  });
});
