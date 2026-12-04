import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

const mocks = vi.hoisted(() => ({
  mermaidInit: vi.fn(),
  mermaidRender: vi.fn(),
  renderSlides: vi.fn(),
  embedLocalImageSourcesInHtml: vi.fn(async (html: string) =>
    html.replace("local.png", "data:image/png;base64,abc"),
  ),
}));

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    init: mocks.mermaidInit,
    render: mocks.mermaidRender,
  },
}));

vi.mock("@/utils/slideRenderer", () => ({
  renderSlides: mocks.renderSlides,
}));

vi.mock("@/utils/assetPaths", async () => {
  const actual = await vi.importActual<typeof import("@/utils/assetPaths")>("@/utils/assetPaths");
  return {
    ...actual,
    embedLocalImageSourcesInHtml: mocks.embedLocalImageSourcesInHtml,
    toPreviewAssetUrl: (path: string) => `/asset/${path}`,
  };
});

vi.mock("@/i18n", () => ({
  translate: (key: string) => key,
}));

import { mountComposable } from "../testUtils";
import { useMarkdownPreview } from "@/composables/useMarkdownPreview";
import { setDocumentMode } from "@/utils/documentMode";

describe("useMarkdownPreview", () => {
  it("exports current slides with the selected CSS while preview is hidden", async () => {
    const source = ref("---\nmarp: true\n---\n# New source");
    const css = ref("section { color: red; }");
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(source, ref(""), css, ref(false)),
    );
    try {
      css.value = "section { color: blue; }";
      const html = await result.renderSlidesDocumentForExport();
      expect(mocks.renderSlides).toHaveBeenCalledWith(source.value, "");
      expect(html).toContain("color: blue");
      expect(html).not.toContain("color: red");
      expect(html).toContain("<svg>graph</svg>");
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("updates slide CSS immediately without rendering the source again", async () => {
    const css = ref("section { color: red; }");
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(ref("---\nmarp: true\n---\n# Title"), ref(""), css, ref(false), ref(true)),
    );
    try {
      await vi.advanceTimersByTimeAsync(300);
      const count = mocks.renderSlides.mock.calls.length;
      css.value = "section { color: blue; }";
      expect(result.previewFrameHtml.value).toContain("color: blue");
      expect(result.previewFrameHtml.value).not.toContain("color: red");
      expect(result.viewerRender.value?.html).toBe(result.previewFrameHtml.value);
      expect(mocks.renderSlides).toHaveBeenCalledTimes(count);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("別窓だけを開いても未保存の本文・空の本文・切り替えたファイルを順に公開する", async () => {
    const markdown = ref("# Old");
    const file = ref("C:/docs/one.md");
    const internal = ref(true);
    const viewer = ref(false);
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(markdown, file, ref(""), internal, viewer),
    );
    try {
      await vi.advanceTimersByTimeAsync(200);
      internal.value = false;
      markdown.value = "# New";
      file.value = "*C:/docs/one.md";
      viewer.value = true;
      expect(result.viewerRender.value).toBeNull();
      await vi.advanceTimersByTimeAsync(200);
      expect(result.viewerRender.value).toEqual({
        mode: "markdown",
        html: expect.stringContaining(">New</h1>"),
        documentKey: "C:/docs/one.md",
      });

      markdown.value = "";
      expect(result.viewerRender.value).toBeNull();
      await vi.advanceTimersByTimeAsync(200);
      expect(result.viewerRender.value?.html).toBe("");

      file.value = "C:/docs/two.md";
      markdown.value = "# Next";
      await vi.advanceTimersByTimeAsync(200);
      expect(result.viewerRender.value).toEqual({
        mode: "markdown",
        html: expect.stringContaining(">Next</h1>"),
        documentKey: "C:/docs/two.md",
      });

      markdown.value = setDocumentMode(markdown.value, "slides");
      viewer.value = false;
      await vi.advanceTimersByTimeAsync(300);
      expect(mocks.renderSlides).not.toHaveBeenCalled();
      expect(result.viewerRender.value).toBeNull();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("モード切替後のデバウンス待ちに古い図が完成しても別窓に公開しない", async () => {
    let finishDiagram!: (result: { svg: string }) => void;
    mocks.mermaidRender.mockReturnValueOnce(
      new Promise((resolve) => {
        finishDiagram = resolve;
      }),
    );
    const markdown = ref("---\nmarp: true\n---\n# Slide");
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(markdown, ref(""), ref(""), ref(false), ref(true)),
    );
    try {
      await vi.advanceTimersByTimeAsync(300);
      expect(mocks.mermaidRender).toHaveBeenCalledOnce();
      markdown.value = "# Latest";
      finishDiagram({ svg: "<svg>old diagram</svg>" });
      await vi.advanceTimersByTimeAsync(0);
      expect(result.slideRender.value).toBeNull();
      expect(result.viewerRender.value).toBeNull();
      await vi.advanceTimersByTimeAsync(200);
      expect(result.viewerRender.value?.html).toContain(">Latest</h1>");
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("プレビュー非表示でも切り替えを反映し、再表示時に描画する", async () => {
    const markdown = ref("# Body");
    const visible = ref(false);
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(markdown, ref(""), ref(""), visible),
    );
    markdown.value = setDocumentMode(markdown.value, "slides");
    await nextTick();
    expect(result.documentMode.value).toBe("slides");
    expect(mocks.renderSlides).not.toHaveBeenCalled();
    visible.value = true;
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.renderSlides).toHaveBeenCalled();
    markdown.value = setDocumentMode(markdown.value, "markdown");
    await nextTick();
    await vi.advanceTimersByTimeAsync(200);
    expect(result.documentMode.value).toBe("markdown");
    expect(result.previewFrameHtml.value).toBe("");
    unmount();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mocks.mermaidRender.mockResolvedValue({ svg: "<svg>graph</svg>" });
    mocks.renderSlides.mockResolvedValue({
      mode: "slides",
      html: '<section id="1"><pre><code class="language-mermaid">graph TD;A-->B;</code></pre></section>',
      css: "section{}",
      metadata: { slideCount: 1 },
    });
  });

  it("スライドから戻すと設定欄を描画せず、元の設定と本文を保存用に保持する", async () => {
    const source =
      "---\nmarp: true\ntitle: Metadata title\ntheme: custom\n---\n# Body\n\n---\n\nText";
    const markdown = ref(source);
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(markdown, ref(""), ref(""), ref(true), ref(true)),
    );
    try {
      for (let i = 0; i < 2; i++) {
        markdown.value = setDocumentMode(markdown.value, "slides");
        await nextTick();
        await vi.advanceTimersByTimeAsync(300);
        expect(mocks.renderSlides).toHaveBeenLastCalledWith(source, "");
        markdown.value = setDocumentMode(markdown.value, "markdown");
        await nextTick();
        await vi.advanceTimersByTimeAsync(200);
        expect(result.documentMode.value).toBe("markdown");
        const outputs = [
          result.parsedHtml.value,
          result.viewerRender.value!.html,
          await result.renderMarkdownHtmlForExport(),
        ];
        for (const html of outputs) {
          expect(html).not.toContain("marp:");
          expect(html).not.toContain("Metadata title");
          expect(html).not.toContain("theme:");
          expect(html).toContain('<h1 id="body" class="head1">Body</h1>');
          expect(html).toContain("<hr");
          expect(html).toContain("<p>Text</p>");
        }
        expect(markdown.value).toBe(source.replace("marp: true", "marp: false"));
      }
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("Markdown をデバウンス後に HTML 化し、危険なタグを除去する", async () => {
    const editorContent = ref("# Title\n\n<script>alert(1)</script>\n\n![alt](local.png)");
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(editorContent, ref("C:/docs/a.md"), ref(""), ref(true)),
    );

    await vi.advanceTimersByTimeAsync(200);
    await nextTick();

    expect(result.documentMode.value).toBe("markdown");
    expect(result.parsedHtml.value).toContain('<h1 id="title" class="head1">Title</h1>');
    expect(result.parsedHtml.value).not.toContain("<script>");
    expect(result.parsedHtml.value).toContain('src="/asset/local.png"');
    expect(result.previewFrameHtml.value).toBe("");

    unmount();
    vi.useRealTimers();
  });

  it("プレビュー・別窓・出力でタスク項目を読み取り専用のチェックボックスとして描画する", async () => {
    const markdown = [
      "- 通常項目",
      "- [ ] 未完了",
      "  - [x] 子項目",
      "- [X] 完了",
      "",
      "`- [ ] コード例`",
      "",
      '<input type="text">',
      '<input disabled="" type="checkbox" onclick="">',
    ].join("\n");
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(ref(markdown), ref(""), ref(""), ref(true), ref(true)),
    );
    try {
      await vi.advanceTimersByTimeAsync(200);
      const outputs = [
        result.parsedHtml.value,
        result.viewerRender.value!.html,
        await result.renderMarkdownHtmlForExport(),
      ];
      for (const html of outputs) {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const boxes = doc.querySelectorAll<HTMLInputElement>(
          'li > input[type="checkbox"]:disabled',
        );
        expect(Array.from(boxes, (box) => box.checked)).toEqual([false, true, true]);
        expect(doc.querySelector("li li > input")).toBe(boxes[1]);
        expect(doc.querySelector("li")?.textContent).toBe("通常項目");
        expect(doc.querySelector("code")?.textContent).toBe("- [ ] コード例");
        expect(doc.querySelectorAll("input")).toHaveLength(3);
      }
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("Markdown レンダリングごとに見出し ID の採番をリセットする", async () => {
    const editorContent = ref("# Title\n\n# Title");
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(editorContent, ref("C:/docs/a.md"), ref(""), ref(true)),
    );

    await vi.advanceTimersByTimeAsync(200);
    await nextTick();

    expect(result.parsedHtml.value).toContain('<h1 id="title" class="head1">Title</h1>');
    expect(result.parsedHtml.value).toContain('<h1 id="title-2" class="head1">Title</h1>');

    editorContent.value = "# Title";
    await nextTick();
    await vi.advanceTimersByTimeAsync(200);
    await nextTick();

    expect(result.parsedHtml.value).toContain('<h1 id="title" class="head1">Title</h1>');
    expect(result.parsedHtml.value).not.toContain('id="title-3"');

    unmount();
    vi.useRealTimers();
  });

  it("エクスポート用 Markdown HTML ではローカル画像の埋め込み処理を使う", async () => {
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(ref("![alt](local.png)"), ref("C:/docs/a.md"), ref(""), ref(false)),
    );

    const html = await result.renderMarkdownHtmlForExport();

    expect(mocks.embedLocalImageSourcesInHtml).toHaveBeenCalled();
    expect(html).toContain("data:image/png;base64,abc");

    unmount();
    vi.useRealTimers();
  });

  it("スライド frontmatter では Marp レンダリング結果から iframe HTML を作る", async () => {
    const markdown = ref("---\nmarp: true\n---\n# Slide");
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(markdown, ref("C:/docs/slide.md"), ref("section{color:red;}"), ref(true)),
    );

    await vi.advanceTimersByTimeAsync(300);
    await nextTick();

    expect(result.documentMode.value).toBe("slides");
    expect(mocks.renderSlides).toHaveBeenCalledWith(markdown.value, "C:/docs/slide.md");
    expect(mocks.mermaidRender).toHaveBeenCalledWith(
      "slide-graph-0",
      "graph TD;A-->B;",
      expect.any(HTMLElement),
    );
    expect(result.slideRender.value?.html).toContain(
      '<div class="mermaid-slide"><svg>graph</svg></div>',
    );
    expect(result.previewFrameHtml.value).toContain("Ageha Editor Slides Preview");
    expect(result.previewFrameHtml.value).toContain("color: red");

    unmount();
    vi.useRealTimers();
  });

  it("renderMermaidToSvg は Markdown 内の Mermaid ブロックを SVG に置換する", async () => {
    const { result, unmount } = await mountComposable(() =>
      useMarkdownPreview(ref(""), ref(""), ref(""), ref(false)),
    );

    const html = await result.renderMermaidToSvg('<pre class="mermaid">graph TD;A-->B;</pre>');

    expect(html).toBe("<svg>graph</svg>");
    expect(mocks.mermaidRender).toHaveBeenCalledWith(
      "print-graph-0",
      "graph TD;A-->B;",
      expect.any(HTMLElement),
    );
    mocks.mermaidRender.mockRejectedValueOnce(new Error("incomplete diagram"));
    await expect(result.renderMermaidToSvg('<pre class="mermaid">graph</pre>')).rejects.toThrow();
    for (const [, , scratch] of mocks.mermaidRender.mock.calls) {
      expect(scratch.isConnected).toBe(false);
    }

    unmount();
    vi.useRealTimers();
  });
});
