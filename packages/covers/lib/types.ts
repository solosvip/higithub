// 封面包对外的数据长什么样、有哪些方法

/**
 * 封面：收藏卡片和详情页顶上那张 2:1 的图。
 * 来源按优先级：用户上传 > AI 生成 > 项目自带 > README 第一张图 > 仓库里第一张图；都没有时页面自己画星图
 * （兜底封面，不存图）。AI 图只在用户点了「重新生成封面」时才有，所以排在作者的图前面。
 * 存进来的图一律裁成 2:1、缩到 1280×640、压成 WebP（画质 0.8），和收藏数据放在同一个数据库文件里。
 * 其他模块只通过这里读写封面，不直接碰图片数据。
 */

export const coverSources = [
  "upload",
  "ai",
  "project",
  "readme",
  "repository",
] as const;

export type CoverSource = (typeof coverSources)[number];

export interface CoverInfo {
  collectionId: number;
  source: CoverSource;
  /** 图片内容的指纹，放进图片地址里：图一换地址就变，浏览器可以放心长期缓存 */
  version: string;
}

export class CoverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CoverError";
  }
}

/**
 * 封面任务：收藏入库后在后台给它找封面，一条收藏一条任务。
 * 先取项目自带封面，没有就取 README 第一张图，再没有就取仓库里第一张图；存到了记 saved，都没有记 no_cover；
 * 用户点了「重新生成封面」时排的任务让 AI 画。
 */
export type CoverTaskStatus =
  "waiting" | "processing" | "saved" | "no_cover" | "failed";

export interface CoverTask {
  collectionId: number;
  /** 收藏的主人：后台用他自己的 GitHub 授权去取封面 */
  userId: string;
  status: CoverTaskStatus;
  errorMessage: string | null;
  /** 已经查过项目没有自带封面：再排时不再去查，直接找 README 图片（每条收藏只查一次） */
  projectChecked: boolean;
  /** 用户点了「重新生成封面」：让 AI 画一张 */
  regenerate: boolean;
}

export interface CoverStore {
  /** 这些收藏现在各显示哪张图片封面；没有图片封面的不在结果里 */
  current(collectionIds: number[]): Map<number, CoverInfo>;
  /** 某条收藏现在显示的那张图片 */
  image(collectionId: number): { version: string; data: Uint8Array } | null;
  /** 存一张用户上传的封面；不是支持的图片或太大时抛出 CoverError */
  saveUpload(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 去掉上传的封面，回到下一优先级 */
  removeUpload(collectionId: number): void;
  /** 「我也收藏」：照搬朋友那条的封面，他自己上传的除外；一张都没搬到时返回 false */
  copy(fromCollectionId: number, toCollectionId: number): boolean;
  /** 收藏被删掉了：它的封面图片和封面任务一起清掉 */
  forget(collectionId: number): void;
  /** 存项目自带的封面（从 GitHub 下载来的原图），规格和上传的一样 */
  saveProject(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 存 README 里的第一张图当封面，规格和上传的一样 */
  saveReadmeImage(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 存仓库里的第一张图当封面（README 里没有能用的图时），规格和上传的一样 */
  saveRepositoryImage(
    collectionId: number,
    file: Uint8Array
  ): Promise<CoverInfo>;
  /** 存 AI 画的封面，规格和上传的一样；再画一张就替换掉上一张 */
  saveGenerated(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 去掉 AI 画的封面，换回原来的（作者的封面、README 图片或仓库里的图，都没有就是星图） */
  removeGenerated(collectionId: number): void;
  /** 这条收藏存着哪几种封面，按优先级排 */
  storedSources(collectionId: number): CoverSource[];
  /**
   * 给还没有封面的收藏排封面任务，返回排了几条。每条收藏只查一次：
   * 从没排过的排上，上次失败的（比如网络不通、主人登录过期）重排，
   * 已经有结果的（存到了、或确认两样都没有）不再排。
   */
  queueTasks(
    collections: Array<{ collectionId: number; userId: string }>
  ): number;
  /**
   * 用户点了「重新生成封面」：不管之前有没有结果，都排一条直接让 AI 画的任务；
   * 正在排队或正在画的不再多排一次，免得同时画两张、扣两次钱
   */
  queueRegenerate(collectionId: number, userId: string): void;
  /** 查过了，项目没有自带封面：这条收藏以后再排都不再去查 */
  rememberProjectChecked(collectionId: number): void;
  /** 领下一条等着的任务，新排的先做；没有了返回 null */
  claimNext(): CoverTask | null;
  /** 还有没有等着的任务 */
  hasWaiting(): boolean;
  /** 记下处理中的任务做完了：存到了封面，或自带封面、README 图片、仓库里的图都没有；不是处理中的不改 */
  markFinished(collectionId: number, outcome: "saved" | "no_cover"): void;
  markFailed(collectionId: number, errorMessage: string): void;
  getTask(collectionId: number): CoverTask | null;
  /** 这个人画封面用的提示词模板：改过就是他自己的，没改过是默认的 */
  promptTemplate(userId: string): string;
  hasCustomPromptTemplate(userId: string): boolean;
  /** 保存自己的提示词模板；少了 {项目名} 或 {项目介绍}、超过 4000 字时抛出 CoverError，原来的不变 */
  savePromptTemplate(userId: string, template: string): void;
  /** 改回默认的提示词 */
  resetPromptTemplate(userId: string): void;
  /** 网站启动时调用：上次领走还没做完的任务放回等待 */
  recoverInterrupted(): void;
  close(): void;
}
