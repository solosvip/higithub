// 网站的启动选项，和运行期间一直开着、各处共用的服务
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  type AuthenticationOptions,
  openAuthentication,
} from "../../auth/index.ts";
import { openBackupManager } from "../../backups/index.ts";
import type {
  Catalog,
  CatalogStore,
  CollectionDraft,
} from "../../catalog/index.ts";
import type {
  CoverStore,
  ImageGenerator,
  ImageGeneratorConfiguration,
} from "../../covers/index.ts";
import type { RepositoryReader } from "../../github/index.ts";
import type { ImportQueue } from "../../imports/index.ts";
import type { RepositoryOrganizer } from "../../organizer/index.ts";
import type { ReorganizeQueue } from "../../reorganize/index.ts";
import type {
  Embedder,
  EmbedderConfiguration,
  VectorStore,
} from "../../vectors/index.ts";
import type { CoverTestRunner } from "./cover-test.ts";
import type { StarCheck } from "./home-sync.ts";
import type { QueryVectors } from "./similar-routes.ts";

export interface WebServerOptions {
  databasePath: string;
  backupDirectory: string;
  backupTimeZone?: string;
  aiModelName?: string;
  baseUrl?: string;
  /** 换网址后留着的旧域名：用它们访问的，整页跳到 baseUrl 上的同一页 */
  redirectHosts?: string[];
  authentication: Omit<AuthenticationOptions, "databasePath">;
  repositories: RepositoryReader;
  organizer?: RepositoryOrganizer;
  /** 按某人的生图配置拿到生图接口；测试里换成假的，不联网、不花钱 */
  imageGeneratorFor?: (
    configuration: ImageGeneratorConfiguration
  ) => ImageGenerator;
  /** AI 画封面偶发失败后隔多久再试，测试里设得很短 */
  coverRetryDelayMs?: number;
  /** 按某人的向量配置拿到向量接口；测试里换成假的，不联网、不花钱 */
  embedderFor?: (configuration: EmbedderConfiguration) => Embedder;
  /** 向量接口偶发失败后隔多久再试，测试里设得很短 */
  vectorRetryDelayMs?: number;
  /** 打开首页看过一次新星标后，多久以内不再去读 GitHub；测试里设成 0 */
  starCheckTtlMs?: number;
}

/** 后台整理要知道这份草稿是谁的：用谁的 AI 配置、写进谁的收藏空间。 */
export interface DraftOwner {
  accountId: string;
  catalog: Catalog;
}

export interface PreviewCoordinator {
  running(draftId: string): boolean;
  takeError(draftId: string): string | undefined;
  start(draft: CollectionDraft, owner: DraftOwner, force?: boolean): void;
}

/** 网站运行期间一直开着、每个请求都可能用到的东西 */
export interface Services {
  authentication: ReturnType<typeof openAuthentication>;
  store: CatalogStore;
  importQueue: ImportQueue;
  reorganizeQueue: ReorganizeQueue;
  backupManager: ReturnType<typeof openBackupManager>;
  runImportWorker: () => void;
  runReorganizeWorker: () => void;
  queueCover: (collectionId: number, userId: string) => void;
  queueMissingCovers: (userId?: string) => void;
  /** 给这个人（不传就是所有人）补老收藏的点星时间 */
  backfillStarredTimes: (userId?: string) => void;
  runCoverWorker: () => void;
  previews: PreviewCoordinator;
  covers: CoverStore;
  coverTests: CoverTestRunner;
  starCheck: StarCheck;
  vectors: VectorStore;
  embedderFor: (configuration: EmbedderConfiguration) => Embedder;
  queryVectors: QueryVectors;
  /** 这些收藏要（重新）算向量；没填向量接口的人什么都不发生 */
  queueVectors: (userId: string, collectionIds: number[]) => void;
  /** 接口又能用了：之前停着的接着算 */
  resumeVectors: (userId: string) => void;
}

/** 每个请求一进来就有的东西：请求、回应、网址，和网站一直开着的服务 */
export interface RequestBasics extends Services {
  request: IncomingMessage;
  response: ServerResponse;
  options: WebServerOptions;
  requestUrl: URL;
  pathname: string;
  redirectUri: string;
  secureCookie: boolean;
}
