import { readonly, ref, watch } from "vue";
import { open, save, confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { ResponseTextData, StatusCode } from "../interface";
import { translate } from "@/i18n";

export function useFileOperations(
  getEditorContent: () => string,
  setEditorContent: (text: string) => void,
  showMessage: (msg: string) => void,
) {
  /** 現在編集中のファイルの絶対パス。未保存時は先頭に `*` が付く。新規時は空文字。 */
  const activeFilePath = ref("");
  const isEdit = ref(false);

  /** 読み込み時または保存成功時の本文。初回保存前だけ null とし、保存済みの空文書と区別する。 */
  const savedContent = ref<string | null>(null);
  /** 同じパスを開き直した場合も、読み込み前の非同期処理と区別する。 */
  const documentVersion = ref(0);

  watch(activeFilePath, async (path) => {
    const window = getCurrentWindow();
    await window.setTitle(path === "" ? "Ageha" : path);
  });

  function trackChange(content: string) {
    const path = activeFilePath.value.replace(/^\*/, "");
    isEdit.value = content !== (savedContent.value ?? "");
    activeFilePath.value = isEdit.value ? `*${path}` : path;
  }

  async function confirmUnsaved(): Promise<boolean> {
    if (!isEdit.value) return true;
    return await confirm(translate("dialog.unsavedMessage"), {
      title: translate("dialog.unsavedTitle"),
      kind: "warning",
    });
  }

  async function readFile(filePath: string): Promise<string | undefined> {
    try {
      const response: ResponseTextData = await invoke("read_file", { targetFile: filePath });
      return response.text_data;
    } catch (error) {
      console.error("Failed to read file:", error);
      return undefined;
    }
  }

  function loadContent(textData: string, filePath: string) {
    documentVersion.value++;
    setEditorContent(textData);
    savedContent.value = filePath ? textData : null;
    activeFilePath.value = filePath;
    isEdit.value = false;
  }

  async function fileOpen(): Promise<void> {
    if (!(await confirmUnsaved())) return;

    const filePath = await selectFile(translate("file.markdownFilter"), ["md", "txt"]);
    if (!filePath) return;

    const textData = await readFile(filePath);
    if (textData !== undefined) {
      loadContent(textData, filePath);
    }
  }

  async function selectFile(name: string, extensions: string[]): Promise<string | undefined> {
    try {
      const selectedFilePath = await open({
        directory: false,
        multiple: false,
        filters: [{ name: name, extensions: extensions }],
      });
      return selectedFilePath ?? undefined;
    } catch (error) {
      console.error("Failed to select file:", error);
      showMessage(translate("dialog.fileSelectError"));
      return undefined;
    }
  }

  async function callSave(savePath: string, data: string): Promise<StatusCode> {
    try {
      return await invoke<StatusCode>("save_file", {
        savePath: savePath,
        markdownTextData: data,
      });
    } catch (error) {
      return { status_code: 500, message: `${error}` };
    }
  }

  async function fileSave(): Promise<void> {
    const version = documentVersion.value;
    const markdownText = getEditorContent();
    let savePath = activeFilePath.value.replace(/^\*/, "");
    if (!savePath) {
      const path = await save({
        filters: [{ name: translate("file.markdownSaveFilter"), extensions: ["md"] }],
      });
      if (!path || documentVersion.value !== version) return;
      savePath = path;
    }

    const status = await callSave(savePath, markdownText);
    if (status.status_code !== 200 || documentVersion.value !== version) return;

    // 保存中の追加入力は、実際に書き込んだ本文からの未保存差分として残す。
    savedContent.value = markdownText;
    activeFilePath.value = savePath;
    trackChange(getEditorContent());
  }

  async function saveHtmlFile(htmlContent: string): Promise<void> {
    const path = await save({
      filters: [{ name: translate("file.htmlSaveFilter"), extensions: ["html"] }],
    });
    if (!path) return;

    const status = await callSave(path, htmlContent);
    if (status.status_code !== 200) return;
  }

  return {
    activeFilePath,
    isEdit,
    savedContent: readonly(savedContent),
    documentVersion: readonly(documentVersion),
    fileOpen,
    fileSave,
    saveHtmlFile,
    confirmUnsaved,
    readFile,
    loadContent,
    trackChange,
    selectFile,
  };
}
