// 网站后台：打开各个库、开着后台任务，把每个请求交给管那个地址的一组
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
  createServer,
} from "node:http";

import { openAuthentication } from "../../auth/index.ts";
import { openBackupManager } from "../../backups/index.ts";
import { openCatalog } from "../../catalog/index.ts";
import {
  type ImageGeneratorConfiguration,
  createImageGenerator,
  openCovers,
} from "../../covers/index.ts";
import { openImportQueue } from "../../imports/index.ts";
import { OrganizerError } from "../../organizer/index.ts";
import { openReorganizeQueue } from "../../reorganize/index.ts";
import { createEmbedder, openVectors } from "../../vectors/index.ts";
import { assetRoutes } from "./asset-routes.ts";
import { collectionRoutes } from "./collection-routes.ts";
import { coverRoutes } from "./cover-routes.ts";
import { createCoverTestRunner } from "./cover-test.ts";
import { type CoverOwner, createCoverWorker } from "./cover-worker.ts";
import { draftRoutes } from "./draft-routes.ts";
import { createStarCheck } from "./home-sync.ts";
import {
  getBaseUrl,
  isTrustedWriteRequest,
  sendHtml,
  sendJson,
  setSecurityHeaders,
} from "./http.ts";
import { importRoutes } from "./import-routes.ts";
import {
  dropUnstarredPlaceholders,
  processImportQueue,
} from "./import-worker.ts";
import { interfaceRoutes } from "./interface-routes.ts";
import { labelRoutes } from "./label-routes.ts";
import { loginRoutes } from "./login-routes.ts";
import { organizeRepository } from "./organize.ts";
import { friendRoutes } from "./friend-routes.ts";
import { pageRoutes } from "./page-routes.ts";
import { renderStatusPage } from "./page-shell.ts";
import { reorganizeRoutes } from "./reorganize-routes.ts";
import { processReorganizeQueue } from "./reorganize-worker.ts";
import { createRequestContext } from "./request-context.ts";
import type {
  DraftOwner,
  PreviewCoordinator,
  RequestBasics,
  Services,
  WebServerOptions,
} from "./services.ts";
import { settingsRoutes } from "./settings-routes.ts";
import { createQueryVectors, similarRoutes } from "./similar-routes.ts";
import { createStarredTimesBackfill } from "./starred-times.ts";
import { vectorRoutes } from "./vector-routes.ts";
import { createVectorWorker } from "./vector-worker.ts";

export function createWebServer(options: WebServerOptions): Server {
  const store = openCatalog(options.databasePath, {
    ownerLogin: options.authentication.allowedLogin,
    backupDirectory: options.backupDirectory,
  });
  // 封面表要在第一次备份前建好，备份检查会要它
  const covers = openCovers(options.databasePath);
  covers.recoverInterrupted();
  const vectors = openVectors(options.databasePath);
  const backupManager = openBackupManager({
    databasePath: options.databasePath,
    backupDirectory: options.backupDirectory,
    timeZone: options.backupTimeZone ?? "UTC",
  });
  const importQueue = openImportQueue(options.databasePath);
  importQueue.recoverInterrupted();
  const reorganizeQueue = openReorganizeQueue(options.databasePath);
  reorganizeQueue.recoverInterrupted();
  const authentication = openAuthentication({
    ...options.authentication,
    databasePath: options.databasePath,
    authorizeLogin: (githubUser) =>
      store.resolveUser({
        githubId: githubUser.id,
        login: githubUser.login,
        name: githubUser.name,
        avatarUrl: githubUser.avatarUrl,
      }).status === "ok",
  });
  const previewJobs = new Map<string, Promise<void>>();
  const previewErrors = new Map<string, string>();
  const previews: PreviewCoordinator = {
    running: (draftId) => previewJobs.has(draftId),
    takeError(draftId) {
      const message = previewErrors.get(draftId);
      previewErrors.delete(draftId);
      return message;
    },
    start(draft, owner, force = false) {
      if (previewJobs.has(draft.id)) return;
      if (draft.organization && !force) return;
      previewErrors.delete(draft.id);
      const job = (async () => {
        const organization = await organizeRepository(
          { ...owner, options, authentication },
          draft.repository
        );
        owner.catalog.saveDraftOrganization(draft.id, organization);
      })()
        .catch((error: unknown) => {
          previewErrors.set(
            draft.id,
            error instanceof OrganizerError
              ? error.message
              : "AI 整理失败，请稍后重试"
          );
        })
        .finally(() => previewJobs.delete(draft.id));
      previewJobs.set(draft.id, job);
    },
  };
  /**
   * 后台任务（导入、封面）用任务主人自己的收藏空间、GitHub 令牌和 AI 配置。
   * 单人版留下的历史导入任务没有归属人，仍然算站主的。
   */
  const resolveOwner = (
    userId: string | null
  ): (DraftOwner & { accessToken: string }) | null => {
    const account = userId
      ? store.getUser(userId)
      : (store.listUsers().find((candidate) => candidate.isOwner) ?? null);
    if (!account?.githubId) return null;
    const session = authentication.getServiceUser(account.githubId);
    if (!session) return null;
    return {
      accountId: account.id,
      catalog: store.forUser(account.id),
      accessToken: session.accessToken,
    };
  };
  let stopped = false;
  // 几个后台：导入、重新整理、封面、补点星时间、算向量。网站关闭时等它们都停下再关数据库
  let importWork: Promise<void> | null = null;
  let reorganizeWork: Promise<void> | null = null;
  let storesClosed = false;
  const closeStoresWhenIdle = (): void => {
    if (
      !stopped ||
      importWork ||
      reorganizeWork ||
      coverWorker.running ||
      starredTimes.running ||
      vectorWorker.running ||
      storesClosed
    ) {
      return;
    }
    storesClosed = true;
    authentication.close();
    store.close();
    importQueue.close();
    reorganizeQueue.close();
    covers.close();
    vectors.close();
  };
  const imageGeneratorFor =
    options.imageGeneratorFor ??
    ((configuration: ImageGeneratorConfiguration) =>
      createImageGenerator(configuration));
  // 封面任务的主人：收藏空间、GitHub 授权（登录过期时没有）、生图配置（没配时没有）
  const coverOwnerOf = (userId: string): CoverOwner | null => {
    const account = store.getUser(userId);
    if (!account) return null;
    const session = account.githubId
      ? authentication.getServiceUser(account.githubId)
      : null;
    return {
      userId,
      catalog: store.forUser(userId),
      accessToken: session?.accessToken ?? null,
      imageConfiguration: authentication.getImageConfiguration(userId),
    };
  };
  const coverWorker = createCoverWorker(
    {
      covers,
      repositories: options.repositories,
      ownerOf: coverOwnerOf,
      imageGeneratorFor,
      retryDelayMs: options.coverRetryDelayMs ?? 10_000,
      shouldStop: () => stopped,
    },
    () => closeStoresWhenIdle()
  );
  const runCoverWorker = (): void => coverWorker.kick();
  // 升级前收的老收藏补点星时间：只读 GitHub 星标列表，不调用 AI
  const starredTimes = createStarredTimesBackfill(
    {
      repositories: options.repositories,
      ownerOf: (userId) => {
        const account = store.getUser(userId);
        if (!account) return null;
        const session = account.githubId
          ? authentication.getServiceUser(account.githubId)
          : null;
        return {
          catalog: store.forUser(userId),
          accessToken: session?.accessToken ?? null,
        };
      },
      shouldStop: () => stopped,
    },
    () => closeStoresWhenIdle()
  );
  const backfillStarredTimes = (userId?: string): void =>
    starredTimes.kick(
      userId ? [userId] : store.listUsers().map((account) => account.id)
    );
  const embedderFor = options.embedderFor ?? createEmbedder;
  const vectorWorker = createVectorWorker(
    {
      vectors,
      configurationOf: (userId) =>
        authentication.getVectorConfiguration(userId),
      collectionsOf: (userId) => [
        ...store.forUser(userId).listCollections(),
        ...store
          .listSharedCollections(userId)
          .flatMap(({ collections }) => collections),
      ],
      embedderFor,
      retryDelayMs: options.vectorRetryDelayMs ?? 10_000,
      shouldStop: () => stopped,
    },
    () => closeStoresWhenIdle()
  );
  const queueVectors = (userId: string, collectionIds: number[]): void => {
    if (!collectionIds.length || !authentication.getVectorConfiguration(userId))
      return;
    vectors.queue(userId, collectionIds);
    vectorWorker.kick();
  };
  const resumeVectors = (userId: string): void => {
    vectors.resume(userId);
    vectorWorker.kick();
  };
  // 收藏入库后给它排封面任务，马上开始找；重新整理的老收藏已经查过，不会再排
  const queueCover = (collectionId: number, userId: string): void => {
    covers.queueTasks([{ collectionId, userId }]);
    runCoverWorker();
  };
  // 给还没有封面的收藏排任务（不传人就是所有人）：没排过的排上、上次失败的重排
  const queueMissingCovers = (userId?: string): void => {
    covers.queueTasks(
      store
        .listCollectionOwners()
        .filter((item) => !userId || item.userId === userId)
    );
    runCoverWorker();
  };
  const runImportWorker = (): void => {
    if (importWork || stopped) return;
    importWork = processImportQueue(
      importQueue,
      authentication,
      resolveOwner,
      options,
      (collectionId, userId) => {
        queueCover(collectionId, userId);
        queueVectors(userId, [collectionId]);
      },
      () => stopped
    ).finally(() => {
      importWork = null;
      closeStoresWhenIdle();
    });
  };
  const runReorganizeWorker = (): void => {
    if (reorganizeWork || stopped) return;
    reorganizeWork = processReorganizeQueue(
      reorganizeQueue,
      authentication,
      resolveOwner,
      options,
      queueVectors,
      () => stopped
    ).finally(() => {
      reorganizeWork = null;
      closeStoresWhenIdle();
    });
  };
  const starCheck = createStarCheck(
    options.repositories,
    options.starCheckTtlMs,
    (userId, starred) => dropUnstarredPlaceholders(importQueue, userId, starred)
  );
  const coverTests = createCoverTestRunner(
    options.imageGeneratorFor ??
      ((configuration) => createImageGenerator(configuration))
  );
  const queryVectors = createQueryVectors(embedderFor, (userId) => {
    if (vectors.pauseReason(userId) !== null) resumeVectors(userId);
  });
  const server = createServer((request, response) => {
    void handleRequest(request, response, options, {
      authentication,
      store,
      importQueue,
      reorganizeQueue,
      backupManager,
      runImportWorker,
      runReorganizeWorker,
      queueCover,
      queueMissingCovers,
      backfillStarredTimes,
      runCoverWorker,
      previews,
      covers,
      coverTests,
      starCheck,
      vectors,
      embedderFor,
      queryVectors,
      queueVectors,
      resumeVectors,
    }).catch(() => {
      if (!response.headersSent) {
        setSecurityHeaders(response);
        response.writeHead(500, {
          "content-type": "text/html; charset=utf-8",
        });
      }
      response.end(renderStatusPage("页面暂时不可用", "请稍后重试。"));
    });
  });

  const backupTimer = setInterval(
    () => void backupManager.runDailyBackup(),
    6 * 60 * 60 * 1_000
  );
  backupTimer.unref();
  server.on("listening", () => {
    runImportWorker();
    runReorganizeWorker();
    vectorWorker.kick();
    // 还没有封面的收藏（比如封面功能上线前收的）在启动时补上
    queueMissingCovers();
    // 升级前收的老收藏没有点星时间，有 GitHub 授权的人在启动时补上
    backfillStarredTimes();
    void backupManager.runDailyBackup();
  });
  server.once("close", () => {
    clearInterval(backupTimer);
    stopped = true;
    closeStoresWhenIdle();
  });
  return server;
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: WebServerOptions,
  services: Services
): Promise<void> {
  const { store } = services;
  const requestUrl = new URL(request.url ?? "/", "http://hotgithub.local");
  const pathname = requestUrl.pathname;
  const baseUrl = getBaseUrl(request, options.baseUrl);
  const redirectUri = new URL("/auth/github/callback", baseUrl).toString();
  const secureCookie = baseUrl.protocol === "https:";

  setSecurityHeaders(response);

  // 用旧网址访问的（书签、朋友手里的旧链接），跳到新网址的同一页；
  // 只换路径和参数、网址固定用 baseUrl，借路径跳不到别的网站
  const requestHost = request.headers.host?.toLowerCase().replace(/:\d+$/u, "");
  if (
    options.baseUrl &&
    requestHost &&
    options.redirectHosts?.includes(requestHost)
  ) {
    const target = new URL(options.baseUrl);
    target.pathname = pathname;
    target.search = requestUrl.search;
    response.writeHead(301, { location: target.toString() });
    response.end();
    return;
  }

  if (request.method === "POST" && !isTrustedWriteRequest(request, baseUrl)) {
    sendHtml(
      response,
      403,
      renderStatusPage("请求来源不可信", "请从 HiGitHub 页面重新执行操作。")
    );
    return;
  }

  if (request.method === "GET" && pathname === "/health") {
    const healthy = store.isHealthy();
    response.writeHead(healthy ? 200 : 503, {
      "content-type": "application/json; charset=utf-8",
    });
    response.end(
      JSON.stringify({
        status: healthy ? "ok" : "error",
        database: healthy ? "ok" : "error",
      })
    );
    return;
  }

  const basics: RequestBasics = {
    ...services,
    request,
    response,
    options,
    requestUrl,
    pathname,
    redirectUri,
    secureCookie,
  };
  if (assetRoutes(basics) || (await loginRoutes(basics))) return;

  const context = createRequestContext(basics);
  const { user, wantsJson, renderLogin } = context;
  if (wantsJson && !user) {
    sendJson(response, 401, { error: "登录已过期，刷新页面重新登录。" });
    return;
  }

  // 各组管的地址互不重叠，哪一组先问都一样
  for (const route of [
    pageRoutes,
    friendRoutes,
    similarRoutes,
    draftRoutes,
    importRoutes,
    coverRoutes,
    collectionRoutes,
    interfaceRoutes,
    vectorRoutes,
    settingsRoutes,
    reorganizeRoutes,
    labelRoutes,
  ]) {
    if (await route(context)) return;
  }

  if (!user) {
    sendHtml(response, 401, renderLogin());
    return;
  }

  response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  response.end("页面不存在");
}
