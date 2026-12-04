import { computed, ref, watch, type Ref } from "vue";
import mermaid from "mermaid";
import type { DocumentMode, SlideRenderResult } from "@/interface";
import { detectDocumentMode } from "@/utils/documentMode";
import { createSlideHtmlDocument } from "@/utils/htmlTemplate";
import { renderSlides } from "@/utils/slideRenderer";
import type { ViewerRender } from "@/utils/viewerEvents";
import {
  renderMarkdownHtml,
  renderMermaidToSvg,
  renderSlideMermaidToSvg,
  renderSlidesDocument,
} from "@/utils/documentRenderer";

export function useMarkdownPreview(
  editorContent: Ref<string>,
  activeFilePath: Ref<string>,
  slideCustomCss: Ref<string>,
  isPreview: Ref<boolean | null>,
  viewerActive: Ref<boolean> = ref(false),
) {
  const parsedHtml = ref("");
  const documentMode = ref<DocumentMode>("markdown");
  const slideRender = ref<SlideRenderResult | null>(null);
  const previewFrameHtml = computed(() => {
    const slides = slideRender.value;
    return slides
      ? createSlideHtmlDocument(slides.html, slides.css, {
          title: "Ageha Editor Slides Preview",
          userStyle: slideCustomCss.value,
        })
      : "";
  });
  const needsRender = computed(() => isPreview.value === true || viewerActive.value);
  const documentKey = computed(() => activeFilePath.value.replace(/^\*+/, ""));
  const renderedDocumentKey = ref<string | null>(null);
  const viewerRender = computed<ViewerRender | null>(() => {
    if (!viewerActive.value || renderedDocumentKey.value === null) return null;
    const mode = documentMode.value;
    return {
      mode,
      html: mode === "slides" ? previewFrameHtml.value : parsedHtml.value,
      documentKey: renderedDocumentKey.value,
    };
  });

  let renderSequence = 0;
  watch(
    [editorContent, documentKey, needsRender],
    ([md, filePath, visible], _, onCleanup) => {
      renderedDocumentKey.value = null;
      const nextMode = detectDocumentMode(md);
      documentMode.value = nextMode;
      if (!visible) return;

      const sequence = renderSequence;
      const isSlide = nextMode === "slides";
      const render = isSlide ? renderSlideContent : renderMarkdownContent;
      const timer = setTimeout(() => render(md, filePath, sequence), isSlide ? 300 : 200);
      onCleanup(() => {
        // 次の描画が始まる前の待機中も、以前の非同期処理の結果を公開しない。
        renderSequence++;
        clearTimeout(timer);
      });
    },
    { flush: "sync", immediate: true },
  );

  // 別窓だけで編集中に内蔵プレビューを再表示した場合も、DOM の生成後に図を描く。
  watch(
    [parsedHtml, isPreview],
    ([html, visible]) => {
      if (visible && (html.includes('class="mermaid"') || html.includes("class='mermaid'"))) {
        void drawMermaid();
      }
    },
    { flush: "post" },
  );

  function renderSlidesDocumentForExport(): Promise<string> {
    // プレビュー非表示時や描画の遅延待ちでも、現在の本文から描画する。
    return renderSlidesDocument(editorContent.value, activeFilePath.value, slideCustomCss.value);
  }

  async function renderMarkdownContent(md: string, filePath: string, sequence: number) {
    const startedAt = performance.now();
    const html = await renderMarkdownHtml(md, filePath, { embedLocalImages: false });

    if (sequence !== renderSequence) {
      return;
    }

    parsedHtml.value = html;
    slideRender.value = null;
    renderedDocumentKey.value = filePath;

    console.debug(`Markdown preview rendered in ${Math.round(performance.now() - startedAt)}ms`);
  }

  async function renderMarkdownHtmlForExport(): Promise<string> {
    return renderMarkdownHtml(editorContent.value, activeFilePath.value, {
      embedLocalImages: true,
    });
  }

  async function renderSlideContent(md: string, filePath: string, sequence: number) {
    const startedAt = performance.now();
    try {
      // スライドは Marp で HTML/CSS を生成し、さらに Mermaid を SVG 化してから iframe へ渡す。
      const renderedSlides = await renderSlides(md, filePath);
      if (sequence !== renderSequence) return;
      const mermaidHtml = await renderSlideMermaidToSvg(renderedSlides.html);

      if (sequence !== renderSequence) {
        // もっと新しい描画要求が来ていれば古い結果で上書きしない。
        return;
      }

      slideRender.value = {
        ...renderedSlides,
        html: mermaidHtml,
      };
      parsedHtml.value = "";
      renderedDocumentKey.value = filePath;
      console.debug(`Slide preview rendered in ${Math.round(performance.now() - startedAt)}ms`);
    } catch (error) {
      if (sequence !== renderSequence) {
        // エラー時も同様に、古い描画要求の結果は捨てる。
        return;
      }
      console.error("Slide render failed:", error);

      // 画面が真っ白にならないよう、最低限のエラー表示用スライドを返す。
      const fallbackHtml = `<section class="slide-render-error"><h2>Slide Preview Error</h2><p>スライドの描画に失敗しました。</p></section>`;
      slideRender.value = {
        mode: "slides",
        html: fallbackHtml,
        css: "body{margin:0;background:#0f172a;color:#fff;font-family:sans-serif;} section{padding:40px;}",
        metadata: { slideCount: 0 },
      };
      parsedHtml.value = "";
      renderedDocumentKey.value = filePath;
    }
  }

  async function drawMermaid() {
    if (documentMode.value === "slides") {
      // スライドモードの Mermaid は renderSlideMermaidToSvg 側が受け持つ。
      return;
    }

    try {
      await mermaid.init();
    } catch {
      console.error("Mermaid.js Syntax Error.");
    }
  }

  return {
    parsedHtml,
    previewFrameHtml,
    viewerRender,
    documentMode,
    slideRender,
    drawMermaid,
    renderMermaidToSvg,
    renderMarkdownHtmlForExport,
    renderSlidesDocumentForExport,
  };
}
