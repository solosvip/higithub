/**
 * 把 GitHub 渲染好的 README 改成能直接放进别的网站的样子。
 *
 * 做法是白名单：把 HTML 拆成一个个标签，只留名单里的标签和属性，重新拼出来；
 * 名单外的标签去掉（脚本、样式、内嵌图标一类连里面的内容一起去掉），落单的尖括号转成文字。
 * 地址先解析成完整地址，再只放行 https、http、mailto（图片另外放行 data:image）；
 * 视频留着，但一律带播放控件、不自动播放；
 * 相对地址补成仓库里的绝对地址，外部链接新窗口打开，页内跳转对上 GitHub 加了前缀的标题编号。
 * 正文文字原样保留，不做任何改动。
 */
export function prepareReadmeHtml(
  html: string,
  repository: { owner: string; name: string }
): string {
  const path = `${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
  const bases = {
    link: `https://github.com/${path}/blob/HEAD/`,
    file: `https://raw.githubusercontent.com/${path}/HEAD/`,
  };
  let output = "";
  let last = 0;
  // 正在跳过某个标签的内容（比如 <script> 里面），直到它的结束标签
  let skipping: string | null = null;
  for (const match of html.matchAll(tagPattern)) {
    const [whole, closing, rawName, attributes = ""] = match;
    const text = html.slice(last, match.index);
    last = match.index + whole.length;
    if (skipping) {
      if (closing && rawName?.toLowerCase() === skipping) skipping = null;
      continue;
    }
    output += escapeText(text);
    // 注释不要
    if (!rawName) continue;
    const name = rawName.toLowerCase();
    if (droppedWithContent.has(name)) {
      if (!closing && !whole.endsWith("/>")) skipping = name;
      continue;
    }
    if (!(name in allowedTags)) continue;
    if (closing) {
      if (!voidTags.has(name)) output += `</${name}>`;
      continue;
    }
    output += `<${name}${renderAttributes(name, attributes, bases)}>`;
  }
  if (!skipping) output += escapeText(html.slice(last));
  return output;
}

// 一个标签或一段注释。属性之间的 / 跟浏览器一样当空白
const tagPattern =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[\s/]*[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`]+))?)*)[\s/]*>/gu;
const attributePattern =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/gu;

const droppedWithContent = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "noscript",
  "template",
  "svg",
  "math",
  "textarea",
  "select",
  "title",
]);

// 能留下的标签，以及每个标签自己能留的属性；所有标签都能留 commonAttributes
const commonAttributes = ["align", "title", "aria-label", "lang", "dir"];
const allowedTags: Record<string, string[]> = {
  a: ["href", "id", "name"],
  img: ["src", "alt", "width", "height"],
  ol: ["start", "type"],
  th: ["colspan", "rowspan", "scope"],
  td: ["colspan", "rowspan"],
  details: ["open"],
  video: ["src", "poster", "muted", "loop", "playsinline", "width", "height"],
  source: ["src", "type"],
  ...Object.fromEntries(
    [
      "p",
      "div",
      "span",
      "article",
      "section",
      "br",
      "hr",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "b",
      "strong",
      "i",
      "em",
      "u",
      "s",
      "del",
      "ins",
      "strike",
      "mark",
      "small",
      "sub",
      "sup",
      "kbd",
      "code",
      "pre",
      "samp",
      "var",
      "tt",
      "q",
      "abbr",
      "cite",
      "blockquote",
      "ul",
      "li",
      "dl",
      "dt",
      "dd",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "caption",
      "summary",
      "figure",
      "figcaption",
      "picture",
    ].map((tag) => [tag, []])
  ),
};
const voidTags = new Set(["br", "hr", "img", "source"]);
// 只写名字、不带值的属性
const booleanAttributes = new Set(["open", "muted", "loop", "playsinline"]);

function renderAttributes(
  tag: string,
  attributes: string,
  bases: { link: string; file: string }
): string {
  const allowed = new Set([...(allowedTags[tag] ?? []), ...commonAttributes]);
  const parts: string[] = [];
  let href: string | null = null;
  for (const match of attributes.matchAll(attributePattern)) {
    const name = (match[1] ?? "").toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (!allowed.has(name)) continue;
    if (name === "href") {
      href = resolveLink(value, bases.link);
      if (href) parts.push(`href="${href}"`);
    } else if (name === "src" || name === "poster") {
      const src =
        tag === "img" || name === "poster"
          ? resolveImage(value, bases.file)
          : resolveAddress(value.trim(), bases.file, ["https:", "http:"]);
      if (src) parts.push(`${name}="${src}"`);
    } else if (name === "id" || name === "name") {
      // 只留 GitHub 给标题加的编号（都带 user-content- 前缀），免得和本站页面上的编号撞上
      if (value.startsWith("user-content-")) {
        parts.push(`${name}="${escapeAttribute(value)}"`);
      }
    } else if (booleanAttributes.has(name)) {
      parts.push(name);
    } else {
      parts.push(`${name}="${escapeAttribute(value)}"`);
    }
  }
  if (tag === "a" && href && !href.startsWith("#")) {
    parts.push('target="_blank" rel="noopener noreferrer"');
  }
  // 视频要自己点才放，先只取开头一点信息，不整段下载
  if (tag === "video") parts.push('controls preload="metadata"');
  return parts.length ? ` ${parts.join(" ")}` : "";
}

function resolveLink(value: string, base: string): string | null {
  const trimmed = value.trim();
  if (trimmed.startsWith("#")) {
    const hash = new URL(trimmed, base).hash.slice(1);
    return hash.startsWith("user-content-") || !hash
      ? `#${hash}`
      : `#user-content-${hash}`;
  }
  return resolveAddress(trimmed, base, ["https:", "http:", "mailto:"]);
}

function resolveImage(value: string, base: string): string | null {
  const trimmed = value.trim();
  if (/^data:image\//iu.test(trimmed)) {
    return resolveAddress(trimmed, base, ["data:"]);
  }
  return resolveAddress(trimmed, base, ["https:", "http:"]);
}

// 解析成完整地址后再看协议：控制字符、制表符这类混进来的写法也逃不过
function resolveAddress(
  value: string,
  base: string,
  protocols: string[]
): string | null {
  // README 里以单个 / 开头指的是仓库根目录，不是 github.com 根目录
  const relative =
    value.startsWith("/") && !value.startsWith("//")
      ? value.replace(/^\/+/u, "")
      : value;
  try {
    const url = new URL(relative, base);
    return protocols.includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function escapeText(text: string): string {
  return text.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeAttribute(value: string): string {
  return value.replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}
