// 收藏库对外的数据长什么样、有哪些方法
import type { RepositorySnapshot } from "../../github/index.ts";
import type { Organization, TagChoice } from "../../organizer/index.ts";
import type { PendingTag, PendingTagResult } from "./pending-tags.ts";
import type { UsageTag } from "./usage-tags.ts";

/**
 * 分类可选的颜色和图标。存的是名字不是色值：具体颜色由设计规范的令牌决定，
 * 改色板时全站跟着变；图标的画法在网页层。
 */
export const categoryColors = [
  "violet",
  "blue",
  "pink",
  "orange",
  "cyan",
  "emerald",
  "slate",
  "red",
  "amber",
  "indigo",
  "teal",
  "gray",
] as const;

export type CategoryColor = (typeof categoryColors)[number];

export const categoryIcons = [
  "sparkles",
  "code",
  "palette",
  "play",
  "chart",
  "bolt",
  "server",
  "shield",
  "book",
  "puzzle",
  "chat",
  "folder",
  "terminal",
  "globe",
  "image",
  "music",
] as const;

export type CategoryIcon = (typeof categoryIcons)[number];

export interface CategoryAppearance {
  color: CategoryColor;
  icon: CategoryIcon;
}

export interface Category extends CategoryAppearance {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
  enabled: boolean;
  /** 分类说明：用户写给整理 AI 看的几句话，说清什么样的项目放这里；没写是空字符串 */
  note: string;
}

export interface CategorySuggestion {
  id: number;
  name: string;
}

export interface CollectionDraft {
  id: string;
  repository: RepositorySnapshot;
  organization: Organization | null;
}

/** 用户手改过收藏里的哪几项：批量重新整理时这几项不动。只记在收藏上，AI 整理出来的结果里没有 */
export interface HandEdited {
  oneLine?: true;
  tags?: true;
}

export type CollectedOrganization = Organization & { handEdited?: HandEdited };

export interface Collection {
  id: number;
  repository: Omit<RepositorySnapshot, "readme">;
  organization: CollectedOrganization;
  category: Category;
  status: "active" | "archived";
  /** 这条收藏是从 Stars 同步来的，还是手动粘链接加的 */
  source: "stars" | "manual";
  collectedAt: string;
  /**
   * 点星时间：在 GitHub 上点星的时间，同步星标时顺带取。贴链接、「我也收藏」进来的
   * 没有（null），要按时间排时用收藏时间顶上。取消星标被归档后保留原来的值。
   */
  starredAt: string | null;
}

export const maxCollectionOneLineLength = 40;
export const maxUsageTagLength = 12;
export const maxTechTagLength = 20;

export type CollectionDetails = Pick<
  Organization,
  "oneLine" | "usageTags" | "techTags"
>;

export interface CollectionSearch {
  query?: string;
  categoryId?: string;
  language?: string;
  usageTags?: string[];
  techTags?: string[];
  /** starred：按点星时间从新到旧，没有点星时间的按收藏时间算 */
  sort: "recent" | "starred" | "stars" | "name";
  status?: "active" | "archived";
}

export interface User {
  id: string;
  githubId: number | null;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  isOwner: boolean;
  sharesCollections: boolean;
}

export interface RelatedCollection {
  collection: Collection;
  score: number;
  /** 为什么推荐它：命中的分类、标签或语言，直接显示给人看。 */
  reasons: string[];
}

/** 一位公开了收藏的朋友，和他收藏里浏览者还没有的那些 */
export interface FriendCollections {
  owner: Pick<User, "id" | "login" | "name" | "avatarUrl">;
  /** 他自己的分类：收藏里写的分类是他那边的 */
  categories: Category[];
  /** 他在用的收藏一共几个，含浏览者已经有的 */
  total: number;
  collections: Collection[];
}

/** 「我也收藏」的结果 */
export type CollectedFromFriend =
  /** 自己早就有这个项目（可能归档了），什么都没改 */
  | { placed: "already"; collection: Collection }
  /** matched：放进了同名的分类；other：没有同名的，先放在「其他」 */
  | {
      placed: "matched" | "other";
      collection: Collection;
      theirCategory: string;
    };

/** 单个用户的收藏空间。只能通过 CatalogStore.forUser 拿到，拿不到就查不了任何收藏数据。 */
export interface Catalog {
  listCategories(): Category[];
  createDraft(repository: RepositorySnapshot): CollectionDraft;
  getDraft(id: string): CollectionDraft | null;
  findDraftByRepositoryId(repositoryId: number): CollectionDraft | null;
  saveDraftOrganization(
    id: string,
    organization: Organization
  ): CollectionDraft;
  cancelDraft(id: string): void;
  confirmDraft(input: {
    id: string;
    categoryId: string;
    usageTags: string[];
    techTags: string[];
    /** 不传就是手动收藏；Stars 同步的后台导入传 "stars" */
    source?: "stars" | "manual" | undefined;
    /** Stars 同步带来的点星时间；不传就不写（已有收藏保留原来的） */
    starredAt?: string | null | undefined;
  }): Collection;
  findByRepositoryId(repositoryId: number): Collection | null;
  getCollection(id: number): Collection | null;
  listCollections(): Collection[];
  searchCollections(search: CollectionSearch): Collection[];
  /** 颜色、图标哪项没指定就自动配：颜色取本人用得最少的，图标用文件夹。 */
  addCategory(
    name: string,
    parentId?: string,
    appearance?: Partial<CategoryAppearance>
  ): Category;
  setCategoryAppearance(id: string, appearance: CategoryAppearance): Category;
  /** 写分类说明，最多 200 字；清空就是没有说明 */
  setCategoryNote(id: string, note: string): Category;
  renameCategory(id: string, name: string): Category;
  moveCategory(id: string, direction: "up" | "down"): void;
  disableCategory(id: string, migrateToId?: string): void;
  /** 重新启用已停用的分类；对已启用的分类重复调用安全幂等，子分类需父分类已启用。 */
  enableCategory(id: string): Category;
  /** 真删除。里面的收藏自动移到「其他」，不会丢；下面还有子分类时拒绝。 */
  deleteCategory(id: string): void;
  /** 把一条已保存的收藏换到另一个分类。 */
  setCollectionCategory(collectionId: number, categoryId: string): Collection;
  setCollectionDetails(collectionId: number, details: CollectionDetails): void;
  /**
   * 批量重新整理：换上 AI 新写的文字和标签。分类、封面、归档状态都不动，手改过的简介和标签也不动；
   * 表里没有的标签记成待收。只重挑标签时 organized 里只有标签那两项。
   */
  reorganizeCollection(
    collectionId: number,
    organized: Organization | TagChoice
  ): Collection;
  recordCategorySuggestion(name: string): CategorySuggestion;
  listCategorySuggestions(): CategorySuggestion[];
  adoptCategorySuggestion(id: number): Category;
  ignoreCategorySuggestion(id: number): void;
  setCollectionStatus(id: number, status: "active" | "archived"): void;
  /** 彻底删掉一条已归档的收藏和它的整理结果；在用的不能删（先归档） */
  deleteArchivedCollection(id: number): Collection;
  /** 标签表：按自己排的顺序，带每个标签在用的收藏里贴了几个 */
  listUsageTags(): UsageTag[];
  addUsageTag(name: string, note?: string): UsageTag;
  /** 改名：贴着它的收藏（含已归档的）一起换成新名字 */
  renameUsageTag(name: string, newName: string): void;
  setUsageTagNote(name: string, note: string): void;
  /** 把几个标签并成 into：贴着它们的收藏改贴 into，其余从表里拿掉；返回改了几条收藏 */
  mergeUsageTags(names: string[], into: string): number;
  /** 从表里删掉，贴着它的收藏一起去掉；返回改了几条收藏 */
  deleteUsageTag(name: string): number;
  /** 整理时 AI 想贴、表里没有的标签记成待收；表里已经有同一个时返回 null */
  recordPendingTag(name: string, collectionId: number): PendingTag | null;
  listPendingTags(): PendingTag[];
  /** 收进表：提过它的收藏自动贴上（仍不超过 4 个） */
  adoptPendingTag(id: number, name?: string): PendingTagResult;
  /** 并入已有标签：提过它的收藏贴上那个已有的 */
  mergePendingTag(id: number, into: string): PendingTagResult;
  discardPendingTag(id: number): void;
  /**
   * 同步 Stars 用：来自 Stars 的活跃收藏里，不在当前星标列表里的自动归档，返回被归档的那些。
   * 手动收藏一概不动；重新加星也不会自动恢复——归档列表随时可以手动恢复。
   * 手动恢复过的也不动，直到它重新出现在星标列表里（那以后再取消星标照旧归档）。
   */
  archiveUnstarred(starredRepositoryIds: number[]): Collection[];
  /**
   * 拿到完整的星标列表后，把点星时间写进对得上的收藏（不论来源和是否归档），
   * 返回改了几条；别的数据都不动。写过一次就算这个人的老收藏补齐过了。
   */
  recordStarredTimes(
    starred: Array<{ id: number; starredAt: string | null }>
  ): number;
  /** 这个人有来自 Stars 的收藏、而且还没补过点星时间（升级前收的老收藏） */
  needsStarredTimes(): boolean;
  /** 和这条收藏最像的其他收藏，按标签重合度打分，没有相关项就返回空数组。 */
  listRelated(collectionId: number, limit?: number): RelatedCollection[];
  exportData(): {
    categories: Category[];
    collections: Collection[];
    categorySuggestions: Array<{ id: number; name: string; status: string }>;
    usageTags: UsageTag[];
    pendingTags: PendingTag[];
  };
}

export type UserResolution =
  | { status: "ok"; user: User; created: boolean }
  | { status: "registration_closed" }
  /** 部署时指定了站主账号，而站主本人还没登录过：别的账号先到也进不来 */
  | { status: "awaiting_owner" };

export interface CatalogStore {
  close(): void;
  isHealthy(): boolean;
  /**
   * 按 GitHub 身份找人；找不到时按注册开关决定是新建用户还是拒绝。
   * 全站还没有任何用户时，第一个进来的人是站主：指定了站主账号就只认这个账号，
   * 没指定就谁先到算谁的。
   */
  resolveUser(input: {
    githubId: number;
    login: string;
    name: string | null;
    avatarUrl: string | null;
  }): UserResolution;
  getUser(id: string): User | null;
  listUsers(): User[];
  setSharesCollections(userId: string, shares: boolean): void;
  isRegistrationOpen(): boolean;
  setRegistrationOpen(open: boolean): void;
  forUser(userId: string): Catalog;
  /** 这条收藏这个人能不能看：自己的都能看；别人的只有对方开了分享、而且没归档时能看。 */
  canViewCollection(viewerUserId: string, collectionId: number): boolean;
  /** 公开了收藏的朋友，每人一份；浏览者收藏过的（含归档）不在里面 */
  listSharedCollections(viewerUserId: string): FriendCollections[];
  /**
   * 「我也收藏」：把朋友的整理结果照搬成自己的一份，不调用 AI，之后双方互不影响。
   * 看不到这条收藏（对方不公开了、归档了）时返回 null；没地方放时抛出中文原因。
   */
  collectShared(
    viewerUserId: string,
    collectionId: number
  ): CollectedFromFriend | null;
  /** 全站每条收藏（含归档）的编号和主人，给后台补排任务用 */
  listCollectionOwners(): Array<{ collectionId: number; userId: string }>;
}
