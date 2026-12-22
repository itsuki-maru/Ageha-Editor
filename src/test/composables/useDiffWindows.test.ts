import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useDiffWindows } from "@/composables/useDiffWindows";
import { setLocale, translate } from "@/i18n";
import { DIFF_READY, DIFF_UPDATE, type DiffUpdate } from "@/utils/diffEvents";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(),
  emitTo: vi.fn<(label: string, event: string, update: DiffUpdate) => Promise<void>>(),
  once: vi.fn(),
  destroy: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen, emitTo: mocks.emitTo }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: vi.fn().mockImplementation(function (label: string) {
    return { once: mocks.once, destroy: () => mocks.destroy(label) };
  }),
}));

let scope: ReturnType<typeof effectScope>;

function setup() {
  const options = {
    editorContent: ref("編集中"),
    activeFilePath: ref("*C:/work/current.md"),
    savedContent: ref<string | null>("保存済み"),
    documentVersion: ref(1),
    selectFile: vi.fn<() => Promise<string | undefined>>().mockResolvedValue("C:/other.txt"),
    readFile: vi.fn<() => Promise<string | undefined>>().mockResolvedValue("比較用"),
    showMessage: vi.fn(),
  };
  const api = scope.run(() => useDiffWindows(options))!;
  return { ...options, ...api };
}

function ready(label: string) {
  const listener = mocks.listen.mock.calls.find(
    ([name, , options]) => name === DIFF_READY && options.target === "main",
  );
  if (!listener) throw new Error("Missing ready listener");
  listener[1]({ payload: { label } });
}

function latest(label: string) {
  return mocks.emitTo.mock.calls
    .filter(([to, name]) => to === label && name === DIFF_UPDATE)
    .pop()?.[2];
}

describe("useDiffWindows", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.listen.mockResolvedValue(mocks.stop);
    mocks.emitTo.mockResolvedValue(undefined);
    mocks.destroy.mockResolvedValue(undefined);
    mocks.once.mockImplementation(async (event, handler) => {
      if (event === "tauri://created") handler({});
      return () => {};
    });
    scope = effectScope();
  });

  afterEach(() => {
    scope.stop();
    setLocale("ja");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("準備完了した窓だけに配信し、空の保存済み文書や全削除を区別する", async () => {
    const { savedContent, editorContent, openDiff, readFile } = setup();
    savedContent.value = "";
    await openDiff("saved");
    const [label, options] = vi.mocked(WebviewWindow).mock.calls[0];
    expect(label).toMatch(/^diff-/);
    expect(options).toMatchObject({ url: "diff.html", title: translate("diff.title") });
    expect(options).not.toHaveProperty("parent");
    ready("unrelated");
    expect(mocks.emitTo).not.toHaveBeenCalled();
    ready(label);
    const first = latest(label);
    expect(first).toMatchObject({
      mode: "saved",
      original: "",
      current: "編集中",
      originalPath: "C:/work/current.md",
      currentPath: "C:/work/current.md",
      locale: "ja",
    });
    savedContent.value = "編集中";
    editorContent.value = "途中";
    await nextTick();
    vi.advanceTimersByTime(80);
    editorContent.value = "";
    await nextTick();
    expect(mocks.emitTo).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(80);
    expect(mocks.emitTo).toHaveBeenCalledTimes(2);
    expect(latest(label)).toMatchObject({ original: "編集中", current: "" });
    expect(latest(label)!.revision).toBeGreaterThan(first!.revision);
    expect(readFile).not.toHaveBeenCalled();
  });

  it("新規文書でも別ファイルと比較でき、保存後も選択した内容は固定する", async () => {
    const { savedContent, activeFilePath, selectFile, readFile, openDiff, editorContent } = setup();
    savedContent.value = null;
    activeFilePath.value = "*";
    await openDiff("saved");
    expect(WebviewWindow).not.toHaveBeenCalled();
    readFile.mockResolvedValueOnce("");
    await openDiff("file");
    expect(selectFile).toHaveBeenCalledWith(translate("file.markdownFilter"), ["md", "txt"]);
    expect(readFile).toHaveBeenCalledWith("C:/other.txt");
    const file = vi.mocked(WebviewWindow).mock.calls[0][0];
    ready(file);
    expect(latest(file)).toMatchObject({
      mode: "file",
      originalPath: "C:/other.txt",
      original: "",
      currentPath: "",
      current: "編集中",
    });

    savedContent.value = editorContent.value;
    activeFilePath.value = "C:/new.md";
    await openDiff("saved");
    const saved = vi.mocked(WebviewWindow).mock.calls[1][0];
    ready(saved);
    editorContent.value = "更新";
    setLocale("en");
    await nextTick();
    vi.advanceTimersByTime(200);
    expect(latest(saved)).toMatchObject({ original: "編集中", current: "更新", locale: "en" });
    expect(latest(file)).toMatchObject({
      original: "",
      current: "更新",
      currentPath: "C:/new.md",
      locale: "en",
    });
    expect(readFile).toHaveBeenCalledOnce();

    const destroyed = mocks.listen.mock.calls.find(
      ([event, , options]) => event === "tauri://destroyed" && options.target.label === file,
    );
    destroyed![1]();
    mocks.emitTo.mockClear();
    setLocale("ja");
    await nextTick();
    vi.advanceTimersByTime(200);
    expect(mocks.emitTo).toHaveBeenCalledOnce();
    expect(latest(saved)?.locale).toBe("ja");
  });

  it("新規文書でも入力テキストの空白や改行、空文字を各窓の比較元に保つ", async () => {
    const { openDiff, savedContent, activeFilePath, editorContent, selectFile, readFile } = setup();
    savedContent.value = null;
    activeFilePath.value = "*";
    const input = "  見出し  \r\n\n\t本文  \n";
    await openDiff("text", input);
    await openDiff("text", "");
    expect(selectFile).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();

    const [text, empty] = vi.mocked(WebviewWindow).mock.calls.map(([label]) => label);
    ready(text);
    ready(empty);
    expect(latest(text)).toMatchObject({
      mode: "text",
      originalPath: "",
      original: input,
      currentPath: "",
      current: "編集中",
    });
    expect(latest(empty)).toMatchObject({ mode: "text", original: "" });

    savedContent.value = "初回保存";
    activeFilePath.value = "C:/new.md";
    await openDiff("saved");
    await openDiff("file");
    const [, , saved, file] = vi.mocked(WebviewWindow).mock.calls.map(([label]) => label);
    ready(saved);
    ready(file);
    editorContent.value = "追記";
    await nextTick();
    vi.advanceTimersByTime(200);
    expect(latest(text)).toMatchObject({ original: input, originalPath: "", current: "追記" });
    expect(latest(empty)).toMatchObject({ original: "", originalPath: "", current: "追記" });
    expect(latest(saved)).toMatchObject({ original: "初回保存", current: "追記" });
    expect(latest(file)).toMatchObject({ original: "比較用", current: "追記" });
  });

  it("選択キャンセルは無視し、読み込み失敗だけを通知する", async () => {
    const { openDiff, selectFile, readFile, showMessage } = setup();
    selectFile.mockResolvedValueOnce(undefined);
    await openDiff("file");
    expect(readFile).not.toHaveBeenCalled();
    expect(showMessage).not.toHaveBeenCalled();
    readFile.mockResolvedValueOnce(undefined);
    await openDiff("file");
    expect(showMessage).toHaveBeenCalledWith(translate("diff.readError"));
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("文書切り替えで全窓と保留中の更新を破棄し、古い読み込み結果を無視する", async () => {
    const { openDiff, documentVersion, editorContent, readFile } = setup();
    await openDiff("saved");
    await openDiff("file");
    const labels = vi.mocked(WebviewWindow).mock.calls.map(([label]) => label);
    labels.forEach(ready);
    mocks.emitTo.mockClear();
    editorContent.value = "保留中";
    let finish!: (text: string) => void;
    readFile.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = openDiff("file");
    await nextTick();
    expect(readFile).toHaveBeenCalledTimes(2);
    documentVersion.value++;
    editorContent.value = "次の文書";
    finish("前の文書の比較対象");
    await pending;
    await nextTick();
    labels.forEach(ready);
    vi.advanceTimersByTime(200);
    expect(WebviewWindow).toHaveBeenCalledTimes(2);
    expect(mocks.stop).toHaveBeenCalledTimes(2);
    for (const label of labels) expect(mocks.destroy).toHaveBeenCalledWith(label);
    expect(mocks.emitTo).not.toHaveBeenCalled();
    await openDiff("saved");
    expect(WebviewWindow).toHaveBeenCalledTimes(3);
  });

  it("窓の作成中にエディタが閉じられても、作成直後に破棄する", async () => {
    const { openDiff, closeDiffWindows } = setup();
    mocks.once.mockResolvedValue(() => {});
    const opening = openDiff("saved");
    await vi.advanceTimersByTimeAsync(0);
    const closing = closeDiffWindows();
    expect(mocks.destroy).not.toHaveBeenCalled();
    mocks.once.mock.calls.find(([name]) => name === "tauri://created")![1]({});
    await Promise.all([opening, closing]);
    expect(mocks.destroy).toHaveBeenCalledOnce();
    expect(mocks.emitTo).not.toHaveBeenCalled();
  });

  it("作成失敗を通知して窓の購読を解除する", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.once.mockImplementation(async (event, handler) => {
      if (event === "tauri://error") handler({ payload: "creation failed" });
      return () => {};
    });
    const { openDiff, showMessage } = setup();
    await openDiff("saved");
    expect(showMessage).toHaveBeenCalledWith(translate("export.viewerOpenError"));
    expect(mocks.stop).toHaveBeenCalledOnce();
    ready(vi.mocked(WebviewWindow).mock.calls[0][0]);
    expect(mocks.emitTo).not.toHaveBeenCalled();
  });
});
