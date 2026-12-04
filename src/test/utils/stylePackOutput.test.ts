import { afterEach, describe, expect, it } from "vitest";
import { marked } from "marked";
import { createHtml, createSlideHtmlDocument } from "@/utils/htmlTemplate";
import { renderSlides } from "@/utils/slideRenderer";
import { resolveStylePack } from "@/utils/stylePacks";

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.body.removeAttribute("id");
  document.body.removeAttribute("class");
});

function mountOutput(html: string) {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  document.head.innerHTML = parsed.head.innerHTML;
  document.body.innerHTML = parsed.body.innerHTML;
  document.body.id = parsed.body.id;
  document.body.className = parsed.body.className;
}

describe("style pack output cascade", () => {
  it("uses checkboxes as markers for tight and loose task items only", async () => {
    const body = await marked.parse(
      "- Plain\n  - [ ] Nested task\n\n---\n\n1. [X] Done\n\n   More detail\n\n2. Plain",
      { async: false },
    );
    mountOutput(createHtml(body, ""));
    const [parent, nested, done, plain] = document.querySelectorAll("main li");
    expect(getComputedStyle(parent).listStyleType).not.toBe("none");
    expect(getComputedStyle(nested).listStyleType).toBe("none");
    expect(getComputedStyle(done).listStyleType).toBe("none");
    expect(getComputedStyle(plain).listStyleType).not.toBe("none");

    const [unchecked, checked] = document.querySelectorAll("main input");
    expect(getComputedStyle(unchecked).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(checked).backgroundColor).toBe("rgb(37, 99, 235)");
  });

  it("applies checkbox styles inside slide SVGs and honors the slide CSS override", async () => {
    const { html, css } = await renderSlides("- 通常\n- [X] 完了", "");
    const checkedStyle = () => getComputedStyle(document.querySelector("section input:checked")!);
    mountOutput(createSlideHtmlDocument(html, css));
    expect(getComputedStyle(document.querySelector("li.task-list-item")!).listStyleType).toBe(
      "none",
    );
    expect(getComputedStyle(document.querySelector("li")!).listStyleType).not.toBe("none");
    expect(checkedStyle().backgroundColor).toBe("rgb(37, 99, 235)");

    mountOutput(
      createSlideHtmlDocument(html, css, {
        userStyle: "body input:checked { background-color: rebeccapurple; }",
      }),
    );
    expect(checkedStyle().backgroundColor).toBe("rgb(102, 51, 153)");
  });

  it.each([
    ["dark", "rgb(227, 234, 244)"],
    ["paper", "rgb(68, 58, 48)"],
    ["simple", "rgb(37, 48, 68)"],
  ])("uses %s heading styles in the standalone viewer", (pack, color) => {
    const html = createHtml(
      '<h2 class="head2" id="title">Heading</h2>',
      resolveStylePack(pack, "", "").markdownCss,
    );
    mountOutput(html);
    expect(document.body.id).toBe("ageha-document");
    expect(html).toContain("body#ageha-document h2");
    const style = getComputedStyle(document.querySelector("h2")!);
    expect(style.color).toBe(color);
    expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(style.borderLeftWidth).toBe("0px");
  });
});
