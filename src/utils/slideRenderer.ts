import type { SlideRenderResult } from "@/interface";
import { normalizeSlideMarkdown } from "@/utils/documentMode";
import { embedLocalImageSources } from "@/utils/assetPaths";
import { AGEHA_SLIDE_THEME } from "@/utils/slideTheme";

// 通常の Markdown 表示で Marp を読み込まないよう、初回のスライド描画まで遅延する。
type MarpInstance = InstanceType<typeof import("@marp-team/marp-core").Marp>;

interface SlideBlockToken {
  type: string;
  content: string;
  map: [number, number] | null;
  attrJoin(name: string, value: string): void;
}

function renderTaskItems({ tokens, src }: { tokens: SlideBlockToken[]; src: string }) {
  let sourceLines: string[] | undefined;
  for (let i = 2; i < tokens.length; i++) {
    const item = tokens[i - 2];
    const inline = tokens[i];
    if (
      item.type !== "list_item_open" ||
      tokens[i - 1].type !== "paragraph_open" ||
      inline.type !== "inline"
    )
      continue;

    const marker = /^\[([ xX])\](?= |$)/.exec(inline.content);
    if (!marker) continue;
    // markdown-it は段落末の空白を取り除くため、空のタスクだけは元の行で区別する。
    if (inline.content === marker[0]) {
      sourceLines ??= src.split("\n");
      if (!inline.map || !/\[[ xX]\] [ \t]*$/.test(sourceLines[inline.map[0]])) continue;
    }
    const checkbox =
      marker[1] === " "
        ? '<input type="checkbox" disabled>'
        : '<input type="checkbox" disabled checked>';
    item.attrJoin("class", "task-list-item");
    inline.content = checkbox + inline.content.slice(marker[0].length);
  }
}

let marpInstancePromise: Promise<MarpInstance> | null = null;

export async function renderSlides(
  markdown: string,
  activeFilePath: string,
): Promise<SlideRenderResult> {
  const marp = await getMarp();
  const normalizedMarkdown = normalizeSlideMarkdown(markdown);
  const markdownWithResolvedAssets = await preprocessSlideAssets(
    normalizedMarkdown,
    activeFilePath,
  );
  const rendered = marp.render(markdownWithResolvedAssets);

  return {
    mode: "slides",
    html: rendered.html,
    css: rendered.css,
    metadata: {
      slideCount: countSlides(rendered.html),
    },
  };
}

// Promise をキャッシュし、並行呼び出しによる Marp の重複生成を防ぐ。
async function getMarp(): Promise<MarpInstance> {
  if (!marpInstancePromise) {
    marpInstancePromise = import("@marp-team/marp-core").then(({ Marp }) => {
      const marp = new Marp({
        html: true,
        math: { lib: "katex" },
      });

      // エスケープやリンクを解釈する前に、リストの先頭段落の記号だけを変換する。
      marp.markdown.core.ruler.before("inline", "ageha_task_list", renderTaskItems);
      marp.themeSet.add(AGEHA_SLIDE_THEME);
      marp.themeSet.default = marp.themeSet.get("ageha-slide", true);
      return marp;
    });
  }

  return marpInstancePromise;
}

type AssetCacheEntry = { markdown: string; filePath: string; result: string };

// ファイル単位の画像キャッシュとは別に、同じ文書のパス置換と文字列構築を省く。
let assetPreprocessCache: AssetCacheEntry | null = null;

async function preprocessSlideAssets(markdown: string, activeFilePath: string): Promise<string> {
  if (
    assetPreprocessCache &&
    assetPreprocessCache.markdown === markdown &&
    assetPreprocessCache.filePath === activeFilePath
  ) {
    return assetPreprocessCache.result;
  }

  // スライドは srcdoc / 別ウィンドウ / 印刷で独立 HTML として扱うため、
  // 画像 URL を data URL に変換しておかないと参照切れが起きやすい。
  const result = await embedLocalImageSources(markdown, activeFilePath);
  assetPreprocessCache = { markdown, filePath: activeFilePath, result };
  return result;
}

// Marp が出力する各スライドの <section id="..."> を数える。
function countSlides(html: string): number {
  const matches = html.match(/<section id="/g);
  return matches?.length ?? 0;
}
