/**
 * 仓库里第一张图：README 里挑不出能用的图时，从仓库的文件列表里找一张当封面。不调用 AI。
 *
 * 只在常放截图的文件夹里找（screenshots、docs、assets、images、examples 这类），仓库根目录只认名字带截图、预览、演示意思的；
 * 跳过 svg 和 ico、路径里带 logo / icon / badge 的、赞助商和二维码这类不是项目本身的图，
 * 以及源码、测试、依赖目录里的界面素材。小于 10KB 的当作小图标跳过（门槛按真实收藏调过：
 * 小于这个的几乎都是按钮、平台图标和表情，截图和演示图都在它之上），超过 10MB 的下载不了也跳过。
 *
 * 排序：名字（文件名或所在文件夹）带截图、预览、演示意思的先 → 文件夹优先级 → 离仓库根近的先 → 路径按字母。
 */

export interface RepositoryFile {
  path: string;
  /** 文件大小（字节）；GitHub 文件列表里的 size */
  size: number;
}

/** 比这小的图当作小图标 */
export const minRepositoryImageBytes = 10 * 1024;
// 和封面上传、README 图片的下载上限一样
const maxRepositoryImageBytes = 10 * 1024 * 1024;

const imageExtension = /\.(png|jpe?g|gif|webp|avif)$/u;
// 这些文件夹里的图多是代码要用的素材、测试样本或依赖带进来的，不是给人看的项目截图
const skippedFolder =
  /^(node_modules|vendor|third[-_]?party|tests?|__tests__|fixtures?|testdata|test[-_]data|__snapshots__|snapshots|\.git|locales?|i18n|emojis?|sprites?|fonts?|src|js|css|res|mipmap.*|drawable.*|faces?)$/u;
// 路径里带这些的：图标、徽章、头像、应用图标、赞助商、二维码、打赏图
const notACover =
  /(logo|icon|badge|favicon|avatar|emoji|android-chrome|apple-touch|mstile|launcher|qrcode|erweima|star-history|(^|[/_. -])(sponsors?|partners?|backers?|donate|donation|contributors?|qr|wechat|weixin|wx|alipay|reward|pwa)([/_. -]|$))/u;
// 截图、预览、演示的意思
const showsTheProject =
  /(screen[-_ ]?shots?|screencaps?|preview|demo|showcase|截图|预览|演示)/u;
const folderRanks: RegExp[] = [
  /^(screen[-_ ]?shots?|screencaps?|previews?|demos?|showcase|gallery|截图|预览|演示)$/u,
  /^(docs?|documentation|readme|\.github|wiki|website|site)$/u,
  /^(assets?|images?|imgs?|media|pics?|pictures|static|resources?|public|screens|examples?)$/u,
];

/** 文件列表 → 能当封面的图片路径，按上面的顺序排好 */
export function repositoryImagePaths(files: RepositoryFile[]): string[] {
  const ranked: Array<{ key: Array<number | string>; path: string }> = [];
  for (const { path, size } of files) {
    const lower = path.toLowerCase();
    if (!imageExtension.test(lower)) continue;
    if (size < minRepositoryImageBytes || size > maxRepositoryImageBytes) {
      continue;
    }
    const segments = lower.split("/");
    const folders = segments.slice(0, -1);
    const name = segments.at(-1) ?? "";
    if (folders.some((folder) => skippedFolder.test(folder))) continue;
    if (notACover.test(lower)) continue;
    const rankOf = (folder: string) =>
      folderRanks.findIndex((pattern) => pattern.test(folder));
    const ranks = folders.map(rankOf).filter((rank) => rank >= 0);
    const hinted = showsTheProject.test(name) || ranks.includes(0) ? 0 : 1;
    // 仓库根目录的图只认名字带截图、预览、演示意思的
    const folderRank = ranks.length
      ? Math.min(...ranks)
      : folders.length === 0 && hinted === 0
        ? folderRanks.length
        : -1;
    if (folderRank < 0) continue;
    ranked.push({ key: [hinted, folderRank, folders.length, path], path });
  }
  return ranked
    .sort((left, right) => compareKeys(left.key, right.key))
    .map((item) => item.path);
}

function compareKeys(
  left: Array<number | string>,
  right: Array<number | string>
): number {
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? "";
    const b = right[index] ?? "";
    if (a === b) continue;
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a) < String(b) ? -1 : 1;
  }
  return 0;
}
