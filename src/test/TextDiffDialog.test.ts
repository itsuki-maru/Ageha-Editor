import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "vue";
import TextDiffDialog from "@/components/TextDiffDialog.vue";

let app: ReturnType<typeof createApp>;
let dialog: HTMLDialogElement;
let input: HTMLTextAreaElement;
const close = vi.fn();

// jsdom にはネイティブダイアログの開閉操作がない。
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

beforeEach(() => {
  close.mockClear();
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp(TextDiffDialog, { onClose: close });
  app.mount(host);
  dialog = host.querySelector("dialog")!;
  input = dialog.querySelector("textarea")!;
});

afterEach(() => {
  app.unmount();
  document.body.replaceChildren();
});

describe("テキスト比較ダイアログ", () => {
  it.each(["  先頭\n\n末尾  \n", ""])("入力値を加工せずに確定できる", (text) => {
    expect(dialog.open).toBe(true);
    input.value = text;
    input.dispatchEvent(new Event("input"));
    dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    expect(close).toHaveBeenCalledExactlyOnceWith(text);
  });

  it.each(["ボタン", "Esc"])("%sでキャンセルすると入力値を渡さない", (method) => {
    input.value = "取り消す文章";
    if (method === "ボタン")
      dialog.querySelector<HTMLButtonElement>('button[type="button"]')!.click();
    else dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(close).toHaveBeenCalledExactlyOnceWith();
  });

  it("貼り付けの既定動作を許可し、エディターのショートカットは発火させない", () => {
    const shortcut = vi.fn();
    window.addEventListener("keydown", shortcut);
    try {
      for (const key of ["v", "s"]) {
        const event = new KeyboardEvent("keydown", {
          key,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        });
        input.dispatchEvent(event);
        if (key === "v") expect(event.defaultPrevented).toBe(false);
      }
      expect(shortcut).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", shortcut);
    }
  });
});
