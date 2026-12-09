import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { openBackupManager } from "../../backups/index.ts";
import {
  createGitHubOAuthClient,
  openAuthentication,
  type AiConfiguration,
  type AuthenticationOptions,
  type AuthenticatedUser,
  type ImageConfiguration,
} from "../../auth/index.ts";
import { openCatalog } from "../../catalog/index.ts";
import {
  CoverError,
  coverUpload,
  maxCoverPromptLength,
  maxUploadBytes,
  createImageGenerator,
  openCovers,
  type CoverInfo,
  type CoverSource,
  type CoverStore,
  type CoverTask,
  type ImageGenerator,
  type ImageGeneratorConfiguration,
} from "../../covers/index.ts";
import {
  maxCollectionOneLineLength,
  type Category,
  type CategoryColor,
  type CategoryIcon,
  type Catalog,
  type CatalogStore,
  type Collection,
  type RelatedCollection,
  type SharedCollection,
  type User as AccountUser,
  type CollectionDraft,
  type CollectionSearch,
} from "../../catalog/index.ts";
import {
  GitHubRepositoryError,
  createGitHubRepositoryReader,
  type RepositoryReader,
  type RepositorySnapshot,
} from "../../github/index.ts";
import {
  openImportQueue,
  type ImportQueue,
  type ImportTask,
  type ImportViewer,
} from "../../imports/index.ts";
import {
  OrganizerError,
  createOpenAICompatibleOrganizer,
  type RepositoryOrganizer,
} from "../../organizer/index.ts";
import {
  renderAllCollectionsIcon,
  renderAppearancePicker,
  renderCategoryIcon,
  toneClass,
} from "./category-appearance.ts";
import {
  renderCollectionCard,
  renderCover,
  renderLanguage,
} from "./collection-card.ts";
import {
  createCoverTestRunner,
  type CoverTestRunner,
  type CoverTestState,
} from "./cover-test.ts";
import { createCoverWorker, type CoverOwner } from "./cover-worker.ts";
import { escapeHtml } from "./html.ts";
import {
  renderLibraryCard,
  renderLibraryMore,
  renderLibraryResults,
  type LibraryView,
} from "./library-results.ts";
import {
  batchStartFromUrl,
  pageSize,
  hasSearchConditions,
  layoutFromUrl,
  limitFromUrl,
  searchConditions,
  searchFromUrl,
  searchHref,
  withTag,
  type LibraryLayout,
  type TagKind,
} from "./library-search.ts";
import { renderTagFilter, renderTagFilterList } from "./library-tags.ts";
import { createReadmeCache, type ReadmeCache } from "./readme-cache.ts";
import { createStarredTimesBackfill } from "./starred-times.ts";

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
}

/** 后台整理要知道这份草稿是谁的：用谁的 AI 配置、写进谁的收藏空间。 */
interface DraftOwner {
  accountId: string;
  catalog: Catalog;
}

interface PreviewCoordinator {
  running(draftId: string): boolean;
  takeError(draftId: string): string | undefined;
  start(draft: CollectionDraft, owner: DraftOwner, force?: boolean): void;
}

const appCss = readFileSync(
  new URL("../public/app.css", import.meta.url),
  "utf8"
);
const appScript = readFileSync(
  new URL("../public/app.js", import.meta.url),
  "utf8"
);
// 只在某一页加载的脚本：首页的即时筛选、详情页的 README
const pageScripts = {
  library: readFileSync(
    new URL("../public/library.js", import.meta.url),
    "utf8"
  ),
  detail: readFileSync(new URL("../public/detail.js", import.meta.url), "utf8"),
} as const;
type PageScript = keyof typeof pageScripts;
const tokenCss = readFileSync(
  new URL("../public/tokens.css", import.meta.url),
  "utf8"
);

export function createWebServer(options: WebServerOptions): Server {
  const store = openCatalog(options.databasePath, {
    ownerLogin: options.authentication.allowedLogin,
  });
  // 封面表要在第一次备份前建好，备份检查会要它
  const covers = openCovers(options.databasePath);
  covers.recoverInterrupted();
  const backupManager = openBackupManager({
    databasePath: options.databasePath,
    backupDirectory: options.backupDirectory,
    timeZone: options.backupTimeZone ?? "UTC",
  });
  const importQueue = openImportQueue(options.databasePath);
  importQueue.recoverInterrupted();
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
          options,
          authentication,
          owner.accountId,
          draft.repository,
          owner.catalog.listCategories()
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
  // 两个后台：导入和封面。网站关闭时等两个都停下再关数据库
  let importWork: Promise<void> | null = null;
  let storesClosed = false;
  const closeStoresWhenIdle = (): void => {
    if (
      !stopped ||
      importWork ||
      coverWorker.running ||
      starredTimes.running ||
      storesClosed
    ) {
      return;
    }
    storesClosed = true;
    authentication.close();
    store.close();
    importQueue.close();
    covers.close();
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
      queueCover,
      () => stopped
    ).finally(() => {
      importWork = null;
      closeStoresWhenIdle();
    });
  };
  const readmes = createReadmeCache(options.repositories);
  const coverTests = createCoverTestRunner(
    options.imageGeneratorFor ??
      ((configuration) => createImageGenerator(configuration))
  );
  const server = createServer((request, response) => {
    void handleRequest(request, response, options, {
      authentication,
      store,
      importQueue,
      backupManager,
      runImportWorker,
      queueCover,
      queueMissingCovers,
      backfillStarredTimes,
      runCoverWorker,
      previews,
      readmes,
      covers,
      coverTests,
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

/** 网站运行期间一直开着、每个请求都可能用到的东西 */
interface Services {
  authentication: ReturnType<typeof openAuthentication>;
  store: CatalogStore;
  importQueue: ImportQueue;
  backupManager: ReturnType<typeof openBackupManager>;
  runImportWorker: () => void;
  queueCover: (collectionId: number, userId: string) => void;
  queueMissingCovers: (userId?: string) => void;
  /** 给这个人（不传就是所有人）补老收藏的点星时间 */
  backfillStarredTimes: (userId?: string) => void;
  runCoverWorker: () => void;
  previews: PreviewCoordinator;
  readmes: ReadmeCache;
  covers: CoverStore;
  coverTests: CoverTestRunner;
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: WebServerOptions,
  services: Services
): Promise<void> {
  const {
    authentication,
    store,
    importQueue,
    backupManager,
    runImportWorker,
    queueCover,
    queueMissingCovers,
    backfillStarredTimes,
    runCoverWorker,
    previews,
    readmes,
    covers,
    coverTests,
  } = services;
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

  if (request.method === "GET" && pathname === "/assets/tokens.css") {
    sendCss(response, tokenCss);
    return;
  }

  if (request.method === "GET" && pathname === "/assets/app.css") {
    sendCss(response, appCss);
    return;
  }

  const scriptRoute = /^\/assets\/([a-z]+)\.js$/u.exec(pathname)?.[1];
  if (
    request.method === "GET" &&
    scriptRoute &&
    (scriptRoute === "app" || scriptRoute in pageScripts)
  ) {
    response.writeHead(200, {
      "cache-control": assetCacheControl,
      "content-type": "text/javascript; charset=utf-8",
    });
    response.end(
      scriptRoute === "app" ? appScript : pageScripts[scriptRoute as PageScript]
    );
    return;
  }

  if (request.method === "GET" && pathname === "/login/github") {
    response.writeHead(302, {
      location: authentication.beginLogin(redirectUri).toString(),
    });
    response.end();
    return;
  }

  if (request.method === "GET" && pathname === "/auth/github/callback") {
    if (requestUrl.searchParams.has("error")) {
      sendHtml(
        response,
        400,
        renderStatusPage(
          "你取消了 GitHub 授权",
          "没有产生任何登录会话，可以重新尝试。"
        )
      );
      return;
    }
    const code = requestUrl.searchParams.get("code");
    const state = requestUrl.searchParams.get("state");
    if (!code || !state) {
      sendHtml(
        response,
        400,
        renderStatusPage("登录状态已失效", "请重新从登录入口开始。")
      );
      return;
    }
    const result = await authentication.completeLogin({
      code,
      state,
      redirectUri,
      secureCookie,
    });
    if (result.ok) {
      runImportWorker();
      // 之前因为登录过期没查成封面的，现在补上
      const account = store
        .listUsers()
        .find((candidate) => candidate.githubId === result.user.id);
      if (account) {
        queueMissingCovers(account.id);
        // 启动时因为登录过期没补成点星时间的，现在补上
        backfillStarredTimes(account.id);
      }
      response.writeHead(303, {
        location: "/",
        "set-cookie": result.sessionCookie,
      });
      response.end();
      return;
    }
    if (result.reason === "forbidden") {
      // 认证层只回“不让进”。全站一个用户都没有还被拒，只可能是在等指定的站主首次登录
      if (store.listUsers().length === 0) {
        sendHtml(
          response,
          403,
          renderStatusPage(
            "这个站点还在等站主首次登录",
            "部署时指定了站主的 GitHub 账号，站主本人登录之前，其他账号暂时进不来。如果你就是站主，请换成部署时填写的那个 GitHub 账号登录，或检查 GITHUB_ALLOWED_LOGIN 有没有填对。"
          )
        );
        return;
      }
      sendHtml(
        response,
        403,
        renderStatusPage(
          "这是一个私有项目，暂不开放注册",
          "如果你应该有账号，请联系站主开放注册后再登录。"
        )
      );
      return;
    }
    if (result.reason === "invalid_state") {
      sendHtml(
        response,
        400,
        renderStatusPage("登录状态已失效", "请重新从登录入口开始。")
      );
      return;
    }
    sendHtml(
      response,
      502,
      renderStatusPage(
        "GitHub 暂时无法完成登录",
        "收藏数据没有变化，请稍后重试。"
      )
    );
    return;
  }

  if (request.method === "POST" && pathname === "/logout") {
    response.writeHead(303, {
      location: "/",
      "set-cookie": authentication.logout(request.headers.cookie, secureCookie),
    });
    response.end();
    return;
  }

  const user = authentication.getUser(request.headers.cookie);
  let account: AccountUser | null = null;
  const appUser = (): AccountUser => {
    if (!user) throw new Error("未登录时不应访问收藏数据");
    if (!account) {
      const resolved = store.resolveUser({
        githubId: user.id,
        login: user.login,
        name: user.name,
        avatarUrl: user.avatarUrl,
      });
      if (resolved.status !== "ok") throw new Error("账号暂不可用");
      account = resolved.user;
      if (account.isOwner) {
        authentication.claimLegacyAiConfiguration(account.id);
      }
    }
    return account;
  };
  const catalog = (): Catalog => store.forUser(appUser().id);
  const importViewer = (): ImportViewer => ({
    userId: appUser().id,
    includeUnowned: appUser().isOwner,
  });
  // 侧栏在每个登录后页面都要显示分类树，统一在这里取数
  const navData = (
    active?: NavData["active"],
    activeCategoryId?: string
  ): NavData => ({
    categories: catalog().listCategories(),
    collections: catalog().listCollections(),
    returnQuery: requestUrl.search.slice(1),
    ...(active ? { active } : {}),
    ...(activeCategoryId ? { activeCategoryId } : {}),
  });

  // 数据设置页：各栏要的数据统一在这里取，路由只传这次要显示的提示
  const dataSettingsPage = (
    viewer: AuthenticatedUser,
    notice: DataSettingsNotice = {}
  ): string =>
    renderDataSettings(viewer, navData("settings"), {
      account: appUser(),
      registrationOpen: store.isRegistrationOpen(),
      defaultModel: options.aiModelName,
      aiConfiguration: authentication.getAiConfiguration(appUser().id),
      imageConfiguration: authentication.getImageConfiguration(appUser().id),
      coverTest: coverTests.get(appUser().id),
      coverPrompt: {
        template: covers.promptTemplate(appUser().id),
        custom: covers.hasCustomPromptTemplate(appUser().id),
      },
      latestBackup: backupManager.getLatestBackup(),
      ...notice,
    });

  // 一批收藏里有图片封面的，换成封面图片地址
  const coverUrls = (collections: Collection[]): Map<number, string> =>
    new Map(
      [...covers.current(collections.map((item) => item.id))].map(
        ([id, info]) => [id, coverUrl(info)]
      )
    );

  // 详情页：这条收藏自己的封面，加上相关收藏和它们的封面
  const detailPage = (
    viewer: AuthenticatedUser,
    collection: Collection,
    page: {
      notice?: string;
      live?: boolean;
      edit?: { form?: URLSearchParams };
    } = {}
  ): string => {
    // 详情页那一栏一排正好放 3 张卡片
    const related = catalog().listRelated(collection.id, 3);
    return renderCollectionDetail(
      viewer,
      navData("library", collection.category.id),
      collection,
      {
        items: related,
        coverUrls: coverUrls(related.map((item) => item.collection)),
      },
      {
        cover: covers.current([collection.id]).get(collection.id),
        coverState: {
          task: covers.getTask(collection.id),
          sources: covers.storedSources(collection.id),
          canGenerate: Boolean(
            authentication.getImageConfiguration(appUser().id)
          ),
        },
        ...page,
      }
    );
  };

  // 收藏库首页要的数据：没有条件时结果就是全部收藏，省一次查询
  const libraryView = (
    search: CollectionSearch = { sort: "recent" },
    layout: LibraryLayout = "cards"
  ): LibraryView => {
    const all = catalog().listCollections();
    const results = hasSearchConditions(search)
      ? catalog().searchCollections(search)
      : all;
    return {
      categories: catalog().listCategories(),
      allCollections: all,
      results,
      search,
      layout,
      // 结果和最近收藏都在全部收藏里，按全部收藏查一次就够
      coverUrls: coverUrls(all),
    };
  };

  if (request.method === "GET" && pathname === "/") {
    // 页面脚本改条件时只要结果区那一段，换上去就行，不用整页刷新
    const partial = request.headers["x-hotgithub-partial"];
    if (!user) {
      if (partial) sendHtml(response, 401, "");
      else sendHtml(response, 200, renderLogin());
      return;
    }
    const search = searchFromUrl(requestUrl);
    const view = libraryView(search, layoutFromUrl(requestUrl));
    if (partial === "tags") {
      sendHtml(
        response,
        200,
        renderTagFilterList({
          path: "/",
          search,
          layout: view.layout,
          collections: view.allCollections,
          query: requestUrl.searchParams.get("tagQuery") ?? "",
        })
      );
      return;
    }
    if (partial === "results") {
      sendHtml(
        response,
        200,
        renderLibraryResults(view, limitFromUrl(requestUrl))
      );
      return;
    }
    if (partial === "more") {
      sendHtml(
        response,
        200,
        renderLibraryMore(view, batchStartFromUrl(requestUrl))
      );
      return;
    }
    sendHtml(
      response,
      200,
      renderLibrary(user, navData("library", search.categoryId), view, {
        saved: requestUrl.searchParams.has("saved"),
        limit: limitFromUrl(requestUrl),
      })
    );
    return;
  }

  if (request.method === "POST" && pathname === "/repositories/preview") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const form = await readForm(request);
    const repositoryUrl = form.get("repositoryUrl")?.trim() ?? "";
    try {
      const snapshot = await options.repositories.read(
        repositoryUrl,
        user.accessToken
      );
      const existing = catalog().findByRepositoryId(snapshot.id);
      if (existing) {
        sendHtml(
          response,
          200,
          renderExistingCollection(
            user,
            navData("library"),
            existing,
            coverUrls([existing]).get(existing.id)
          )
        );
        return;
      }
      const draft =
        catalog().findDraftByRepositoryId(snapshot.id) ??
        catalog().createDraft(snapshot);
      previews.start(draft, { accountId: appUser().id, catalog: catalog() });
      redirectToDraftPreview(response, draft.id);
    } catch (error) {
      const repositoryError =
        error instanceof GitHubRepositoryError
          ? error
          : new GitHubRepositoryError("network", "读取仓库失败，请稍后重试");
      const status =
        repositoryError.code === "unauthorized"
          ? 401
          : repositoryError.code === "not_found"
            ? 404
            : repositoryError.code === "rate_limited"
              ? 429
              : repositoryError.code === "invalid_url"
                ? 400
                : 502;
      sendHtml(
        response,
        status,
        renderLibrary(user, navData("library"), libraryView(), {
          errorMessage: repositoryError.message,
          repositoryUrl,
        })
      );
    }
    return;
  }

  if (request.method === "GET" && pathname === "/imports") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const taskId = requestUrl.searchParams.get("task");
    const task = taskId
      ? importQueue.getTask(taskId, importViewer())
      : importQueue.getLatestTask(appUser().id);
    sendHtml(response, 200, renderImports(user, navData("imports"), task));
    return;
  }

  if (request.method === "POST" && pathname === "/imports/preview") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    try {
      const starred = await options.repositories.listStarred(user.accessToken);
      // 同步的另一半：来自 Stars、但已经取消星标的收藏自动归档。
      // 只有拿到完整星标列表才走到这里（分页不完整会抛错），不会误伤。
      const archived = catalog().archiveUnstarred(
        starred.repositories.map((repository) => repository.id)
      );
      // 已经收着的顺带记下（或更新成）GitHub 上的点星时间；新的在导入入库时记
      catalog().recordStarredTimes(starred.repositories);
      const existingIds = new Set(
        [
          ...catalog().searchCollections({ status: "active", sort: "recent" }),
          ...catalog().searchCollections({
            status: "archived",
            sort: "recent",
          }),
        ].map((collection) => collection.repository.id)
      );
      const preview = importQueue.createPreview(
        appUser().id,
        starred.repositories,
        existingIds,
        starred.unavailableCount
      );
      sendHtml(
        response,
        200,
        renderImportPreview(user, navData("imports"), preview, archived)
      );
    } catch (error) {
      sendHtml(
        response,
        502,
        renderImports(
          user,
          navData("imports"),
          importQueue.getLatestTask(appUser().id),
          error instanceof Error ? error.message : "读取 GitHub Stars 失败"
        )
      );
    }
    return;
  }

  if (request.method === "POST" && pathname === "/imports/start") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const form = await readForm(request);
    try {
      if (
        !options.organizer &&
        !authentication.getAiConfiguration(appUser().id)
      ) {
        throw new Error("请先到数据设置完成 AI 配置");
      }
      const task = importQueue.start(
        form.get("previewId") ?? "",
        importViewer()
      );
      runImportWorker();
      response.writeHead(303, { location: `/imports?task=${task.id}` });
      response.end();
    } catch (error) {
      sendHtml(
        response,
        400,
        renderImports(
          user,
          navData("imports"),
          importQueue.getLatestTask(appUser().id),
          error instanceof Error ? error.message : "创建导入任务失败"
        )
      );
    }
    return;
  }

  // 只作用于本人最近一次任务，所以不接收任务号，别人的任务碰不到
  if (
    request.method === "POST" &&
    (pathname === "/imports/stop" || pathname === "/imports/resume")
  ) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const task = importQueue.getLatestTask(appUser().id);
    if (task) {
      if (pathname === "/imports/stop") {
        importQueue.stop(task.id);
      } else {
        importQueue.resume(task.id);
        runImportWorker();
      }
    }
    response.writeHead(303, { location: "/imports" });
    response.end();
    return;
  }

  const retryImportRoute = /^\/imports\/items\/(\d+)\/retry$/u.exec(pathname);
  if (request.method === "POST" && retryImportRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    try {
      if (
        !options.organizer &&
        !authentication.getAiConfiguration(appUser().id)
      ) {
        throw new Error("请先到数据设置完成 AI 配置");
      }
      importQueue.retry(
        Number.parseInt(retryImportRoute[1] ?? "", 10),
        importViewer()
      );
      runImportWorker();
      response.writeHead(303, { location: "/imports" });
      response.end();
    } catch (error) {
      sendHtml(
        response,
        400,
        renderImports(
          user,
          navData("imports"),
          importQueue.getLatestTask(appUser().id),
          error instanceof Error ? error.message : "重试失败"
        )
      );
    }
    return;
  }

  if (request.method === "GET" && pathname === "/friends") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const search = searchFromUrl(requestUrl);
    const shared = store.listSharedCollections(appUser().id, search);
    // 语言下拉和标签面板按全部公开收藏统计，筛过之后选项也不会变少
    const allShared = hasSearchConditions(search)
      ? store.listSharedCollections(appUser().id, { sort: "recent" })
      : shared;
    if (request.headers["x-hotgithub-partial"] === "tags") {
      sendHtml(
        response,
        200,
        renderTagFilterList({
          path: "/friends",
          search,
          collections: allShared.map((item) => item.collection),
          query: requestUrl.searchParams.get("tagQuery") ?? "",
        })
      );
      return;
    }
    sendHtml(
      response,
      200,
      renderFriends(
        user,
        navData("friends"),
        shared,
        allShared,
        search,
        coverUrls(shared.map((item) => item.collection))
      )
    );
    return;
  }

  if (request.method === "GET" && pathname === "/archive") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const archived = catalog().searchCollections({
      status: "archived",
      sort: "recent",
    });
    sendHtml(
      response,
      200,
      renderArchive(
        user,
        navData("archive"),
        archived,
        requestUrl.searchParams.get("changed") ?? "",
        coverUrls(archived)
      )
    );
    return;
  }

  // 封面图片：只给能看这条收藏的人（自己的，或别人公开的）。
  // 地址里的版本号对得上就让浏览器长期缓存，图一换地址就变
  const coverRoute = /^\/covers\/(\d+)$/u.exec(pathname);
  if (request.method === "GET" && coverRoute) {
    if (!user) {
      sendHtml(response, 401, "");
      return;
    }
    const collectionId = Number.parseInt(coverRoute[1] ?? "", 10);
    const image = store.canViewCollection(appUser().id, collectionId)
      ? covers.image(collectionId)
      : null;
    if (!image) {
      sendHtml(response, 404, "");
      return;
    }
    response.writeHead(200, {
      "cache-control":
        requestUrl.searchParams.get("v") === image.version
          ? "private, max-age=31536000, immutable"
          : "private, no-cache",
      "content-length": image.data.byteLength,
      "content-type": "image/webp",
    });
    response.end(image.data);
    return;
  }

  const coverActionRoute =
    /^\/collections\/(\d+)\/cover(?:\/(remove|regenerate|use-original))?$/u.exec(
      pathname
    );
  if (request.method === "POST" && coverActionRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const collection = catalog().getCollection(
      Number.parseInt(coverActionRoute[1] ?? "", 10)
    );
    if (!collection || collection.status !== "active") {
      sendHtml(
        response,
        404,
        renderStatusPage("收藏不存在", "它可能已经被归档或移除。")
      );
      return;
    }
    const action = coverActionRoute[2];
    if (action === "remove") {
      covers.removeUpload(collection.id);
    } else if (action === "use-original") {
      covers.removeGenerated(collection.id);
    } else if (action === "regenerate") {
      const refusal =
        covers.storedSources(collection.id)[0] === "upload"
          ? "这条收藏用的是你上传的封面，AI 画的会被它盖住；要换成 AI 画的，先「恢复默认封面」再重新生成。"
          : authentication.getImageConfiguration(appUser().id)
            ? null
            : "还没配置生图接口，先在数据设置的「封面生成」里填好。";
      if (refusal) {
        sendHtml(
          response,
          409,
          detailPage(user, collection, { notice: refusal })
        );
        return;
      }
      covers.queueRegenerate(collection.id, appUser().id);
      runCoverWorker();
    } else {
      try {
        const file = (await readUpload(request)).get("cover");
        if (!(file instanceof Blob) || file.size === 0) {
          throw new CoverError("先选一张图片再上传");
        }
        await covers.saveUpload(
          collection.id,
          new Uint8Array(await file.arrayBuffer())
        );
      } catch (error) {
        sendHtml(
          response,
          400,
          detailPage(user, collection, {
            notice:
              error instanceof CoverError
                ? error.message
                : "上传没成功，请重新选一次图片",
          })
        );
        return;
      }
    }
    response.writeHead(303, { location: `/collections/${collection.id}` });
    response.end();
    return;
  }

  // 详情页打开后再来取 README：现取 GitHub 渲染好的版本，只在内存里短时间记一份
  const readmeRoute = /^\/collections\/(\d+)\/readme$/u.exec(pathname);
  if (request.method === "GET" && readmeRoute) {
    if (!user) {
      sendHtml(
        response,
        401,
        renderReadmeStatus("登录已过期，刷新页面重新登录后就能看到 README。")
      );
      return;
    }
    const collection = catalog().getCollection(
      Number.parseInt(readmeRoute[1] ?? "", 10)
    );
    if (!collection || collection.status !== "active") {
      sendHtml(response, 404, renderReadmeStatus("收藏不存在。"));
      return;
    }
    const { repository } = collection;
    try {
      const html = await readmes.read(
        { owner: repository.owner, name: repository.name },
        user.accessToken
      );
      if (html === null) {
        sendHtml(
          response,
          404,
          renderReadmeStatus("这个项目没有 README。", repository.canonicalUrl)
        );
        return;
      }
      sendHtml(response, 200, `<div class="markdown-body">${html}</div>`);
    } catch (error) {
      sendHtml(
        response,
        502,
        renderReadmeStatus(
          error instanceof GitHubRepositoryError
            ? error.message
            : "暂时取不到 README，请稍后重试。",
          `${repository.canonicalUrl}#readme`
        )
      );
    }
    return;
  }

  const collectionDetailRoute = /^\/collections\/(\d+)$/u.exec(pathname);
  if (request.method === "GET" && collectionDetailRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const collection = catalog().getCollection(
      Number.parseInt(collectionDetailRoute[1] ?? "", 10)
    );
    if (!collection || collection.status !== "active") {
      sendHtml(
        response,
        404,
        renderStatusPage("收藏不存在", "它可能已经被归档或移除。")
      );
      return;
    }
    const editing = requestUrl.searchParams.get("edit") === "1";
    sendHtml(
      response,
      200,
      detailPage(user, collection, editing ? { edit: {} } : { live: true })
    );
    return;
  }

  const collectionEditRoute = /^\/collections\/(\d+)\/edit$/u.exec(pathname);
  if (request.method === "POST" && collectionEditRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const collection = catalog().getCollection(Number(collectionEditRoute[1]));
    if (collection?.status !== "active") {
      sendHtml(
        response,
        404,
        renderStatusPage("收藏不存在", "它可能已经被归档或移除。")
      );
      return;
    }
    let form: URLSearchParams | undefined;
    try {
      form = await readForm(request);
      catalog().setCollectionDetails(collection.id, {
        oneLine: form.get("oneLine") ?? "",
        usageTags: submittedTags(form, "usageTag"),
        techTags: submittedTags(form, "techTag"),
      });
    } catch (error) {
      sendHtml(
        response,
        400,
        detailPage(user, collection, {
          notice: error instanceof Error ? error.message : "保存失败",
          edit: form ? { form } : {},
        })
      );
      return;
    }
    response.writeHead(303, { location: `/collections/${collection.id}` });
    response.end();
    return;
  }

  const statusRoute = /^\/collections\/(\d+)\/(archive|restore)$/u.exec(
    pathname
  );
  if (request.method === "POST" && statusRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const collectionId = Number.parseInt(statusRoute[1] ?? "", 10);
    const action = statusRoute[2];
    try {
      catalog().setCollectionStatus(
        collectionId,
        action === "archive" ? "archived" : "active"
      );
      response.writeHead(303, {
        location:
          action === "archive" ? "/?archived=1" : "/archive?changed=restored",
      });
      response.end();
    } catch (error) {
      sendHtml(
        response,
        404,
        renderStatusPage(
          action === "archive" ? "归档失败" : "恢复失败",
          error instanceof Error ? error.message : "收藏不存在"
        )
      );
    }
    return;
  }

  const reorganizeRoute = /^\/collections\/(\d+)\/reorganize$/u.exec(pathname);
  if (request.method === "POST" && reorganizeRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const collection = catalog().getCollection(
      Number.parseInt(reorganizeRoute[1] ?? "", 10)
    );
    if (!collection) {
      sendHtml(
        response,
        404,
        renderStatusPage("收藏不存在", "它可能已经被移除。")
      );
      return;
    }
    try {
      const currentRepository = await options.repositories.read(
        collection.repository.canonicalUrl,
        user.accessToken
      );
      const draft = catalog().createDraft(currentRepository);
      previews.start(draft, { accountId: appUser().id, catalog: catalog() });
      redirectToDraftPreview(response, draft.id);
    } catch (error) {
      const message =
        error instanceof GitHubRepositoryError
          ? error.message
          : "无法读取当前仓库";
      sendHtml(
        response,
        502,
        renderLibrary(user, navData("library"), libraryView(), {
          errorMessage: `${message}，原收藏没有变化。`,
        })
      );
    }
    return;
  }

  if (request.method === "GET" && pathname === "/settings/categories") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    sendHtml(
      response,
      200,
      renderCategorySettings(
        user,
        navData("settings"),
        catalog().listCategorySuggestions(),
        requestUrl.searchParams.has("saved")
      )
    );
    return;
  }

  if (request.method === "GET" && pathname === "/settings/data") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    sendHtml(
      response,
      200,
      dataSettingsPage(user, {
        saved: requestUrl.searchParams.get("saved"),
        autoRefresh: true,
      })
    );
    return;
  }

  if (request.method === "POST" && pathname === "/settings/data/ai") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const form = await readForm(request);
    const baseUrl = form.get("baseUrl")?.trim() ?? "";
    const model = form.get("model")?.trim() ?? "";
    try {
      authentication.saveAiConfiguration(appUser().id, {
        baseUrl: serviceUrl(baseUrl),
        model,
        ...(form.get("apiKey") ? { apiKey: form.get("apiKey") as string } : {}),
      });
      response.writeHead(303, { location: "/settings/data?saved=ai" });
      response.end();
    } catch (error) {
      sendHtml(
        response,
        400,
        dataSettingsPage(user, {
          ...(baseUrl || model
            ? { aiConfiguration: { baseUrl, model, apiKey: "" } }
            : {}),
          errorMessage:
            error instanceof Error ? error.message : "AI 配置保存失败",
        })
      );
    }
    return;
  }

  if (request.method === "POST" && pathname === "/settings/data/cover") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const form = await readForm(request);
    const imageForm = {
      baseUrl: form.get("baseUrl")?.trim() ?? "",
      model: form.get("model")?.trim() ?? "",
      concurrency: form.get("concurrency")?.trim() ?? "",
      extraParameters: form.get("extraParameters") ?? "",
    };
    try {
      authentication.saveImageConfiguration(appUser().id, {
        baseUrl: serviceUrl(imageForm.baseUrl),
        model: imageForm.model,
        ...(form.get("apiKey") ? { apiKey: form.get("apiKey") as string } : {}),
        concurrency: Number(imageForm.concurrency),
        extraParameters: imageForm.extraParameters,
      });
      // 配置改了，上一次的测试结果已经说明不了什么
      coverTests.clear(appUser().id);
      response.writeHead(303, {
        location: "/settings/data?saved=cover#cover-generation",
      });
      response.end();
    } catch (error) {
      sendHtml(
        response,
        400,
        dataSettingsPage(user, {
          imageForm,
          errorMessage:
            error instanceof Error ? error.message : "封面生成配置保存失败",
        })
      );
    }
    return;
  }

  // 封面提示词：存了以后，重新生成封面和测试生成都按这份画
  if (request.method === "POST" && pathname === "/settings/data/cover/prompt") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    let prompt = "";
    try {
      // 中文提交时一个字约占 9 个字节，写满 4000 字要三十几 KB，普通表单的上限装不下
      prompt =
        (
          await readForm(
            request,
            64 * 1_024,
            `提示词太长了，最多 ${maxCoverPromptLength} 字`
          )
        ).get("prompt") ?? "";
      covers.savePromptTemplate(appUser().id, prompt);
    } catch (error) {
      if (!(error instanceof CoverError)) throw error;
      // 刚写的原样放回框里，改一下就能再存；太长没读进来的，框里还是原来存的
      sendHtml(
        response,
        400,
        dataSettingsPage(user, {
          ...(prompt ? { promptForm: prompt } : {}),
          errorMessage: error.message,
        })
      );
      return;
    }
    response.writeHead(303, {
      location: "/settings/data?saved=prompt#cover-generation",
    });
    response.end();
    return;
  }

  if (
    request.method === "POST" &&
    pathname === "/settings/data/cover/prompt/reset"
  ) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    covers.resetPromptTemplate(appUser().id);
    response.writeHead(303, {
      location: "/settings/data?saved=prompt-reset#cover-generation",
    });
    response.end();
    return;
  }

  // 测试生成在后台跑，页面回到设置页的封面生成一栏，生成期间自动刷新
  if (request.method === "POST" && pathname === "/settings/data/cover/test") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const configuration = authentication.getImageConfiguration(appUser().id);
    if (configuration) {
      coverTests.start(
        appUser().id,
        configuration,
        covers.promptTemplate(appUser().id)
      );
    }
    response.writeHead(303, { location: "/settings/data#cover-generation" });
    response.end();
    return;
  }

  if (request.method === "POST" && pathname === "/settings/data/ai/test") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const startedAt = Date.now();
    let testResult: { ok: boolean; message: string };
    try {
      await organizeRepository(
        options,
        authentication,
        appUser().id,
        aiProbeRepository,
        catalog().listCategories()
      );
      const seconds = Math.round((Date.now() - startedAt) / 1_000);
      testResult = { ok: true, message: `可用，这次整理用了 ${seconds} 秒` };
    } catch (error) {
      testResult = {
        ok: false,
        message: error instanceof Error ? error.message : "测试失败",
      };
    }
    sendHtml(response, 200, dataSettingsPage(user, { testResult }));
    return;
  }

  if (request.method === "POST" && pathname === "/settings/sharing") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const form = await readForm(request);
    store.setSharesCollections(appUser().id, form.get("shared") === "1");
    response.writeHead(303, { location: "/settings/data?saved=sharing" });
    response.end();
    return;
  }

  if (request.method === "POST" && pathname === "/settings/registration") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    if (!appUser().isOwner) {
      sendHtml(
        response,
        403,
        renderStatusPage("只有站主能改注册开关", "请联系站主处理。")
      );
      return;
    }
    const form = await readForm(request);
    store.setRegistrationOpen(form.get("open") === "1");
    response.writeHead(303, { location: "/settings/data?saved=registration" });
    response.end();
    return;
  }

  if (request.method === "GET" && pathname === "/exports/data.json") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const data = catalog().exportData();
    const exported = JSON.stringify(
      {
        formatVersion: 1,
        exportedAt: new Date().toISOString(),
        ...data,
        // 封面只记来源，不带图片数据；图片随数据库备份走
        covers: [
          ...covers.current(data.collections.map((item) => item.id)).values(),
        ].map(({ collectionId, source }) => ({ collectionId, source })),
        importTasks: importQueue.exportData(importViewer()).tasks,
      },
      null,
      2
    );
    response.writeHead(200, {
      "content-disposition": `attachment; filename="higithub-export-${new Date().toISOString().slice(0, 10)}.json"`,
      "content-type": "application/json; charset=utf-8",
    });
    response.end(exported);
    return;
  }

  const collectionCategoryRoute = /^\/collections\/(\d+)\/category$/u.exec(
    pathname
  );
  if (request.method === "POST" && collectionCategoryRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const form = await readForm(request);
    const collectionId = Number.parseInt(collectionCategoryRoute[1] ?? "", 10);
    try {
      catalog().setCollectionCategory(
        collectionId,
        form.get("categoryId") ?? ""
      );
    } catch (error) {
      sendHtml(
        response,
        400,
        renderLibrary(user, navData("library"), libraryView(), {
          notice: error instanceof Error ? error.message : "移动收藏失败",
        })
      );
      return;
    }
    response.writeHead(303, {
      location:
        form.get("returnTo") === "/"
          ? libraryLocation(form.get("returnQuery") ?? "")
          : `/collections/${collectionId}?moved=1`,
    });
    response.end();
    return;
  }

  if (
    request.method === "POST" &&
    pathname.startsWith("/settings/categories/")
  ) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const form = await readForm(request);
    try {
      if (pathname === "/settings/categories/add") {
        // 颜色留空＝自动；取值是否在色板、图标集里由收藏数据模块把关
        const color = form.get("color") as CategoryColor | null;
        const icon = form.get("icon") as CategoryIcon | null;
        catalog().addCategory(
          form.get("name") ?? "",
          form.get("parentId")?.trim() || undefined,
          { ...(color ? { color } : {}), ...(icon ? { icon } : {}) }
        );
      } else if (pathname === "/settings/categories/appearance") {
        catalog().setCategoryAppearance(form.get("categoryId") ?? "", {
          color: (form.get("color") ?? "") as CategoryColor,
          icon: (form.get("icon") ?? "") as CategoryIcon,
        });
      } else if (pathname === "/settings/categories/note") {
        catalog().setCategoryNote(
          form.get("categoryId") ?? "",
          form.get("note") ?? ""
        );
      } else if (pathname === "/settings/categories/rename") {
        catalog().renameCategory(
          form.get("categoryId") ?? "",
          form.get("name") ?? ""
        );
      } else if (pathname === "/settings/categories/move") {
        const direction = form.get("direction");
        if (direction !== "up" && direction !== "down") {
          throw new Error("排序方向无效");
        }
        catalog().moveCategory(form.get("categoryId") ?? "", direction);
      } else if (pathname === "/settings/categories/disable") {
        const migration = form.get("migrateToId")?.trim();
        catalog().disableCategory(
          form.get("categoryId") ?? "",
          migration || undefined
        );
      } else if (pathname === "/settings/categories/enable") {
        catalog().enableCategory(form.get("categoryId") ?? "");
      } else if (pathname === "/settings/categories/delete") {
        catalog().deleteCategory(form.get("categoryId") ?? "");
      } else if (pathname === "/settings/categories/suggestions/adopt") {
        catalog().adoptCategorySuggestion(
          Number.parseInt(form.get("suggestionId") ?? "", 10)
        );
      } else if (pathname === "/settings/categories/suggestions/ignore") {
        catalog().ignoreCategorySuggestion(
          Number.parseInt(form.get("suggestionId") ?? "", 10)
        );
      } else {
        throw new Error("分类操作不存在");
      }
      // 侧栏行内操作回到操作前那个筛选状态，其余回分类设置页。
      // 只按白名单重建查询串，路径写死为 "/"，不存在任意跳转
      response.writeHead(303, {
        location:
          form.get("returnTo") === "/"
            ? libraryLocation(
                form.get("returnQuery") ?? "",
                pathname === "/settings/categories/delete"
                  ? (form.get("categoryId") ?? "")
                  : ""
              )
            : "/settings/categories?saved=1",
      });
      response.end();
    } catch (error) {
      const message = error instanceof Error ? error.message : "分类操作失败";
      if (form.get("returnTo") === "/") {
        sendHtml(
          response,
          400,
          renderLibrary(user, navData("library"), libraryView(), {
            notice: message,
          })
        );
        return;
      }
      sendHtml(
        response,
        400,
        renderCategorySettings(
          user,
          navData("settings"),
          catalog().listCategorySuggestions(),
          false,
          message
        )
      );
    }
    return;
  }

  const draftPreviewRoute = /^\/drafts\/([^/]+)\/preview$/u.exec(pathname);
  if (request.method === "GET" && draftPreviewRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const draft = catalog().getDraft(draftPreviewRoute[1] ?? "");
    if (!draft) {
      sendHtml(
        response,
        404,
        renderStatusPage("收藏预览已失效", "请重新粘贴仓库链接。")
      );
      return;
    }
    if (previews.running(draft.id)) {
      sendHtml(
        response,
        200,
        renderRepositoryPreview(user, navData("library"), draft.repository, {
          draftId: draft.id,
          pending: true,
        })
      );
      return;
    }
    if (draft.organization) {
      sendHtml(
        response,
        200,
        renderOrganizationPreview(
          user,
          navData("library"),
          draft,
          previews.takeError(draft.id)
        )
      );
      return;
    }
    sendHtml(
      response,
      200,
      renderRepositoryPreview(user, navData("library"), draft.repository, {
        draftId: draft.id,
        errorMessage:
          previews.takeError(draft.id) ??
          "AI 整理尚未完成，可以让 AI 重新整理。",
      })
    );
    return;
  }

  const draftRoute = /^\/drafts\/([^/]+)\/(regenerate|save|cancel)$/u.exec(
    pathname
  );
  if (request.method === "POST" && draftRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return;
    }
    const draftId = draftRoute[1] ?? "";
    const action = draftRoute[2];
    const draft = catalog().getDraft(draftId);
    if (!draft) {
      sendHtml(
        response,
        404,
        renderStatusPage("收藏预览已失效", "请重新粘贴仓库链接。")
      );
      return;
    }
    if (action === "cancel") {
      catalog().cancelDraft(draftId);
      previews.takeError(draftId);
      response.writeHead(303, { location: "/" });
      response.end();
      return;
    }
    if (action === "regenerate") {
      previews.start(
        draft,
        { accountId: appUser().id, catalog: catalog() },
        true
      );
      redirectToDraftPreview(response, draft.id);
      return;
    }
    let form: URLSearchParams | undefined;
    let collection: Collection;
    try {
      form = await readForm(request);
      collection = catalog().confirmDraft({
        id: draft.id,
        categoryId: form.get("categoryId") ?? "",
        usageTags: submittedTags(form, "usageTag"),
        techTags: submittedTags(form, "techTag"),
      });
    } catch (error) {
      sendHtml(
        response,
        400,
        renderOrganizationPreview(
          user,
          navData("library"),
          draft,
          error instanceof Error ? error.message : "保存失败",
          form
        )
      );
      return;
    }
    // 收藏已经存好；排封面放在出错处理外面，它出问题也不会让页面说「保存失败」
    queueCover(collection.id, appUser().id);
    previews.takeError(draft.id);
    response.writeHead(303, { location: "/?saved=1" });
    response.end();
    return;
  }

  if (!user) {
    sendHtml(response, 401, renderLogin());
    return;
  }

  response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  response.end("页面不存在");
}

async function processImportQueue(
  queue: ImportQueue,
  authentication: ReturnType<typeof openAuthentication>,
  resolveOwner: (
    userId: string | null
  ) => (DraftOwner & { accessToken: string }) | null,
  options: WebServerOptions,
  queueCover: (collectionId: number, userId: string) => void,
  shouldStop: () => boolean
): Promise<void> {
  while (!shouldStop()) {
    const item = queue.claimNext();
    if (!item) return;
    const owner = resolveOwner(item.userId);
    if (!owner) {
      queue.markFailed(
        item.id,
        "github",
        "找不到发起这次导入的账号，或该账号的 GitHub 授权已失效"
      );
      continue;
    }
    const catalog = owner.catalog;
    if (catalog.findByRepositoryId(item.repository.id)) {
      queue.markSucceeded(item.id);
      continue;
    }

    let repository: RepositorySnapshot;
    try {
      repository = await options.repositories.read(
        item.repository.canonicalUrl,
        owner.accessToken
      );
      if (catalog.findByRepositoryId(repository.id)) {
        queue.markSucceeded(item.id);
        continue;
      }
    } catch (error) {
      queue.markFailed(
        item.id,
        "github",
        error instanceof Error ? error.message : "读取 GitHub 仓库失败"
      );
      continue;
    }

    let organization: Awaited<ReturnType<RepositoryOrganizer["organize"]>>;
    try {
      organization = await organizeRepository(
        options,
        authentication,
        owner.accountId,
        repository,
        catalog.listCategories()
      );
    } catch (error) {
      queue.markFailed(
        item.id,
        "ai",
        error instanceof Error ? error.message : "AI 整理失败"
      );
      continue;
    }

    let collection: Collection;
    try {
      const draft = catalog.createDraft(repository);
      catalog.saveDraftOrganization(draft.id, organization);
      collection = catalog.confirmDraft({
        id: draft.id,
        categoryId: organization.categoryId,
        usageTags: organization.usageTags,
        techTags: organization.techTags,
        source: "stars",
        starredAt: item.repository.starredAt ?? null,
      });
      queue.markSucceeded(item.id);
    } catch (error) {
      queue.markFailed(
        item.id,
        "save",
        error instanceof Error ? error.message : "保存收藏失败"
      );
      continue;
    }
    // 收藏已经存好；排封面放在出错处理外面，它出问题也不会把这条导入记成失败
    queueCover(collection.id, owner.accountId);
  }
}

// 「测试这套配置」用的样本。走的就是导入时那条整理路径，所以它既能验出密钥、
// 地址、模型对不对，也能顺带量出真实一条要跑多久。
const aiProbeRepository: RepositorySnapshot = {
  id: 0,
  owner: "hotgithub",
  name: "ai-configuration-probe",
  fullName: "hotgithub/ai-configuration-probe",
  canonicalUrl: "https://github.com/hotgithub/ai-configuration-probe",
  description: "用来确认 AI 配置是否可用的样本仓库",
  topics: ["cli", "testing"],
  primaryLanguage: "TypeScript",
  license: { name: "MIT License", spdxId: "MIT" },
  stars: 128,
  archived: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  readme:
    "# ai-configuration-probe\n\n一个命令行小工具，把项目的 README 读进来，按固定格式输出一段中文摘要，方便在终端里快速判断这个项目值不值得看。支持批量处理目录，也支持从标准输入读取。",
};

function organizeRepository(
  options: WebServerOptions,
  authentication: ReturnType<typeof openAuthentication>,
  accountId: string,
  repository: RepositorySnapshot,
  categories: Category[]
): Promise<Awaited<ReturnType<RepositoryOrganizer["organize"]>>> {
  const configuration = authentication.getAiConfiguration(accountId);
  const organizer =
    options.organizer ??
    (configuration
      ? createOpenAICompatibleOrganizer({
          baseUrl: configuration.baseUrl,
          apiKey: configuration.apiKey,
          model: configuration.model,
        })
      : null);
  if (!organizer) {
    throw new OrganizerError(
      "not_configured",
      "尚未配置 AI 接口，请先到数据设置完成配置"
    );
  }
  return organizer.organize({
    repository,
    categories: categories
      .filter((category) => category.enabled)
      .map((category) => ({
        id: category.id,
        name: category.name,
        parentId: category.parentId,
        path: categoryPath(category, categories),
        // 用户写的分类说明交给 AI，按说明分类
        ...(category.note ? { note: category.note } : {}),
      })),
  });
}

function renderLogin(): string {
  return renderDocument(`
    <main class="centered-content">
      <section class="login-card" aria-labelledby="login-title">
        <p class="eyebrow">你的开源项目库</p>
        <h1 id="login-title">登录 HiGitHub</h1>
        <p class="empty-description">用你自己的 GitHub 账号登录，进来就是你自己的收藏空间。</p>
        <a class="button button-primary" href="/login/github">使用 GitHub 登录</a>
      </section>
    </main>`);
}

interface NavData {
  categories: Category[];
  collections: Collection[];
  /** 当前页面的查询串，操作完原样带回来，人不会被弹回全部收藏 */
  returnQuery?: string | undefined;
  activeCategoryId?: string | undefined;
  active?:
    "library" | "friends" | "imports" | "archive" | "settings" | undefined;
}

interface CaptureState {
  open?: boolean | undefined;
  repositoryUrl?: string | undefined;
  errorMessage?: string | undefined;
}

const iconPaths = {
  plus: "M12 4.5v15m7.5-7.5h-15",
  search:
    "M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z",
  import:
    "M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3",
  archive:
    "M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25a1.125 1.125 0 001.125-1.125v-1.5A1.125 1.125 0 0020.625 3.75H3.375A1.125 1.125 0 002.25 4.875v1.5c0 .621.504 1.125 1.125 1.125z",
  settings:
    "M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75",
  more: "M6.75 12h.008v.008H6.75V12zm5.25 0h.008v.008H12V12zm5.25 0h.008v.008h-.008V12z",
  edit: "M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.624 4.624 0 01-1.897 1.13L6 18l.8-2.685a4.624 4.624 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10",
  "arrow-up": "M12 19.5v-15m0 0l-6.75 6.75M12 4.5l6.75 6.75",
  "arrow-down": "M12 4.5v15m0 0l6.75-6.75M12 19.5l-6.75-6.75",
  trash:
    "M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397M4.772 5.79c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0",
  logout:
    "M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75",
  friends:
    "M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z",
  sparkles:
    "M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z",
  bolt: "M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z",
  lightbulb:
    "M12 18v-5.25m0 0a6.01 6.01 0 001.5-.189m-1.5.189a6.01 6.01 0 01-1.5-.189m3.75 7.478a12.06 12.06 0 01-4.5 0m3.75 2.383a14.406 14.406 0 01-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 10-7.517 0c.85.493 1.509 1.333 1.509 2.316V18",
  link: "M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244",
  tag: "M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 005.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 009.568 3zM6 6h.008v.008H6V6z",
  code: "M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5",
  folder:
    "M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z",
  grid: "M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z",
  list: "M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z",
  image:
    "M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z",
  swatch:
    "M4.098 19.902a3.75 3.75 0 005.304 0l6.401-6.402M6.75 21A3.75 3.75 0 013 17.25V4.125C3 3.504 3.504 3 4.125 3h5.25c.621 0 1.125.504 1.125 1.125v4.072M6.75 21a3.75 3.75 0 003.75-3.75V8.197M6.75 21h13.125c.621 0 1.125-.504 1.125-1.125v-5.25c0-.621-.504-1.125-1.125-1.125h-4.072M10.5 8.197l2.88-2.88c.438-.439 1.15-.439 1.59 0l3.712 3.713c.44.44.44 1.152 0 1.59l-2.879 2.88M6.75 17.25h.008v.008H6.75v-.008z",
  refresh:
    "M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99",
} as const;

function icon(name: keyof typeof iconPaths): string {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${iconPaths[name]}"></path></svg>`;
}

function renderShell(input: {
  user: AuthenticatedUser;
  nav: NavData;
  content: string;
  header?: string | undefined;
  capture?: CaptureState | undefined;
  refreshSeconds?: number | undefined;
  pageScript?: PageScript | undefined;
}): string {
  return renderDocument(
    `<div class="app-shell">
      ${renderSidebar(input.user, input.nav, input.capture)}
      <div class="content-column">
        ${input.header ?? ""}
        <main class="content-main">${input.content}</main>
      </div>
      ${renderMobileTabbar(input.nav)}
    </div>`,
    { refreshSeconds: input.refreshSeconds, pageScript: input.pageScript }
  );
}

/**
 * 主要页面清单，侧栏底部和手机底部导航共用这一份：完整名字给侧栏，短名字给手机底部。
 * 「收藏库」在侧栏里就是上面的分类树，所以侧栏底部不再单列。
 */
const mainPages: Array<{
  href: string;
  label: string;
  shortLabel: string;
  key: NonNullable<NavData["active"]>;
  icon: keyof typeof iconPaths;
}> = [
  {
    href: "/",
    label: "收藏库",
    shortLabel: "收藏库",
    key: "library",
    icon: "grid",
  },
  {
    href: "/friends",
    label: "好朋友的收藏",
    shortLabel: "好朋友",
    key: "friends",
    icon: "friends",
  },
  {
    href: "/imports",
    label: "同步 Stars",
    shortLabel: "同步",
    key: "imports",
    icon: "import",
  },
  {
    href: "/archive",
    label: "归档",
    shortLabel: "归档",
    key: "archive",
    icon: "archive",
  },
  {
    href: "/settings/data",
    label: "设置",
    shortLabel: "设置",
    key: "settings",
    icon: "settings",
  },
];

/** 手机上的底部导航：侧栏收起后，主要页面从这里去；电脑宽度下不出现 */
function renderMobileTabbar(nav: NavData): string {
  return `<nav class="mobile-tabbar" aria-label="主要页面">${mainPages
    .map(
      (page) =>
        `<a class="tab-item" href="${page.href}"${nav.active === page.key ? ' aria-current="page"' : ""}>${icon(page.icon)}<span>${page.shortLabel}</span></a>`
    )
    .join("")}</nav>`;
}

function renderSidebar(
  user: AuthenticatedUser,
  nav: NavData,
  capture?: CaptureState
): string {
  const sidebarPages = mainPages
    .filter((page) => page.key !== "library")
    .map(
      (page) =>
        `<li><a class="nav-item${nav.active === page.key ? " is-active" : ""}" href="${page.href}">${icon(page.icon)}<span>${escapeHtml(page.label)}</span></a></li>`
    )
    .join("");
  // 在哪一页就去哪一页的搜索框；没有搜索框的页面去收藏库的
  const searchHrefForPage = `${nav.active === "friends" ? "/friends" : "/"}#search`;
  return `<aside class="sidebar">
    <a class="brand" href="/" aria-label="HiGitHub 首页">HiGitHub</a>
    <a class="icon-button mobile-search" href="${searchHrefForPage}" data-focus-search title="搜索" aria-label="搜索">${icon("search")}</a>
    <details class="capture-toggle"${capture?.open ? " open" : ""}>
      <summary class="capture-summary" aria-label="收藏项目">${icon("plus")}<span>收藏项目</span></summary>
      <form class="capture-form" action="/repositories/preview" method="post">
        <label class="visually-hidden" for="repository-url">GitHub 仓库链接</label>
        <input id="repository-url" name="repositoryUrl" type="url" inputmode="url" required placeholder="粘贴 GitHub 仓库链接" value="${escapeHtml(capture?.repositoryUrl ?? "")}">
        <button class="button button-primary" type="submit">开始收藏</button>
        ${capture?.errorMessage ? `<p class="form-error" role="alert">${escapeHtml(capture.errorMessage)}</p>` : ""}
      </form>
    </details>
    ${renderCategoryTree(nav)}
    <nav class="sidebar-footer" aria-label="其他功能">
      <ul class="nav-list">
        ${sidebarPages}
        <li><form action="/logout" method="post"><button class="nav-item" type="submit">${icon("logout")}<span>退出登录</span></button></form></li>
      </ul>
      <div class="account-row">
        ${user.avatarUrl ? `<img class="account-avatar" src="${escapeHtml(user.avatarUrl)}" alt="" width="24" height="24" loading="lazy">` : `<span class="account-avatar account-avatar-fallback" aria-hidden="true">${escapeHtml(user.login.slice(0, 1).toLocaleUpperCase())}</span>`}
        <span class="account-name">${escapeHtml(user.login)}</span>
      </div>
    </nav>
  </aside>`;
}

function renderPageHeader(
  title: string,
  options: { backHref?: string; backLabel?: string } = {}
): string {
  return `<header class="content-header">
    <a class="control-button back-link" href="${options.backHref ?? "/"}">← ${escapeHtml(options.backLabel ?? "收藏库")}</a>
    ${title ? `<h1 class="page-title">${escapeHtml(title)}</h1>` : ""}
  </header>`;
}

function renderLibrary(
  user: AuthenticatedUser,
  nav: NavData,
  view: LibraryView,
  options: {
    saved?: boolean;
    errorMessage?: string | undefined;
    notice?: string | undefined;
    repositoryUrl?: string | undefined;
    limit?: number;
  } = {}
): string {
  return renderShell({
    user,
    nav,
    capture: {
      open: Boolean(options.errorMessage || options.repositoryUrl),
      repositoryUrl: options.repositoryUrl,
      errorMessage: options.errorMessage,
    },
    header: view.allCollections.length
      ? renderSearchControls(view.search, nav, {
          showConditions: false,
          layout: view.layout,
        })
      : "",
    pageScript: "library",
    content: `
      ${options.saved ? '<p class="success-message" role="status">收藏成功，项目已加入收藏库。</p>' : ""}
      ${options.notice ? `<p class="form-error" role="alert">${escapeHtml(options.notice)}</p>` : ""}
      <h1 class="visually-hidden">收藏库</h1>
      ${renderLibraryResults(view, options.limit ?? pageSize)}
      <p class="visually-hidden" role="status" aria-live="polite" data-results-status></p>`,
  });
}

function renderCategoryTree(nav: NavData): string {
  const { categories, collections, activeCategoryId } = nav;
  const enabled = categories.filter((category) => category.enabled);
  const roots = enabled.filter((category) => !category.parentId);
  const collectionCount = (category: Category): number => {
    const categoryIds = new Set([
      category.id,
      ...enabled
        .filter((candidate) => candidate.parentId === category.id)
        .map((candidate) => candidate.id),
    ]);
    return collections.filter((collection) =>
      categoryIds.has(collection.category.id)
    ).length;
  };
  const link = (category: Category, href: string, label: string): string =>
    `<a class="category-link ${toneClass(category.color)}${activeCategoryId === category.id ? " is-active" : ""}" href="${href}" data-category-id="${escapeHtml(category.id)}">${renderCategoryIcon(category)}<span class="sidebar-label">${escapeHtml(label)}</span><span class="tree-count">${collectionCount(category)}</span></a>`;
  // 有子分类的挂折叠开关，没有的用等宽占位保持文字对齐
  const node = (category: Category, children: Category[]): string => {
    const href = `/?categoryId=${encodeURIComponent(category.id)}`;
    const isRoot = !category.parentId;
    const menu = renderRowMenu(category, isRoot, nav.returnQuery ?? "");
    if (!children.length) {
      return `<li class="tree-node">
        <div class="tree-row"><span class="tree-toggle is-empty" aria-hidden="true"></span>${link(category, href, category.name)}${menu}</div>
      </li>`;
    }
    const toggleId = `tree-${category.id}`;
    // 默认展开：无 JS 时折叠状态存不住，页面一跳转就会重置，
    // 所以以「全部可见」为默认，折叠只作为当次浏览的临时收起
    return `<li class="tree-node">
      <input class="tree-toggle-input" type="checkbox" id="${escapeHtml(toggleId)}" checked>
      <div class="tree-row">
        <label class="tree-toggle" for="${escapeHtml(toggleId)}" aria-label="展开或折叠「${escapeHtml(category.name)}」">${chevronIcon}</label>
        ${link(category, href, category.name)}
        ${menu}
      </div>
      <ul class="subcategory-list">${children.map((child) => node(child, [])).join("")}</ul>
    </li>`;
  };
  const items = roots
    .map((root) =>
      node(
        root,
        enabled.filter((category) => category.parentId === root.id)
      )
    )
    .join("");
  return `<nav class="sidebar-tree" aria-label="收藏分类">
    <div class="sidebar-heading">
      <span class="sidebar-heading-label">分类</span>
      <span class="sidebar-heading-actions">
        <a class="icon-button" href="/settings/categories" title="管理分类：重命名、排序、停用与启用" aria-label="管理分类：重命名、排序、停用与启用">${icon("settings")}</a>
        ${renderAddCategoryForm("新增一级分类", undefined, nav.returnQuery ?? "")}
      </span>
    </div>
    <ul class="category-tree">
      <li class="tree-node">
        <div class="tree-row"><span class="tree-toggle is-empty" aria-hidden="true"></span><a class="category-link${nav.active === "library" && !activeCategoryId ? " is-active" : ""}" href="/">${renderAllCollectionsIcon()}<span class="sidebar-label">全部收藏</span><span class="tree-count">${collections.length}</span></a></div>
      </li>
      ${items}
    </ul>
  </nav>`;
}

const chevronIcon = `<svg class="chevron" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clip-rule="evenodd"></path></svg>`;

// 行内新增分类：原生 details 弹层，无需跳转管理页
const libraryQueryKeys = [
  "q",
  "categoryId",
  "language",
  "sort",
  "usageTag",
  "techTag",
];

/** 把回传的查询串按白名单重建成收藏库地址；removedCategoryId 用于删掉刚被删的筛选条件 */
function libraryLocation(returnQuery: string, removedCategoryId = ""): string {
  const incoming = new URLSearchParams(returnQuery);
  const kept = new URLSearchParams();
  for (const key of libraryQueryKeys) {
    for (const value of incoming.getAll(key)) {
      if (key === "categoryId" && value === removedCategoryId) continue;
      if (value) kept.append(key, value);
    }
  }
  const query = kept.toString();
  return query ? `/?${query}` : "/";
}

function renderRowMenu(
  category: Category,
  isRoot: boolean,
  returnQuery: string
): string {
  const name = escapeHtml(category.name);
  const id = escapeHtml(category.id);
  // 总是带上，即使现在没有条件：首页脚本换过条件后会改它，操作完回到当时那一屏
  const returnField = `<input type="hidden" name="returnQuery" value="${escapeHtml(returnQuery)}">`;
  const hidden = `<input type="hidden" name="categoryId" value="${id}"><input type="hidden" name="returnTo" value="/">${returnField}`;
  const action = (
    href: string,
    extraFields: string,
    iconName: Parameters<typeof icon>[0],
    label: string,
    danger = false
  ): string =>
    `<li><form action="${href}" method="post">${hidden}${extraFields}<button class="row-menu-item${danger ? " row-menu-danger" : ""}" type="submit">${icon(iconName)}<span>${label}</span></button></form></li>`;
  // 需要输入的两项做成二级折叠：菜单默认只有一竖排动作，点了才出输入框
  const withInput = (
    href: string,
    extraFields: string,
    iconName: Parameters<typeof icon>[0],
    label: string,
    fieldId: string,
    value: string,
    placeholder: string
  ): string =>
    `<li><details class="row-menu-sub">
      <summary class="row-menu-item">${icon(iconName)}<span>${label}</span></summary>
      <form class="row-menu-form" action="${href}" method="post">
        ${hidden}${extraFields}
        <label class="visually-hidden" for="${fieldId}">${label}「${name}」</label>
        <input id="${fieldId}" name="name" value="${value}" required maxlength="30" placeholder="${placeholder}">
        <button class="button button-quiet" type="submit">确定</button>
      </form>
    </details></li>`;
  return `<details class="row-menu" data-category-id="${id}">
    <summary class="icon-button row-menu-trigger" title="「${name}」的操作" aria-label="「${name}」的操作">${icon("more")}</summary>
    <div class="row-menu-body">
      <ul class="row-menu-list">
        ${withInput("/settings/categories/rename", "", "edit", "改名", `rename-row-${id}`, name, "分类名称")}
        ${isRoot ? withInput("/settings/categories/add", `<input type="hidden" name="parentId" value="${id}">`, "plus", "新建子分类", `add-row-${id}`, "", "子分类名称") : ""}
        <li><details class="row-menu-sub">
          <summary class="row-menu-item">${icon("swatch")}<span>颜色和图标</span></summary>
          <form class="row-menu-form row-menu-appearance" action="/settings/categories/appearance" method="post">
            ${hidden}${renderAppearancePicker(category)}
            <button class="button button-quiet" type="submit">确定</button>
          </form>
        </details></li>
        ${action("/settings/categories/move", '<input type="hidden" name="direction" value="up">', "arrow-up", "上移")}
        ${action("/settings/categories/move", '<input type="hidden" name="direction" value="down">', "arrow-down", "下移")}
        <li><details class="row-menu-sub">
          <summary class="row-menu-item row-menu-danger">${icon("trash")}<span>删除</span></summary>
          <div class="row-menu-confirm">
            <p>删除本分类，该分类下所有的项目会移动到「其他」分类，收藏不会丢。</p>
            <form action="/settings/categories/delete" method="post">${hidden}<button class="button button-secondary row-menu-danger" type="submit">确认删除</button></form>
          </div>
        </details></li>
      </ul>
    </div>
  </details>`;
}

function renderAddCategoryForm(
  label: string,
  parentId?: string,
  returnQuery = ""
): string {
  return `<details class="add-category">
    <summary class="icon-button" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">+</summary>
    <form class="add-category-form" action="/settings/categories/add" method="post">
      <input type="hidden" name="returnTo" value="/">
      <input type="hidden" name="returnQuery" value="${escapeHtml(returnQuery)}">
      ${parentId ? `<input type="hidden" name="parentId" value="${escapeHtml(parentId)}">` : ""}
      <input name="name" required maxlength="30" aria-label="${escapeHtml(label)}" placeholder="${parentId ? "子分类名称" : "分类名称"}">
      <button class="button button-quiet" type="submit">添加</button>
    </form>
  </details>`;
}

function renderSearchControls(
  search: CollectionSearch,
  nav: NavData,
  options: {
    action?: "/" | "/friends";
    source?: Collection[];
    /** 收藏库的条件在结果区里显示成小块，这里就不再重复一行文字 */
    showConditions?: boolean;
    /** 只有收藏库首页有卡片 / 列表两种视图 */
    layout?: LibraryLayout;
  } = {}
): string {
  const action = options.action ?? "/";
  const showConditions = options.showConditions ?? true;
  const all = options.source ?? nav.collections;
  const languages = uniqueSorted(
    all.flatMap((item) =>
      item.repository.primaryLanguage ? [item.repository.primaryLanguage] : []
    )
  );
  const hasTags = all.some(
    (item) =>
      item.organization.usageTags.length || item.organization.techTags.length
  );
  const conditions = searchConditions(search, nav.categories)
    .map(({ label }) => label)
    .join("、");
  const hasConditions = hasSearchConditions(search);
  // 下拉框之外的当前条件放进隐藏字段，没有脚本时提交表单也不会丢
  const hidden = [
    ["categoryId", search.categoryId],
    ["view", options.layout === "list" ? "list" : undefined],
    ...(search.usageTags ?? []).map((tag) => ["usageTag", tag]),
    ...(search.techTags ?? []).map((tag) => ["techTag", tag]),
  ]
    .filter(([, value]) => value)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${name}" value="${escapeHtml(value ?? "")}">`
    )
    .join("");
  return `<header class="content-header">
    <form class="search-form" action="${action}" method="get">
      <div class="search-field">
        ${icon("search")}
        <input id="search" name="q" type="search" value="${escapeHtml(search.query ?? "")}" placeholder="搜索用途、能力或项目名…" aria-label="关键词">
      </div>
      <div class="controls-group">
        <select name="language" aria-label="主要语言"><option value="">全部语言</option>${languages
          .map(
            (language) =>
              `<option value="${escapeHtml(language)}"${search.language === language ? " selected" : ""}>${escapeHtml(language)}</option>`
          )
          .join("")}</select>
        <span class="separator" aria-hidden="true"></span>
        <select name="sort" aria-label="排序">
          <option value="recent"${search.sort === "recent" ? " selected" : ""}>最近收藏</option>
          <option value="stars"${search.sort === "stars" ? " selected" : ""}>Stars 最多</option>
          <option value="name"${search.sort === "name" ? " selected" : ""}>名称排序</option>
        </select>
        ${
          hasTags
            ? `<span class="separator" aria-hidden="true"></span>
        ${renderTagFilter({ path: action, search, layout: options.layout ?? "cards", collections: all })}`
            : ""
        }
        ${options.layout ? `<span class="separator" aria-hidden="true"></span>${renderViewToggle(search, options.layout)}` : ""}
        <span class="separator" aria-hidden="true" data-manual-submit></span>
        <button class="control-button" type="submit" data-manual-submit>筛选</button>
        ${hasConditions && showConditions ? `<a class="control-button" href="${action}">清空全部条件</a>` : ""}
      </div>
      ${hidden}
    </form>
    ${conditions && showConditions ? `<p class="current-conditions">当前条件：${escapeHtml(conditions)}</p>` : ""}
  </header>`;
}

/** 卡片 / 紧凑列表切换：普通链接，切过去条件不变 */
function renderViewToggle(
  search: CollectionSearch,
  layout: LibraryLayout
): string {
  const option = (
    value: LibraryLayout,
    iconName: "grid" | "list",
    label: string
  ) =>
    `<a class="control-button view-option" href="${escapeHtml(searchHref("/", search, { layout: value }))}" data-view="${value}"${layout === value ? ' aria-current="true"' : ""} title="${label}">${icon(iconName)}<span class="visually-hidden">${label}</span></a>`;
  return `<div class="view-toggle" role="group" aria-label="显示方式">${option("cards", "grid", "卡片")}${option("list", "list", "紧凑列表")}</div>`;
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function categoryPath(category: Category, categories: Category[]): string {
  if (!category.parentId) return category.name;
  const parent = categories.find(
    (candidate) => candidate.id === category.parentId
  );
  return parent ? `${parent.name} / ${category.name}` : category.name;
}

function renderRepositoryPreview(
  user: AuthenticatedUser,
  nav: NavData,
  repository: RepositorySnapshot,
  state: { draftId?: string; errorMessage?: string; pending?: boolean } = {}
): string {
  const topics = repository.topics.length
    ? repository.topics
        .map((topic) => `<li class="tag">${escapeHtml(topic)}</li>`)
        .join("")
    : '<li class="muted-value">暂无 Topics</li>';
  return renderShell({
    user,
    nav,
    refreshSeconds: state.pending ? 3 : undefined,
    header: renderPageHeader(repository.fullName, {
      backHref: "/",
      backLabel: "收藏库",
    }),
    content: `
        <article class="preview-card" aria-labelledby="preview-title">
          <h2 id="preview-title" class="preview-title">仓库事实预览</h2>
          <p class="empty-description">${escapeHtml(repository.description ?? "GitHub 没有提供项目描述")}</p>
          ${state.pending ? '<p class="pending-status" role="status">AI 正在整理这个仓库，整理完成后本页会自动显示结果…</p>' : ""}
          <dl class="metadata-grid">
            <div><dt>主要语言</dt><dd>${escapeHtml(repository.primaryLanguage ?? "未标注")}</dd></div>
            <div><dt>许可证</dt><dd>${escapeHtml(repository.license?.spdxId ?? "未标注")}</dd></div>
            <div><dt>Stars</dt><dd>${repository.stars.toLocaleString("zh-CN")}</dd></div>
            <div><dt>状态</dt><dd>${repository.archived ? "已归档" : "活跃"}</dd></div>
            <div><dt>更新时间</dt><dd><time datetime="${escapeHtml(repository.updatedAt)}">${escapeHtml(repository.updatedAt.slice(0, 10))}</time></dd></div>
          </dl>
          <h3 class="section-title">Topics</h3>
          <ul class="tag-list">${topics}</ul>
          ${state.errorMessage ? `<p class="form-error" role="alert">${escapeHtml(state.errorMessage)}</p>` : ""}
          <div class="preview-actions">
            ${state.draftId && !state.pending ? `<form action="/drafts/${encodeURIComponent(state.draftId)}/regenerate" method="post"><button class="button button-primary" type="submit">让 AI 重新整理</button></form>` : ""}
            <a class="button button-secondary" href="${escapeHtml(repository.canonicalUrl)}" target="_blank" rel="noreferrer">打开 GitHub</a>
          </div>
        </article>`,
  });
}

function renderOrganizationPreview(
  user: AuthenticatedUser,
  nav: NavData,
  draft: CollectionDraft,
  errorMessage?: string,
  form?: URLSearchParams
): string {
  const categories = nav.categories;
  if (!draft.organization) {
    return renderRepositoryPreview(user, nav, draft.repository, {
      draftId: draft.id,
      errorMessage: errorMessage ?? "AI 整理结果尚未生成",
    });
  }
  const organization = draft.organization;
  const selectedCategoryId = form?.get("categoryId") ?? organization.categoryId;
  const categoryOptions = categories
    .filter((category) => category.enabled)
    .map(
      (category) =>
        `<option value="${escapeHtml(category.id)}"${category.id === selectedCategoryId ? " selected" : ""}>${escapeHtml(categoryPath(category, categories))}</option>`
    )
    .join("");
  return renderShell({
    user,
    nav,
    header: renderPageHeader(draft.repository.fullName, {
      backHref: "/",
      backLabel: "收藏库",
    }),
    content: `
        <article class="preview-card" aria-labelledby="organization-title">
          <h2 id="organization-title" class="preview-title">AI 整理预览</h2>
          <p class="one-line">${escapeHtml(organization.oneLine)}</p>
          <p class="empty-description">${escapeHtml(organization.detailedSummary)}</p>
          <dl class="metadata-grid">
            <div><dt>主要语言</dt><dd>${escapeHtml(draft.repository.primaryLanguage ?? "未标注")}</dd></div>
            <div><dt>许可证</dt><dd>${escapeHtml(draft.repository.license?.spdxId ?? "未标注")}</dd></div>
            <div><dt>Stars</dt><dd>${draft.repository.stars.toLocaleString("zh-CN")}</dd></div>
            <div><dt>仓库状态</dt><dd>${draft.repository.archived ? "已归档" : "活跃"}</dd></div>
          </dl>
          <section class="detail-section"><h2>核心能力</h2>${renderTextList(organization.capabilities)}</section>
          <section class="detail-section"><h2>适用场景</h2>${renderTextList(organization.scenarios)}</section>
          ${organization.newCategorySuggestion ? `<p class="suggestion">分类建议：${escapeHtml(organization.newCategorySuggestion)}</p>` : ""}
          ${errorMessage ? `<p class="form-error" role="alert">${escapeHtml(errorMessage)}</p>` : ""}
          <form action="/drafts/${encodeURIComponent(draft.id)}/save" method="post">
            <label class="field-label" for="category">分类</label>
            <select id="category" name="categoryId">${categoryOptions}</select>
            ${renderTagFields("usageTag", "用途标签", organization.usageTags, form)}
            ${renderTagFields("techTag", "技术标签", organization.techTags, form)}
            <div class="preview-actions"><button class="button button-primary" type="submit">确认收藏</button></div>
          </form>
          <div class="secondary-actions">
            <form action="/drafts/${encodeURIComponent(draft.id)}/regenerate" method="post"><button class="button button-secondary" type="submit">重新生成</button></form>
            <form action="/drafts/${encodeURIComponent(draft.id)}/cancel" method="post"><button class="button button-secondary" type="submit">取消</button></form>
          </div>
        </article>`,
  });
}

function renderExistingCollection(
  user: AuthenticatedUser,
  nav: NavData,
  collection: Collection,
  coverSrc: string | undefined
): string {
  return renderShell({
    user,
    nav,
    header: renderPageHeader("已经收藏过了"),
    content: `
        <p class="success-message" role="status">这个项目已经收藏过了，没有再次调用 AI。</p>
        <section class="collection-grid">${renderLibraryCard(collection, { sort: "recent" }, coverSrc)}</section>`,
  });
}

function renderFriends(
  user: AuthenticatedUser,
  nav: NavData,
  items: SharedCollection[],
  allItems: SharedCollection[],
  search: CollectionSearch,
  coverUrls: Map<number, string>
): string {
  const hasConditions = hasSearchConditions(search);
  const cards = items
    .map(({ owner, collection }) =>
      renderCollectionCard(collection, {
        link: { href: collection.repository.canonicalUrl, external: true },
        tagHref: (kind, tag) =>
          searchHref("/friends", withTag({ sort: "recent" }, kind, tag)),
        coverSrc: coverUrls.get(collection.id),
        note: `${owner.name ?? owner.login} 收藏的`,
        actions: `<form action="/repositories/preview" method="post"><input type="hidden" name="repositoryUrl" value="${escapeHtml(collection.repository.canonicalUrl)}"><button class="button button-quiet" type="submit">我也收藏</button></form>`,
      })
    )
    .join("");
  const emptyText = hasConditions
    ? "换个词或清空条件再看看。"
    : "等其他人在设置里打开「分享我的收藏」，他们的收藏就会出现在这里。";
  return renderShell({
    user,
    nav,
    header: renderSearchControls(search, nav, {
      action: "/friends",
      source: allItems.map((item) => item.collection),
    }),
    content: `
      <h1 class="visually-hidden">好朋友的收藏</h1>
      <p class="empty-description">这里只显示别人公开出来、而你还没有收藏过的项目。</p>
      ${cards ? `<section class="collection-grid">${cards}</section>` : `<section class="no-results"><h2>${hasConditions ? "当前条件没有匹配项目" : "还没有人公开收藏"}</h2><p>${emptyText}</p>${hasConditions ? '<a class="button button-secondary" href="/friends">清空全部条件</a>' : ""}</section>`}`,
  });
}

function renderCollectionDetail(
  user: AuthenticatedUser,
  nav: NavData,
  collection: Collection,
  related: { items: RelatedCollection[]; coverUrls: Map<number, string> },
  options: {
    cover?: CoverInfo | undefined;
    /** 封面任务的情况：在不在找、失败原因；存着哪几种封面；能不能让 AI 画 */
    coverState?: {
      task: CoverTask | null;
      sources: CoverSource[];
      canGenerate: boolean;
    };
    notice?: string;
    edit?: { form?: URLSearchParams };
    /** 直接打开的详情页：封面还在找时自动刷新，好了自动换上 */
    live?: boolean;
  } = {}
): string {
  const categories = nav.categories;
  const coverTask = options.coverState?.task;
  const coverDrawing = coverTask?.status === "processing";
  const coverPending = coverDrawing || coverTask?.status === "waiting";
  // 正在画的那一会儿（半分钟左右）页面自动刷新；排队的可能要等很久，只写一句，不一直刷
  const coverStatus = coverDrawing
    ? `<p class="pending-status" role="status">${coverTask?.regenerate ? "正在让 AI 画封面" : "正在找封面：先看作者设置的封面，没有就用 README 里的第一张图"}，好了本页会自动换上…</p>`
    : coverPending
      ? '<p class="pending-status" role="status">封面在排队，前面还有别的收藏，轮到了会自动画好。</p>'
      : coverTask?.status === "failed"
        ? `<p class="form-error" role="status">封面没生成成功：${escapeHtml(coverTask.errorMessage ?? "原因不明")}</p>`
        : "";
  const sources = options.coverState?.sources ?? [];
  const uploaded = sources[0] === "upload";
  // 「重新生成」：用的是自己上传的封面时不显示（画了也被盖住）；正在排队或在画时不显示（免得画两张）；
  // 没配生图接口时告诉他去哪里填
  const regenerateItem =
    uploaded || coverPending
      ? ""
      : options.coverState?.canGenerate
        ? `<form action="/collections/${collection.id}/cover/regenerate" method="post"><button class="detail-menu-item" type="submit">${icon("image")}<span>重新生成封面</span></button></form>`
        : `<a class="detail-menu-item" href="/settings/data#cover-generation">${icon("image")}<span>重新生成封面要先填好生图接口</span></a>`;
  const { repository, organization, category } = collection;
  const form = options.edit?.form;
  const edit = options.edit
    ? `<form id="collection-edit" action="/collections/${collection.id}/edit" method="post">
        <label class="field-label" for="collection-one-line">简介</label>
        <input class="collection-edit-input" id="collection-one-line" name="oneLine" type="text" required maxlength="${Math.max(maxCollectionOneLineLength, organization.oneLine.length)}" value="${escapeHtml(form?.get("oneLine") ?? organization.oneLine)}">
        ${renderTagFields("usageTag", "用途标签", organization.usageTags, form)}
        ${renderTagFields("techTag", "技术标签", organization.techTags, form)}
        <div class="preview-actions">
          <button class="button button-secondary" type="submit">保存修改</button>
          <a class="button button-secondary" href="/collections/${collection.id}">取消</a>
        </div>
      </form>`
    : '<div><a class="button button-secondary" href="?edit=1#collection-edit">编辑简介和标签</a></div>';
  // 标签点了回收藏库首页，按这个标签筛选
  const libraryTagHref = (kind: TagKind, tag: string) =>
    searchHref("/", withTag({ sort: "recent" }, kind, tag));
  const tagLink = (kind: TagKind, tag: string) =>
    `<li><a class="tag" href="${escapeHtml(libraryTagHref(kind, tag))}">${escapeHtml(tag)}</a></li>`;
  const tags = [
    ...organization.usageTags.map((tag) => tagLink("usageTag", tag)),
    ...organization.techTags.map((tag) => tagLink("techTag", tag)),
  ].join("");
  const topics = repository.topics.length
    ? repository.topics
        .map((topic) => `<li class="tag">${escapeHtml(topic)}</li>`)
        .join("")
    : '<li class="muted-value">暂无 Topics</li>';
  // 语言、星数这些客观事实压成名字下面的一行小字
  const facts = [
    `<span class="fact"><span class="star-icon" aria-hidden="true">★</span>${repository.stars.toLocaleString("zh-CN")}</span>`,
    repository.primaryLanguage
      ? `<span class="fact">${renderLanguage(repository.primaryLanguage)}</span>`
      : "",
    repository.license
      ? `<span class="fact">${escapeHtml(repository.license.spdxId)}</span>`
      : "",
    `<span class="fact">GitHub 更新于 ${escapeHtml(repository.updatedAt.slice(0, 10))}</span>`,
    `<span class="fact">收藏于 ${escapeHtml(collection.collectedAt.slice(0, 10))}</span>`,
    // 正常状态不值得说；只有仓库被 GitHub 归档这种异常才提醒
    repository.archived
      ? `<span class="fact fact-warning">GitHub 已归档</span>`
      : "",
  ]
    .filter(Boolean)
    .join('<span class="fact-divider" aria-hidden="true">·</span>');
  const avatar = repository.ownerAvatarUrl
    ? `<img class="detail-avatar" src="${escapeHtml(repository.ownerAvatarUrl)}" alt="" loading="lazy" data-hide-when-broken>`
    : "";
  const moveOptions = categories
    .filter((item) => item.enabled)
    .map(
      (item) =>
        `<option value="${escapeHtml(item.id)}"${item.id === category.id ? " selected" : ""}>${escapeHtml(categoryPath(item, categories))}</option>`
    )
    .join("");
  // 主按钮只有「打开 GitHub」一个，别的操作收进「⋯」
  const menu = `<details class="detail-menu">
    <summary class="button button-secondary detail-menu-trigger" title="更多操作" aria-label="更多操作">${icon("more")}</summary>
    <div class="detail-menu-body">
      <form class="detail-move" action="/collections/${collection.id}/category" method="post">
        <label for="move-category">移到其他分类</label>
        <div class="detail-move-row"><select id="move-category" name="categoryId">${moveOptions}</select><button class="button button-secondary" type="submit">移动</button></div>
      </form>
      <form class="detail-move" action="/collections/${collection.id}/cover" method="post" enctype="multipart/form-data">
        <span class="detail-move-label">换封面</span>
        <div class="detail-move-row"><label class="button button-secondary file-picker">${icon("image")}<span>选择图片</span><input class="file-picker-input" id="cover-file" type="file" name="cover" accept="${coverUpload.accept}" required data-file-name-target="cover-file-name"></label><button class="button button-secondary" type="submit">上传</button></div>
        <span class="file-name" id="cover-file-name" data-empty-text="还没选图片。支持 ${coverUpload.hint}">还没选图片。支持 ${coverUpload.hint}</span>
      </form>
      ${options.cover?.source === "upload" ? `<form action="/collections/${collection.id}/cover/remove" method="post"><button class="detail-menu-item" type="submit">${icon("image")}<span>恢复默认封面</span></button></form>` : ""}
      ${regenerateItem}
      ${sources[0] === "ai" && sources.length > 1 ? `<form action="/collections/${collection.id}/cover/use-original" method="post"><button class="detail-menu-item" type="submit">${icon("image")}<span>换回原来的封面</span></button></form>` : ""}
      <form action="/collections/${collection.id}/reorganize" method="post"><button class="detail-menu-item" type="submit">${icon("refresh")}<span>让 AI 重新整理</span></button></form>
      <form action="/collections/${collection.id}/archive" method="post"><button class="detail-menu-item" type="submit">${icon("archive")}<span>归档</span></button></form>
    </div>
  </details>`;
  const panel = (
    title: string,
    iconName: "bolt" | "lightbulb",
    items: string[]
  ) =>
    `<section class="detail-panel"><h2>${icon(iconName)}${title}</h2>${renderTextList(items)}</section>`;
  // 相关收藏用首页那种卡片，顶上的小字写它和这条的共同点
  const relatedSection = related.items.length
    ? `<section class="detail-related" aria-labelledby="related-title">
        <h2 id="related-title">相关收藏</h2>
        <div class="collection-grid">${related.items
          .map((item) =>
            renderCollectionCard(item.collection, {
              link: { href: `/collections/${item.collection.id}` },
              tagHref: libraryTagHref,
              coverSrc: related.coverUrls.get(item.collection.id),
              ...(item.reasons.length
                ? { note: `共同点：${item.reasons.join(" · ")}` }
                : {}),
            })
          )
          .join("")}</div>
      </section>`
    : "";
  return renderShell({
    user,
    nav,
    header: renderPageHeader(""),
    pageScript: "detail",
    refreshSeconds: options.live && coverDrawing ? 10 : undefined,
    content: `
        ${options.notice ? `<p class="form-error" role="alert">${escapeHtml(options.notice)}</p>` : ""}
        <article class="collection-detail ${toneClass(category.color)}">
          <div class="detail-hero">
            ${renderCover(collection, "detail-cover", options.cover && coverUrl(options.cover))}
            <div class="detail-head">
              <a class="detail-category" href="/?categoryId=${encodeURIComponent(category.id)}">${renderCategoryIcon(category)}<span>${escapeHtml(categoryPath(category, categories))}</span></a>
              <h1 class="detail-name">${escapeHtml(repository.name)}</h1>
              <p class="detail-owner">${avatar}<span>${escapeHtml(repository.owner)}</span></p>
              <p class="detail-one-line">${escapeHtml(organization.oneLine)}</p>
              <p class="detail-facts">${facts}</p>
              <div class="detail-actions">
                <a class="button button-primary" href="${escapeHtml(repository.canonicalUrl)}" target="_blank" rel="noreferrer">${icon("link")}打开 GitHub</a>
                ${menu}
              </div>
              ${coverStatus}
            </div>
          </div>
          <p class="detail-summary">${escapeHtml(organization.detailedSummary)}</p>
          <ul class="tag-list detail-tags">${tags}</ul>
          ${edit}
          <div class="detail-columns">
            ${panel("核心能力", "bolt", organization.capabilities)}
            ${panel("适合什么时候用", "lightbulb", organization.scenarios)}
          </div>
          <section class="readme" data-readme-src="/collections/${collection.id}/readme" aria-labelledby="readme-title">
            <div class="readme-head"><h2 id="readme-title">README</h2><a href="${escapeHtml(repository.canonicalUrl)}#readme" target="_blank" rel="noreferrer">在 GitHub 上看</a></div>
            <div class="readme-body" data-readme-body><p class="readme-status"><span class="readme-loading">正在从 GitHub 取 README…</span><span class="readme-nojs">点右上角「在 GitHub 上看」阅读 README。</span></p></div>
            <button class="readme-toggle" type="button" data-readme-toggle aria-expanded="false" hidden>展开全文</button>
          </section>
          <details class="source-details"><summary>${chevronIcon}查看 GitHub 原始信息</summary><h3>原始描述</h3><p>${escapeHtml(repository.description ?? "GitHub 没有提供项目描述")}</p><h3>Topics</h3><ul class="tag-list">${topics}</ul></details>
          ${relatedSection}
        </article>`,
  });
}

/** 封面图片的地址，带上版本号 */
function coverUrl(cover: CoverInfo): string {
  return `/covers/${cover.collectionId}?v=${cover.version}`;
}

/** README 取不到时放在原位的说明：原因，加一个去 GitHub 看的链接 */
function renderReadmeStatus(message: string, githubHref?: string): string {
  return `<div class="readme-status"><p>${escapeHtml(message)}</p>${githubHref ? `<a href="${escapeHtml(githubHref)}" target="_blank" rel="noreferrer">在 GitHub 上看</a>` : ""}</div>`;
}

function renderArchive(
  user: AuthenticatedUser,
  nav: NavData,
  collections: Collection[],
  changed: string,
  coverUrls: Map<number, string>
): string {
  const cards = collections
    .map((collection) =>
      renderCollectionCard(collection, {
        coverSrc: coverUrls.get(collection.id),
        actions: `<form action="/collections/${collection.id}/restore" method="post"><button class="button button-secondary" type="submit">恢复收藏</button></form>`,
      })
    )
    .join("");
  return renderShell({
    user,
    nav,
    header: renderPageHeader("归档项目"),
    content: `
        ${changed === "restored" ? '<p class="success-message" role="status">项目已恢复到收藏库。</p>' : ""}
        ${collections.length ? `<section class="collection-grid" aria-label="归档项目">${cards}</section>` : '<section class="no-results"><h2>归档列表为空</h2><p>归档的项目会保留全部内容，并出现在这里。</p></section>'}`,
  });
}

function renderImports(
  user: AuthenticatedUser,
  nav: NavData,
  task: ImportTask | null,
  errorMessage?: string
): string {
  const progress = task?.progress;
  const failedItems =
    task?.items.filter((item) => item.status === "failed") ?? [];
  const running = task?.status === "running";
  // 停下来的任务和跑完的任务在库里都是 completed，靠还剩没剩活儿区分
  const stopped = task?.status === "completed" && (progress?.waiting ?? 0) > 0;
  const statusTitle = running
    ? "正在导入"
    : stopped
      ? "已停止"
      : "最近一次导入";
  const control = running
    ? '<form action="/imports/stop" method="post"><button class="button button-secondary" type="submit">停止导入</button></form>'
    : stopped
      ? '<form action="/imports/resume" method="post"><button class="button button-primary" type="submit">继续导入</button></form>'
      : "";
  return renderShell({
    user,
    nav,
    refreshSeconds: running ? 10 : undefined,
    header: renderPageHeader("同步 GitHub Stars"),
    content: `
      <div class="settings-content">
        ${errorMessage ? `<p class="form-error" role="alert">${escapeHtml(errorMessage)}</p>` : ""}
        <form action="/imports/preview" method="post"><button class="button button-primary" type="submit">同步 Stars</button></form>
        ${task && progress ? `<section class="import-status" aria-labelledby="import-status-title"><h2 id="import-status-title">${statusTitle}</h2><dl class="progress-grid">${renderProgressValue("总数", progress.total)}${renderProgressValue("等待", progress.waiting)}${renderProgressValue("处理中", progress.processing)}${renderProgressValue("成功", progress.succeeded)}${renderProgressValue("失败", progress.failed)}</dl>${control}</section>` : ""}
        ${failedItems.length ? `<section class="settings-section"><h2>失败项目</h2><ul class="failure-list">${failedItems.map((item) => `<li><div><strong>${escapeHtml(item.repository.fullName)}</strong><p>${escapeHtml(failureStageLabel(item.failureStage))}：${escapeHtml(item.errorMessage ?? "未知错误")}</p><small>已重试 ${item.retryCount}/3 次</small></div><form action="/imports/items/${item.id}/retry" method="post"><button class="button button-secondary" type="submit"${item.retryCount >= 3 ? " disabled" : ""}>重试这一项</button></form></li>`).join("")}</ul></section>` : ""}
      </div>`,
  });
}

function renderImportPreview(
  user: AuthenticatedUser,
  nav: NavData,
  preview: ReturnType<ImportQueue["createPreview"]>,
  archived: Collection[]
): string {
  return renderShell({
    user,
    nav,
    header: renderPageHeader("GitHub Stars 统计", {
      backHref: "/imports",
      backLabel: "同步页面",
    }),
    content: `
        ${archived.length ? `<section class="preview-card" aria-labelledby="sync-archived-title"><h2 id="sync-archived-title" class="preview-title">已自动归档 ${archived.length} 个取消星标的项目</h2><ul class="text-list">${archived.map((collection) => `<li><a href="/collections/${collection.id}">${escapeHtml(collection.repository.fullName)}</a></li>`).join("")}</ul><p class="empty-description">它们搬进了「归档」，想找回随时恢复；手动收藏的项目不参与自动归档。</p></section>` : ""}
        <section class="preview-card" aria-labelledby="import-preview-title">
          <h2 id="import-preview-title" class="preview-title">导入前确认</h2>
          <dl class="progress-grid">${renderProgressValue("Stars 总数", preview.totalCount)}${renderProgressValue("待导入", preview.pendingCount)}${renderProgressValue("已有收藏", preview.existingCount)}${renderProgressValue("无法处理", preview.unavailableCount)}${renderProgressValue("预计 AI 调用", preview.estimatedAiCalls)}</dl>
          <p class="empty-description">只有点击确认后才会创建后台任务。已有收藏不会再次入库或调用 AI。</p>
          <form action="/imports/start" method="post"><input type="hidden" name="previewId" value="${escapeHtml(preview.id)}"><button class="button button-primary" type="submit">确认开始导入</button></form>
        </section>`,
  });
}

function renderProgressValue(label: string, value: number): string {
  return `<div><dt>${label}</dt><dd>${value.toLocaleString("zh-CN")}</dd></div>`;
}

function failureStageLabel(stage: "github" | "ai" | "save" | null): string {
  if (stage === "github") return "读取 GitHub 失败";
  if (stage === "ai") return "AI 整理失败";
  if (stage === "save") return "保存收藏失败";
  return "处理失败";
}

function renderTextList(items: string[]): string {
  return `<ul class="text-list">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function submittedTags(form: URLSearchParams, name: TagKind): string[] {
  const added = form.get(`${name}Added`) ?? "";
  return [
    ...form.getAll(name),
    ...added.split(/\r?\n/u).filter((line) => line !== ""),
  ];
}

function renderTagFields(
  name: TagKind,
  label: string,
  tags: string[],
  form?: URLSearchParams
): string {
  const checked = form?.getAll(name) ?? tags;
  const additions = `${name}Added`;
  const choices = tags
    .map(
      (tag) =>
        `<label><input type="checkbox" name="${name}" value="${escapeHtml(tag)}"${checked.includes(tag) ? " checked" : ""}> ${escapeHtml(tag)}</label>`
    )
    .join("");
  return `<fieldset>
    <legend>${label}${tags.length ? "（取消勾选即可删除）" : ""}</legend>
    ${choices ? `<div class="tag-choices">${choices}</div>` : ""}
    <div class="tag-add">
      <label class="field-label" for="${additions}">新增${label}（每行一个）</label>
      <textarea class="collection-edit-input" id="${additions}" name="${additions}" rows="2">
${escapeHtml(form?.get(additions) ?? "")}</textarea>
    </div>
  </fieldset>`;
}

function renderCategorySettings(
  user: AuthenticatedUser,
  nav: NavData,
  suggestions: ReturnType<Catalog["listCategorySuggestions"]>,
  saved = false,
  errorMessage?: string
): string {
  const categories = nav.categories;
  const activeCategories = categories.filter((category) => category.enabled);
  const rootCategories = categories.filter((category) => !category.parentId);
  const orderedCategories = rootCategories.flatMap((root) => [
    root,
    ...categories.filter((category) => category.parentId === root.id),
  ]);
  const parentOptions = rootCategories
    .filter((category) => category.enabled)
    .map(
      (category) =>
        `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`
    )
    .join("");
  const rows = orderedCategories
    .map((category) => {
      const migrationOptions = activeCategories
        .filter((target) => target.id !== category.id)
        .map(
          (target) =>
            `<option value="${escapeHtml(target.id)}">${escapeHtml(categoryPath(target, categories))}</option>`
        )
        .join("");
      const kind = category.parentId ? "子分类" : "一级分类";
      const parentDisabled = Boolean(
        category.parentId &&
        !categories.find((candidate) => candidate.id === category.parentId)
          ?.enabled
      );
      return `<li class="category-row${category.parentId ? " category-row-child" : ""}${category.enabled ? "" : " category-disabled"}">
        <details>
          <summary class="category-summary">
            ${chevronIcon}
            ${renderCategoryIcon(category)}
            <span class="category-title">${escapeHtml(category.name)}</span>
            ${category.enabled ? "" : '<span class="category-flag">已停用</span>'}
            ${category.note ? `<span class="category-note-preview" title="${escapeHtml(category.note)}">${escapeHtml(category.note)}</span>` : ""}
            <span class="category-kind">${kind}</span>
          </summary>
          <div class="category-editor">
            <form class="category-actions" action="/settings/categories/rename" method="post"><input type="hidden" name="categoryId" value="${escapeHtml(category.id)}"><label class="visually-hidden" for="rename-${escapeHtml(category.id)}">重命名 ${escapeHtml(category.name)}</label><input id="rename-${escapeHtml(category.id)}" name="name" value="${escapeHtml(category.name)}" required><button class="button button-secondary" type="submit">改名</button></form>
            <div class="category-actions">
              <form action="/settings/categories/move" method="post"><input type="hidden" name="categoryId" value="${escapeHtml(category.id)}"><input type="hidden" name="direction" value="up"><button class="button button-secondary" type="submit" aria-label="上移 ${escapeHtml(category.name)}">上移</button></form>
              <form action="/settings/categories/move" method="post"><input type="hidden" name="categoryId" value="${escapeHtml(category.id)}"><input type="hidden" name="direction" value="down"><button class="button button-secondary" type="submit" aria-label="下移 ${escapeHtml(category.name)}">下移</button></form>
            </div>
            <form class="category-note-form" action="/settings/categories/note" method="post"><input type="hidden" name="categoryId" value="${escapeHtml(category.id)}"><label for="note-${escapeHtml(category.id)}">分类说明（写给整理收藏的 AI 看：什么样的项目放这里，最多 200 字）</label><textarea id="note-${escapeHtml(category.id)}" name="note" maxlength="200" rows="2" placeholder="比如：凡是给 AI 助手用的技能包，不管什么领域，一律放这里。">${escapeHtml(category.note)}</textarea><button class="button button-secondary" type="submit">保存说明</button></form>
            <form class="category-appearance-form" action="/settings/categories/appearance" method="post"><input type="hidden" name="categoryId" value="${escapeHtml(category.id)}">${renderAppearancePicker(category)}<button class="button button-secondary" type="submit">保存颜色和图标</button></form>
            ${category.enabled ? `<form class="disable-category" action="/settings/categories/disable" method="post"><input type="hidden" name="categoryId" value="${escapeHtml(category.id)}"><label>如有收藏，迁移到<select name="migrateToId"><option value="">未使用时直接停用</option>${migrationOptions}</select></label><button class="button button-secondary" type="submit">停用</button></form>` : `<form class="enable-category" action="/settings/categories/enable" method="post"><input type="hidden" name="categoryId" value="${escapeHtml(category.id)}"><button class="button button-primary" type="submit" aria-label="重新启用 ${escapeHtml(category.name)}">重新启用</button>${parentDisabled ? '<span class="category-flag">请先重新启用父分类</span>' : ""}</form>`}
          </div>
        </details>
      </li>`;
    })
    .join("");
  const suggestionRows = suggestions.length
    ? suggestions
        .map(
          (suggestion) =>
            `<li class="suggestion-row"><span>${escapeHtml(suggestion.name)}</span><form action="/settings/categories/suggestions/adopt" method="post"><input type="hidden" name="suggestionId" value="${suggestion.id}"><button class="button button-primary" type="submit">采纳</button></form><form action="/settings/categories/suggestions/ignore" method="post"><input type="hidden" name="suggestionId" value="${suggestion.id}"><button class="button button-secondary" type="submit">忽略</button></form></li>`
        )
        .join("")
    : '<li class="muted-value">目前没有待处理建议</li>';
  return renderShell({
    user,
    nav,
    header: renderPageHeader("分类设置"),
    content: `
      <div class="settings-content">
        ${saved ? '<p class="success-message" role="status">分类设置已保存。</p>' : ""}
        ${errorMessage ? `<p class="form-error" role="alert">${escapeHtml(errorMessage)}</p>` : ""}
        <section class="settings-section" aria-labelledby="add-category-title"><h2 id="add-category-title">新增分类</h2><form class="inline-form category-create-form" action="/settings/categories/add" method="post"><label>分类名称<input name="name" required maxlength="30"></label><label>放在哪里<select name="parentId"><option value="">作为一级分类</option>${parentOptions}</select></label><div class="category-create-appearance">${renderAppearancePicker()}</div><button class="button button-primary" type="submit">新增</button></form></section>
        <section class="settings-section" aria-labelledby="category-list-title"><h2 id="category-list-title">分类结构</h2><ol class="category-list">${rows}</ol></section>
        <section class="settings-section" aria-labelledby="suggestions-title"><h2 id="suggestions-title">AI 分类建议</h2><ul class="suggestion-list">${suggestionRows}</ul></section>
      </div>`,
  });
}

/** 区块标题；状态紧跟其后，不单独占一行 */
function sectionHeading(title: string, state = ""): string {
  return `<h2>${escapeHtml(title)}${state ? `<span class="section-state">${escapeHtml(state).replaceAll("\n", "<br>")}</span>` : ""}</h2>`;
}

/** 数据设置页要显示的内容 */
interface DataSettingsData {
  account: AccountUser;
  registrationOpen: boolean;
  defaultModel?: string | undefined;
  aiConfiguration: AiConfiguration | null;
  imageConfiguration: ImageConfiguration | null;
  coverTest: CoverTestState | null;
  /** 现在用的封面提示词；custom 是自己改过存下的，不是代码里的默认版 */
  coverPrompt: { template: string; custom: boolean };
  latestBackup: ReturnType<
    ReturnType<typeof openBackupManager>["getLatestBackup"]
  >;
}

/** 这一次打开数据设置页时额外要显示的提示 */
interface DataSettingsNotice {
  /** 刚保存了哪一栏，对应 savedMessages 里的一项 */
  saved?: string | null;
  errorMessage?: string;
  testResult?: { ok: boolean; message: string };
  /** 保存出错时把刚填的 AI 配置原样放回表单 */
  aiConfiguration?: AiConfiguration | null;
  /** 保存出错时把刚填的封面生成配置原样放回表单（密钥不回填） */
  imageForm?: {
    baseUrl: string;
    model: string;
    concurrency: string;
    extraParameters: string;
  };
  /** 封面提示词没存成时把刚写的原样放回框里 */
  promptForm?: string;
  /**
   * 测试生成期间页面自动刷新。只有直接打开设置页时才刷新：
   * 保存出错、AI 测试这些提交后返回的页面一刷新就会丢掉结果。
   */
  autoRefresh?: boolean;
}

// 保存后回到设置页时顶上那一句
const savedMessages: Record<string, string> = {
  ai: "AI 配置已保存。",
  cover: "封面生成配置已保存。",
  prompt: "封面提示词已保存。",
  "prompt-reset": "封面提示词已恢复默认。",
  sharing: "分享设置已保存。",
  registration: "注册开关已保存。",
};

function renderDataSettings(
  user: AuthenticatedUser,
  nav: NavData,
  page: DataSettingsData & DataSettingsNotice
): string {
  const {
    account,
    registrationOpen,
    defaultModel,
    aiConfiguration,
    imageConfiguration,
    coverTest,
    coverPrompt,
    latestBackup,
    saved,
    errorMessage,
    testResult,
    imageForm,
    promptForm,
    autoRefresh = false,
  } = page;
  const imageFields = imageForm ?? {
    baseUrl: imageConfiguration?.baseUrl ?? "",
    model: imageConfiguration?.model ?? "",
    concurrency: String(imageConfiguration?.concurrency ?? 4),
    extraParameters:
      imageConfiguration &&
      Object.keys(imageConfiguration.extraParameters).length > 0
        ? JSON.stringify(imageConfiguration.extraParameters)
        : "",
  };
  const savedMessage = saved ? savedMessages[saved] : undefined;
  const backupName = latestBackup?.backupPath.split("/").at(-1) ?? "";
  const backupStatus = latestBackup
    ? latestBackup.ok
      ? backupName
      : `校验失败：${latestBackup.error ?? "未知原因"}`
    : "尚无备份";
  const coverTestRunning = coverTest?.status === "running";
  const imageSection = `<section class="settings-section" id="cover-generation">${sectionHeading("封面生成", imageConfiguration ? "已配置" : "尚未配置")}<p>在收藏详情页的「⋯」里点「重新生成封面」时，用这里的生图接口画一张。封面固定是 2:1 的横图，请选支持 2:1 的生图模型；模型不支持时服务商会报错，「测试生成」会显示它的原话。填好后可以先点「测试生成」，用示例项目画一张看看效果。</p><form class="ai-config-form" action="/settings/data/cover" method="post"><label>接口地址（写到 /v1 为止，例如 https://api.example.com/v1）<input name="baseUrl" type="url" required placeholder="https://api.example.com/v1" value="${escapeHtml(imageFields.baseUrl)}"></label><label>模型<input name="model" required placeholder="填写服务商支持的生图模型" value="${escapeHtml(imageFields.model)}"></label><label>API 密钥<input name="apiKey" type="password" autocomplete="new-password" ${imageConfiguration ? "" : "required"} placeholder="${imageConfiguration ? "留空保持现有密钥" : "请输入 API 密钥"}"></label><label>同时生成的数量（1 到 8；一次点了好几个「重新生成」时最多同时画几张，太多服务商可能限流）<input name="concurrency" type="number" min="1" max="8" required value="${escapeHtml(imageFields.concurrency)}"></label><label>额外参数（可选）：写成 JSON，会一起发给生图接口，例如 {"resolution":"1k","quality":"high"}。服务商只认像素写法时，可以写 {"size":"2048x1024"} 改掉默认的 2:1。不要把密钥写在这里。<textarea name="extraParameters" rows="3" maxlength="2000" spellcheck="false" placeholder="不需要就留空">${escapeHtml(imageFields.extraParameters)}</textarea></label><button class="button button-primary" type="submit">保存封面生成配置</button></form>${renderCoverPromptForm(promptForm ?? coverPrompt.template, coverPrompt.custom)}${imageConfiguration ? `<form action="/settings/data/cover/test" method="post"><button class="button button-secondary" type="submit"${coverTestRunning ? " disabled" : ""}>测试生成</button></form>` : ""}${renderCoverTest(coverTest, autoRefresh)}</section>`;
  return renderShell({
    user,
    nav,
    header: renderPageHeader("数据设置"),
    content: `
      <div class="settings-content">
        ${savedMessage ? `<p class="success-message" role="status">${savedMessage}</p>` : ""}
        <section class="settings-section mobile-only">${sectionHeading("账号", user.login)}<form action="/logout" method="post"><button class="button button-secondary" type="submit">${icon("logout")}退出登录</button></form></section>
        ${errorMessage ? `<p class="form-error" role="alert">${escapeHtml(errorMessage)}</p>` : ""}
        <section class="settings-section">${sectionHeading("AI 配置", aiConfiguration ? "已配置" : "尚未配置")}<form class="ai-config-form" action="/settings/data/ai" method="post"><label>接口地址（写到 /v1 为止，例如 https://api.example.com/v1）<input name="baseUrl" type="url" required placeholder="https://api.example.com/v1" value="${escapeHtml(aiConfiguration?.baseUrl ?? "")}"></label><label>模型<input name="model" required value="${escapeHtml(aiConfiguration?.model ?? defaultModel ?? "")}"></label><label>API 密钥<input name="apiKey" type="password" autocomplete="new-password" ${aiConfiguration ? "" : "required"} placeholder="${aiConfiguration ? "留空保持现有密钥" : "请输入 API 密钥"}"></label><button class="button button-primary" type="submit">保存 AI 配置</button></form>${aiConfiguration ? `<form action="/settings/data/ai/test" method="post"><button class="button button-secondary" type="submit">测试这套配置</button></form>` : ""}${testResult ? `<p class="${testResult.ok ? "success-message" : "form-error"}" role="status">${escapeHtml(testResult.message)}</p>` : ""}</section>
        ${imageSection}
        <section class="settings-section">${sectionHeading("数据导出")}<a class="button button-primary" href="/exports/data.json">下载完整业务导出</a></section>
        <section class="settings-section">${sectionHeading("分享我的收藏", account.sharesCollections ? "对其他使用者可见" : "只有自己可见")}<form action="/settings/sharing" method="post"><input type="hidden" name="shared" value="${account.sharesCollections ? "0" : "1"}"><button class="button button-secondary" type="submit">${account.sharesCollections ? "改为只有自己可见" : "公开给其他使用者"}</button></form></section>
        ${account.isOwner ? `<section class="settings-section">${sectionHeading("注册开关", registrationOpen ? "开放中" : "已关闭")}<form action="/settings/registration" method="post"><input type="hidden" name="open" value="${registrationOpen ? "0" : "1"}"><button class="button button-secondary" type="submit">${registrationOpen ? "关闭注册" : "开放注册"}</button></form></section>` : ""}
        <section class="settings-section">${sectionHeading("自动备份", backupStatus)}</section>
      </div>`,
  });
}

/** 封面提示词的框：{项目名}、{项目介绍} 画图时换成每个项目的内容；改过的可以恢复成默认版 */
function renderCoverPromptForm(template: string, custom: boolean): string {
  return `<form class="cover-prompt-form" action="/settings/data/cover/prompt" method="post"><label for="cover-prompt">封面提示词（${custom ? "自己改过的" : "默认版"}）：重新生成封面和测试生成都按这份画。{项目名}、{项目介绍} 画图时会换成每个项目的名字和介绍，这两个都要留着；最多 ${maxCoverPromptLength} 字。</label><textarea id="cover-prompt" name="prompt" rows="14" maxlength="${maxCoverPromptLength}" required>${escapeHtml(template)}</textarea><button class="button button-primary" type="submit">保存提示词</button></form>${custom ? `<form action="/settings/data/cover/prompt/reset" method="post"><button class="button button-secondary" type="submit">恢复默认</button></form>` : ""}`;
}

/** 测试生成的结果：还在生成、生成好的图（压缩后的样子）和用时、或者服务商的原话 */
function renderCoverTest(
  state: CoverTestState | null,
  autoRefresh: boolean
): string {
  if (!state) return "";
  if (state.status === "running") {
    const waited = Math.round((Date.now() - state.startedAt) / 1_000);
    // 隔几秒整页刷新一次交给页面脚本（location.reload）：点完测试后地址带着 #cover-generation，
    // 浏览器自带的自动刷新（meta refresh）遇到这种地址只会跳到那个位置，不会真的刷新
    return `<p class="pending-status" role="status"${autoRefresh ? ' data-reload-after="3"' : ""}>正在生成测试封面（示例项目 ExampleTool），已等 ${waited} 秒；一张大约要半分钟，好了本页会自动显示…</p><noscript><p class="pending-status">浏览器没开脚本，本页不会自己刷新：过半分钟手动刷新一下就能看到结果。</p></noscript>`;
  }
  if (state.status === "failed") {
    return `<p class="form-error" role="status">测试生成失败（用了 ${state.seconds} 秒）：${escapeHtml(state.message)}</p>`;
  }
  const kilobytes = Math.round(state.image.byteLength / 1024);
  return `<figure class="cover-test"><img class="cover-test-image" src="data:image/webp;base64,${Buffer.from(state.image).toString("base64")}" alt="测试生成的封面：示例项目 ExampleTool"><figcaption class="success-message" role="status">可以用：这张用了 ${state.seconds} 秒，压成封面规格后 ${kilobytes}KB。</figcaption></figure>`;
}

/** 接口地址：只收 http 和 https、不带账号密码，去掉末尾的斜杠 */
function serviceUrl(input: string): string {
  const invalid = new Error("接口地址必须是有效的 HTTP 或 HTTPS 地址");
  if (!URL.canParse(input.trim())) throw invalid;
  const url = new URL(input.trim());
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw invalid;
  }
  return url.toString().replace(/\/$/u, "");
}

function renderStatusPage(title: string, description: string): string {
  return renderDocument(`
    <main class="centered-content">
      <section class="login-card" aria-labelledby="status-title">
        <p class="eyebrow">GitHub 登录</p>
        <h1 id="status-title">${escapeHtml(title)}</h1>
        <p class="empty-description">${escapeHtml(description)}</p>
        <a class="button button-primary" href="/login/github">重新登录</a>
      </section>
    </main>`);
}

// 每次进程启动生成新版本号，避免样式更新后浏览器仍用缓存的旧 CSS
const assetVersion = Date.now().toString(36);

function renderDocument(
  content: string,
  options: {
    refreshSeconds?: number | undefined;
    /** 只有这个页面才要的脚本，比如首页的 library */
    pageScript?: PageScript | undefined;
  } = {}
): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="color-scheme" content="light">
    ${options.refreshSeconds ? `<meta http-equiv="refresh" content="${options.refreshSeconds}">` : ""}
    <title>HiGitHub</title>
    <link rel="stylesheet" href="/assets/tokens.css?v=${assetVersion}">
    <link rel="stylesheet" href="/assets/app.css?v=${assetVersion}">
    <script src="/assets/app.js?v=${assetVersion}" defer></script>
    ${options.pageScript ? `<script src="/assets/${options.pageScript}.js?v=${assetVersion}" defer></script>` : ""}
  </head>
  <body>${content}</body>
</html>`;
}

function redirectToDraftPreview(
  response: ServerResponse,
  draftId: string
): void {
  response.writeHead(303, {
    location: `/drafts/${encodeURIComponent(draftId)}/preview`,
  });
  response.end();
}

function sendHtml(
  response: ServerResponse,
  status: number,
  html: string
): void {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(html);
}

// 资源地址都带 assetVersion（每次部署重启就换），旧地址永远不会再被引用，
// 所以让浏览器和 CDN 永久缓存；公网回源要绕海外一整圈，能省一趟是一趟。
const assetCacheControl = "public, max-age=31536000, immutable";

function sendCss(response: ServerResponse, css: string): void {
  response.writeHead(200, {
    "cache-control": assetCacheControl,
    "content-type": "text/css; charset=utf-8",
  });
  response.end(css);
}

// 详情页会把 GitHub 渲染好的 README 放进页面：脚本仍然只许本站自己的（script-src 'self'），
// 图片和视频放宽为任意 https —— README 里的图片散在 GitHub 各个图片域名和第三方徽章服务上，
// 视频多放在 GitHub 的附件地址上。只放宽了这两项。README 本身在 GitHub 模块里按白名单过滤过。
function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader("cache-control", "no-store");
  response.setHeader(
    "content-security-policy",
    "default-src 'self'; img-src 'self' https: data:; media-src 'self' https:; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://github.com"
  );
  response.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("x-frame-options", "DENY");
}

function isTrustedWriteRequest(
  request: IncomingMessage,
  baseUrl: URL
): boolean {
  const fetchSite = request.headers["sec-fetch-site"];
  if (fetchSite === "cross-site") return false;
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).origin === baseUrl.origin;
  } catch {
    return false;
  }
}

function getBaseUrl(request: IncomingMessage, configured?: string): URL {
  if (configured) return new URL(configured);
  const host = request.headers.host;
  if (!host) throw new Error("请求缺少 Host");
  return new URL(`http://${host}`);
}

// 上传表单里除了图片还有分隔线和字段名，多留一点余量
const uploadOverheadBytes = 64 * 1024;

/** 读带文件的上传表单 */
async function readUpload(request: IncomingMessage): Promise<FormData> {
  const body = await readBody(
    request,
    maxUploadBytes + uploadOverheadBytes,
    `图片太大了，支持 ${coverUpload.hint}`
  );
  return new Response(body, {
    headers: { "content-type": request.headers["content-type"] ?? "" },
  }).formData();
}

async function readForm(
  request: IncomingMessage,
  limit = 8_192,
  tooLarge = "表单内容过大"
): Promise<URLSearchParams> {
  const body = await readBody(request, limit, tooLarge);
  return new URLSearchParams(body.toString("utf8"));
}

/** 读完整个请求体；超过上限就不再往下读，直接拒绝 */
async function readBody(
  request: IncomingMessage,
  limit: number,
  tooLarge: string
): Promise<Buffer<ArrayBuffer>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new CoverError(tooLarge);
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

export function startWebServerFromEnvironment(): Server {
  const required = (name: string): string => {
    const value = process.env[name];
    if (!value) throw new Error(`缺少环境变量 ${name}`);
    return value;
  };
  const port = Number.parseInt(process.env.PORT ?? "3000", 10);
  const host = process.env.HOST ?? "127.0.0.1";
  const databasePath =
    process.env.DATABASE_PATH ??
    new URL("../../../data/hotgithub.sqlite", import.meta.url).pathname;
  const backupDirectory =
    process.env.BACKUP_DIRECTORY ??
    new URL("../../../backups", import.meta.url).pathname;
  const server = createWebServer({
    databasePath,
    backupDirectory,
    backupTimeZone: process.env.TZ || "UTC",
    baseUrl: required("APP_BASE_URL"),
    redirectHosts: (process.env.APP_REDIRECT_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    authentication: {
      // 可选：填了就只有这个账号能成为首位站主，留空则谁先登录谁是站主
      allowedLogin: process.env.GITHUB_ALLOWED_LOGIN?.trim() ?? "",
      sessionSecret: required("SESSION_SECRET"),
      githubOAuth: createGitHubOAuthClient({
        clientId: required("GITHUB_CLIENT_ID"),
        clientSecret: required("GITHUB_CLIENT_SECRET"),
      }),
    },
    repositories: createGitHubRepositoryReader(),
  });

  server.listen(port, host, () => {
    console.log(`HiGitHub 已启动：http://${host}:${port}`);
  });
  return server;
}
