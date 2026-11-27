/**
 * README 里的图片地址，按出现的先后排好，给「README 第一张图当封面」用。
 * 跳过代码块里的图、徽章（Stars 数、版本号、构建状态那种小标签）、svg（多是图标和图表）、
 * 写明宽或高不到 100 的小图标，以及赞助商墙、贡献者墙、二维码这类不是项目本身的图；相对地址补成仓库里的原图地址，GitHub 上的文件页地址换成原图地址。
 */
export function readmeImageUrls(
  markdown: string,
  repository: { owner: string; name: string }
): string[] {
  const text = markdown
    .replace(/\r\n?/gu, "\n")
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gmu, "")
    .replace(/<!--[\s\S]*?-->/gu, "");
  const found: Array<{ index: number; src: string }> = [];
  for (const match of text.matchAll(
    /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/gu
  )) {
    if (match[1]) found.push({ index: match.index, src: match[1] });
  }
  for (const match of text.matchAll(/<img\b[^>]*>/giu)) {
    const tag = match[0];
    const src = /\bsrc\s*=\s*["']([^"']+)["']/iu.exec(tag)?.[1];
    // 写成百分比的（width="80%"）多是居中的大图，不算小图标
    const tiny = [
      /\bwidth\s*=\s*["']?([^"'\s>]+)/iu,
      /\bheight\s*=\s*["']?([^"'\s>]+)/iu,
    ]
      .map((pattern) => pattern.exec(tag)?.[1] ?? "")
      .some((size) => !size.endsWith("%") && Number.parseInt(size, 10) < 100);
    if (src && !tiny) found.push({ index: match.index, src });
  }
  return found
    .sort((left, right) => left.index - right.index)
    .map((item) => resolveImageUrl(item.src, repository))
    .filter((url): url is string => url !== null && !isBadgeOrVector(url));
}

// 只用来显示徽章、计数、图表的网站
const badgeHosts = new Set([
  "img.shields.io",
  "shields.io",
  "badgen.net",
  "badge.fury.io",
  "travis-ci.org",
  "travis-ci.com",
  "circleci.com",
  "codecov.io",
  "coveralls.io",
  "api.star-history.com",
  "starchart.cc",
  "app.fossa.com",
  "snyk.io",
  "sonarcloud.io",
  "komarev.com",
  "hits.seeyoufarm.com",
  "visitor-badge.laobi.icu",
  "api.netlify.com",
  "deepwiki.com",
  "licensebuttons.net",
  "readme-typing-svg.demolab.com",
  "readme-typing-svg.herokuapp.com",
  "github-readme-stats.vercel.app",
  "contrib.rocks",
  "opencollective.com",
  "trendshift.io",
  "api.producthunt.com",
]);

// 文件路径里带这些词的，多是赞助商、贡献者、二维码、打赏图，不是项目本身
const notTheProject =
  /(^|[/_.-])(sponsors?|partners?|backers?|donate|donation|contributors?|qrcode|qr|wechat|weixin|wx|alipay|reward)([/_.-]|$)/u;

function isBadgeOrVector(url: string): boolean {
  const { hostname, pathname } = new URL(url);
  const path = pathname.toLowerCase();
  return (
    badgeHosts.has(hostname) ||
    hostname.includes("star-history") ||
    path.endsWith(".svg") ||
    /\/badges?(\/|\.|$)/u.test(path) ||
    notTheProject.test(path)
  );
}

function resolveImageUrl(
  src: string,
  repository: { owner: string; name: string }
): string | null {
  const value = src.trim();
  if (!value || value.startsWith("data:")) return null;
  const base = `https://raw.githubusercontent.com/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/HEAD/`;
  // README 里以单个 / 开头指的是仓库根目录
  const relative = /^\/(?!\/)/u.test(value)
    ? value.replace(/^\/+/u, "")
    : value;
  if (!URL.canParse(relative, base)) return null;
  const url = new URL(relative, base);
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:" || isPrivateHost(url.hostname)) return null;
  // github.com/作者/仓库/blob/分支/路径 是文件页，换成原图地址
  const file = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/u.exec(url.pathname);
  if (url.hostname === "github.com" && file) {
    return `https://raw.githubusercontent.com/${file[1]}/${file[2]}/${file[3]}`;
  }
  return url.href;
}

/**
 * README 属于外部输入，图片不能指向部署环境的内网服务。
 * 拒绝直接 IP、本机和局域网名称，避免图片读取被用于访问内部设备。
 */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/gu, "")
    .replace(/\.$/u, "");
  return (
    !host.includes(".") ||
    /^[\d.]+$/u.test(host) ||
    host.includes(":") ||
    host === "localhost" ||
    /\.(local|lan|internal|home|localhost)$/u.test(host) ||
    // 这几家会把名字里写的 IP 原样解析回去，等于直接写 IP
    /(^|\.)(nip\.io|sslip\.io|xip\.io)$/u.test(host)
  );
}
