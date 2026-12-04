import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  embedLocalImageSources: vi.fn(async (markdown: string) =>
    markdown.replace("images/a.png", "data:image/png;base64,abc"),
  ),
}));

vi.mock("@/utils/assetPaths", () => ({
  embedLocalImageSources: mocks.embedLocalImageSources,
}));

import { renderSlides } from "@/utils/slideRenderer";
import { createSlideHtmlDocument, createSlideshowHtmlDocument } from "@/utils/htmlTemplate";

describe("slideRenderer", () => {
  it("frontmatter 補完と画像前処理を行って Marp 結果を返す", async () => {
    const result = await renderSlides(
      "---\nmarp: true\n---\n![alt](images/a.png)\n\n---\n\n# Second",
      "C:/docs/slide.md",
    );

    expect(mocks.embedLocalImageSources).toHaveBeenCalledWith(
      expect.stringContaining("theme: ageha-slide"),
      "C:/docs/slide.md",
    );
    expect(result.html).toContain('src="data:image/png;base64,abc"');
    expect(result.css).toContain("1280px");
    expect(result).toMatchObject({ mode: "slides", metadata: { slideCount: 2 } });
  });

  it("リストの先頭段落でだけチェックボックスを描画し、本文のMarkdownを保つ", async () => {
    const markdown = [
      "- [ ] **未完了**",
      "  - [x] [子項目](https://example.com)",
      "- 通常項目",
      "",
      "1. [X] 完了",
      "",
      "   [x] 後続段落",
      "",
      "- \\[x] エスケープ",
      "- `[x]` コード",
      "- [x]空白なし",
      "- [ ]",
      "- [ ] ",
      "",
      "~~~md",
      "- [x] コード例",
      "~~~",
      "",
      "[x]: https://example.org",
    ].join("\n");
    const { html } = await renderSlides(markdown, "");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const boxes = Array.from(doc.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(boxes.map((box) => box.checked)).toEqual([false, true, true, false]);
    expect(boxes.every((box) => box.disabled)).toBe(true);
    expect(doc.querySelector("li.task-list-item strong")?.textContent).toBe("未完了");
    expect(doc.querySelector("li li.task-list-item a")?.textContent).toBe("子項目");
    expect(doc.querySelector("ol li > p:first-child > input")).toBe(boxes[2]);
    expect(doc.querySelector("pre code")?.textContent).toContain("- [x] コード例");
  });

  it("段階表示のタスクと本文を同時に送り、前のページにも戻れる", async () => {
    const { html, css } = await renderSlides(
      "* [ ] 最初\n* 通常\n* [X] 最後\n\n---\n\n* 次のページ",
      "",
    );
    const base = createSlideHtmlDocument(html, css);
    const doc = new DOMParser().parseFromString(createSlideshowHtmlDocument(base), "text/html");
    const script = Array.from(doc.scripts).find((s) => s.text.includes("function showSlide"))!;
    new Function("document", "window", script.text)(doc, window);
    const items = doc.querySelectorAll("section li");
    const hidden = (i: number) => items[i].hasAttribute("data-ageha-fragment-hidden");
    const key = (code: string) => doc.dispatchEvent(new KeyboardEvent("keydown", { key: code }));
    expect(items[0].querySelector("input")).not.toBeNull();
    expect([hidden(0), hidden(1), hidden(2)]).toEqual([true, true, true]);
    key("ArrowRight");
    expect([hidden(0), hidden(1), hidden(2)]).toEqual([false, true, true]);
    key("ArrowRight");
    key("ArrowRight");
    expect(hidden(2)).toBe(false);
    key("ArrowRight");
    expect(doc.querySelector("#slide-counter")?.textContent).toBe("2 / 2");
    expect(hidden(3)).toBe(false);
    key("ArrowLeft");
    expect(doc.querySelector("#slide-counter")?.textContent).toBe("1 / 2");
    expect(hidden(2)).toBe(false);
    key("ArrowLeft");
    expect(hidden(2)).toBe(true);
  });
});
