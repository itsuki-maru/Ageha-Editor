import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  save: vi.fn(),
  confirm: vi.fn(),
  invoke: vi.fn(),
  setTitle: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: mocks.open,
  save: mocks.save,
  confirm: mocks.confirm,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ setTitle: mocks.setTitle }),
}));

vi.mock("@/i18n", () => ({
  translate: (key: string) => key,
}));

import { isReadonly, nextTick, ref } from "vue";

import { useFileOperations } from "@/composables/useFileOperations";

function createEditor() {
  const content = ref("");
  const ops = useFileOperations(
    () => content.value,
    (text) => {
      content.value = text;
    },
    vi.fn(),
  );
  function edit(text: string) {
    content.value = text;
    ops.trackChange(text);
  }
  return { ops, edit, content };
}

describe("useFileOperations", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("初回保存前と保存済みの空文書を区別し、読み込むたびに文書を識別し直す", () => {
    const { ops, edit } = createEditor();
    expect(isReadonly(ops.savedContent)).toBe(true);
    expect(isReadonly(ops.documentVersion)).toBe(true);
    expect(ops.savedContent.value).toBeNull();
    expect(ops.documentVersion.value).toBe(0);

    edit("draft");
    expect(ops.savedContent.value).toBeNull();
    edit("");
    expect(ops.isEdit.value).toBe(false);

    ops.loadContent("", "C:/docs/empty.md");
    expect(ops.savedContent.value).toBe("");
    expect(ops.documentVersion.value).toBe(1);
    ops.loadContent("reloaded", "C:/docs/empty.md");
    expect(ops.savedContent.value).toBe("reloaded");
    expect(ops.documentVersion.value).toBe(2);
  });

  it("読み込んだ内容を反映し、変更追跡で未保存マークを付け外しする", async () => {
    const { ops, edit, content } = createEditor();
    ops.loadContent("hello", "C:/docs/a.md");
    await nextTick();

    expect(content.value).toBe("hello");
    expect(ops.activeFilePath.value).toBe("C:/docs/a.md");
    expect(ops.isEdit.value).toBe(false);
    expect(mocks.setTitle).toHaveBeenLastCalledWith("C:/docs/a.md");

    edit("hello!");
    expect(ops.savedContent.value).toBe("hello");
    expect(ops.activeFilePath.value).toBe("*C:/docs/a.md");
    expect(ops.isEdit.value).toBe(true);

    edit("hello");
    expect(ops.activeFilePath.value).toBe("C:/docs/a.md");
    expect(ops.isEdit.value).toBe(false);
  });

  it("fileOpen は未保存確認、ファイル選択、Rust 読み込みを順に実行する", async () => {
    const { ops, edit, content } = createEditor();
    mocks.confirm.mockResolvedValue(true);
    mocks.open.mockResolvedValue("C:/docs/open.md");
    mocks.invoke.mockResolvedValue({ text_data: "new text" });

    ops.loadContent("old", "C:/docs/current.md");
    edit("dirty");

    await ops.fileOpen();

    expect(mocks.confirm).toHaveBeenCalledWith("dialog.unsavedMessage", {
      title: "dialog.unsavedTitle",
      kind: "warning",
    });
    expect(mocks.open).toHaveBeenCalledWith({
      directory: false,
      multiple: false,
      filters: [{ name: "file.markdownFilter", extensions: ["md", "txt"] }],
    });
    expect(mocks.invoke).toHaveBeenCalledWith("read_file", { targetFile: "C:/docs/open.md" });
    expect(content.value).toBe("new text");
    expect(ops.activeFilePath.value).toBe("C:/docs/open.md");
  });

  it("fileSave は新規保存と上書き保存で save_file を呼び出す", async () => {
    const { ops, edit } = createEditor();
    edit("draft");
    mocks.save.mockResolvedValue("C:/docs/new.md");
    mocks.invoke.mockResolvedValue({ status_code: 200, message: "Save Ok." });

    await ops.fileSave();

    expect(mocks.save).toHaveBeenCalledWith({
      filters: [{ name: "file.markdownSaveFilter", extensions: ["md"] }],
    });
    expect(mocks.invoke).toHaveBeenLastCalledWith("save_file", {
      savePath: "C:/docs/new.md",
      markdownTextData: "draft",
    });
    expect(ops.activeFilePath.value).toBe("C:/docs/new.md");
    expect(ops.isEdit.value).toBe(false);
    expect(ops.savedContent.value).toBe("draft");
    expect(ops.documentVersion.value).toBe(0);

    edit("updated");
    await ops.fileSave();

    expect(mocks.invoke).toHaveBeenLastCalledWith("save_file", {
      savePath: "C:/docs/new.md",
      markdownTextData: "updated",
    });
    expect(ops.activeFilePath.value).toBe("C:/docs/new.md");
    expect(ops.savedContent.value).toBe("updated");
    expect(ops.documentVersion.value).toBe(0);
  });

  it.each(["新規保存", "上書き保存"])("%s中の追加入力を未保存のまま残す", async (mode) => {
    const { ops, edit } = createEditor();
    const path = "C:/docs/a.md";
    if (mode === "上書き保存") ops.loadContent("old", path);
    mocks.save.mockResolvedValue(path);
    mocks.invoke.mockResolvedValue({ status_code: 200 });
    edit("submitted");
    const saving = ops.fileSave();
    edit("submitted + more");
    await saving;

    expect(mocks.invoke).toHaveBeenCalledWith("save_file", {
      savePath: path,
      markdownTextData: "submitted",
    });
    expect(ops.savedContent.value).toBe("submitted");
    expect(ops.isEdit.value).toBe(true);
    expect(ops.activeFilePath.value).toBe("*C:/docs/a.md");
    edit("submitted");
    expect(ops.isEdit.value).toBe(false);
  });

  it("新規保存をキャンセルした場合は比較基準を作らない", async () => {
    const { ops, edit } = createEditor();
    edit("draft");
    mocks.save.mockResolvedValue(null);
    await ops.fileSave();

    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(ops.savedContent.value).toBeNull();
    expect(ops.activeFilePath.value).toBe("*");
    expect(ops.isEdit.value).toBe(true);
  });

  it("保存が失敗しても比較基準と未保存状態を保持する", async () => {
    const { ops, edit } = createEditor();
    ops.loadContent("old", "C:/docs/a.md");
    edit("edited");
    mocks.invoke.mockRejectedValue(new Error("write failed"));
    await ops.fileSave();

    expect(ops.savedContent.value).toBe("old");
    expect(ops.activeFilePath.value).toBe("*C:/docs/a.md");
    expect(ops.isEdit.value).toBe(true);
  });

  it("保存先の選択中に別の文書を開いた場合は書き込まない", async () => {
    const { ops, edit } = createEditor();
    edit("draft");
    mocks.save.mockResolvedValue("C:/docs/a.md");
    const saving = ops.fileSave();
    ops.loadContent("other", "C:/docs/b.md");
    await saving;

    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(ops.savedContent.value).toBe("other");
    expect(ops.activeFilePath.value).toBe("C:/docs/b.md");
  });

  it("書き込み中に別の文書を開いた場合はその文書の比較基準と編集状態を維持する", async () => {
    const { ops, edit } = createEditor();
    ops.loadContent("old", "C:/docs/a.md");
    edit("submitted");
    mocks.invoke.mockResolvedValue({ status_code: 200 });
    const saving = ops.fileSave();
    ops.loadContent("other", "C:/docs/b.md");
    edit("other edited");
    await saving;

    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(ops.savedContent.value).toBe("other");
    expect(ops.activeFilePath.value).toBe("*C:/docs/b.md");
    expect(ops.isEdit.value).toBe(true);
    expect(ops.documentVersion.value).toBe(2);
  });
});
