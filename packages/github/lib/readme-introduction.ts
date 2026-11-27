/**
 * README 简介：README 里标题下面、第一个小标题之前的正文，原话照搬，画封面时交给生图模型。
 * 标题下面、正文开始之前像一句话的小标题（「### Every agent's model. One place.」）是副标题，也算进来。
 * 去掉图片、徽章、语言或平台切换、赞助商标签、代码块和 HTML 标签，链接只留文字；
 * 整篇都没有小标题时最多取约一千字，按整段截。找不到正文时返回 null。
 */
export function extractReadmeIntroduction(markdown: string): string | null {
  const paragraphs = toParagraphs(markdown);
  const titleIndex = paragraphs.findIndex(
    (paragraph) => headingLevel(paragraph) === 1
  );
  const introduction: string[] = [];
  let length = 0;
  for (const paragraph of paragraphs.slice(titleIndex + 1)) {
    if (headingLevel(paragraph)) {
      // 有大标题、还没出现正文时，像一句话的小标题是副标题；其余小标题就是正文结束的地方
      if (titleIndex < 0 || introduction.length || !isSubtitle(paragraph)) {
        break;
      }
      const subtitle = cleanText(paragraph.replace(/^#{1,6}\s+/u, ""));
      introduction.push(subtitle);
      length += subtitle.length + 2;
      continue;
    }
    if (isSwitcher(paragraph) || isNotProse(paragraph)) continue;
    const text = cleanText(paragraph);
    if (!text) continue;
    if (!introduction.length && text.length > maxLength) {
      return `${text.slice(0, maxLength)}…`;
    }
    if (length + text.length > maxLength) break;
    introduction.push(text);
    length += text.length + 2;
  }
  return introduction.length ? introduction.join("\n\n") : null;
}

// 有的 README 整篇没有小标题，不设上限就会把整篇都当成简介
const maxLength = 1_000;

/** 去掉代码、注释、图片，把 HTML 换成同样意思的 Markdown，再按空行切成段 */
function toParagraphs(markdown: string): string[] {
  const text = decodeEntities(
    markdown
      .replace(/\r\n?/gu, "\n")
      .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gmu, "\n")
      .replace(/<!--[\s\S]*?-->/gu, "")
      .replace(/<(img|source|video|picture|svg)\b[\s\S]*?(\/>|>)/giu, "")
      .replace(/<\/(video|picture|svg)>/giu, "")
      .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/giu, "[$1](#)")
      .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/giu, "\n\n# $1\n\n")
      .replace(/<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>/giu, "\n\n## $2\n\n")
      // 句子中间的强制换行只是换行，不是分段
      .replace(/<br\s*\/?>[ \t]*\n?/giu, "\n")
      .replace(
        /<\/?(p|div|hr|table|thead|tbody|tr|td|th|ul|ol|li|blockquote|details|summary|section|center)\b[^>]*>/giu,
        "\n\n"
      )
      .replace(/<[^>]+>/gu, "")
  )
    // 图片、带链接的图片（徽章）整个去掉
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, "")
    .replace(/\[\s*\]\([^)]*\)/gu, "")
    // 标题行单独成段，免得和下面的正文粘在一起
    .replace(/^(#{1,6}\s.*)$/gmu, "\n\n$1\n\n");
  return text
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function headingLevel(paragraph: string): number {
  const hashes = /^(#{1,6})\s/u.exec(paragraph);
  if (hashes?.[1]) return hashes[1].length;
  // 下面一行全是 = 或 - 的写法
  const underline = paragraph.split("\n")[1]?.trim();
  if (underline && /^=+$/u.test(underline)) return 1;
  if (underline && /^-+$/u.test(underline)) return 2;
  return 0;
}

/** 语言或平台切换（「中文 · English」）：几乎全是链接，链接外只剩一两个词 */
function isSwitcher(paragraph: string): boolean {
  if (!/\[[^\]]+\]\([^)]*\)/u.test(paragraph)) return false;
  const rest = stripEmphasis(
    paragraph.replace(/\[[^\]]*\]\([^)]*\)/gu, "")
  ).replace(/[\s·|/•,，、]+/gu, "");
  return rest.length <= 12;
}

/** 表格、分隔线、只写着「赞助商」一类的标签，这些不是正文 */
function isNotProse(paragraph: string): boolean {
  return (
    /^\|/u.test(paragraph) ||
    /^([-*_]\s*){3,}$/u.test(paragraph) ||
    // 一整行装饰线（━━━━、════ 这类）
    /^[\s━─═—–_~·•]+$/u.test(cleanText(paragraph)) ||
    /^(sponsors?|sponsored by|backers?|partners?|赞助商?|特别鸣谢|鸣谢|致谢)[:：]?$/iu.test(
      cleanText(paragraph)
    )
  );
}

/** 标题下面的小标题是副标题（「免费无广告的追剧资源指南」），除非它是「安装」「Features」这类栏目名 */
function isSubtitle(paragraph: string): boolean {
  const text = cleanText(paragraph.replace(/^#{1,6}\s+/u, ""))
    .replace(/[\s:：]+$/u, "")
    .toLowerCase();
  return Boolean(text) && !sectionNames.test(text);
}

const sectionNames =
  /^(简介|介绍|项目简介|概述|目录|安装|使用|用法|使用方法|快速开始|快速上手|功能|特性|主要功能|功能特性|截图|演示|文档|说明|更新日志|常见问题|许可证|致谢|introduction|intro|overview|about|table of contents|contents|toc|installation|install|getting started|quick ?start|usage|features|screenshots?|demo|documentation|docs|changelog|faq|license|credits)$/u;

/** 链接只留文字，去掉加粗、斜体、行内代码的记号和列表符号，段内换行接起来 */
function cleanText(paragraph: string): string {
  const lines = stripEmphasis(
    paragraph.replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
  )
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+\.)\s+/u, "").trim())
    .filter(Boolean);
  return lines.reduce(
    (joined, line) =>
      joined
        ? `${joined}${isCjk(joined.at(-1)) || isCjk(line[0]) ? "" : " "}${line}`
        : line,
    ""
  );
}

function stripEmphasis(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/gu, "$1")
    .replace(/__([^_]+)__/gu, "$1")
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?![\w*])/gu, "$1$2")
    .replace(/(^|[^\w])_([^_\s][^_]*)_(?![\w])/gu, "$1$2")
    .replace(/`([^`]*)`/gu, "$1");
}

// 中文、日文、韩文和全角标点前后接行时不加空格
function isCjk(character: string | undefined): boolean {
  return Boolean(character && /[　-〿぀-ヿ㐀-鿿가-힯＀-￯]/u.test(character));
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gu, " ")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, "&");
}
