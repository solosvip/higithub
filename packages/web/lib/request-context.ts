// 一个请求认出是谁以后，各组地址共用的东西
import type { AuthenticatedUser } from "../../auth/index.ts";
import type {
  User as AccountUser,
  Catalog,
  Collection,
} from "../../catalog/index.ts";
import type { ImportViewer } from "../../imports/index.ts";
import { assetVersion } from "./asset-routes.ts";
import type { NavData } from "./category-tree.ts";
import {
  type AccountMenuInput,
  homeCoverState,
  homeItem,
  renderHomePage,
  renderLoginPage,
} from "./home-page.ts";
import { type SyncState, syncState } from "./home-sync.ts";
import { sendHtml, sendJson } from "./http.ts";
import { renderStatusPage } from "./page-shell.ts";
import type { RequestBasics } from "./services.ts";
import {
  type SettingsData,
  settingsData,
  usageTagsByUse,
} from "./settings-page.ts";
import { vectorProgress } from "./vector-data.ts";

/** 认出是谁以后，各组地址共用的东西：他的收藏空间、页面要的数据、办成和没办成怎么回 */
export type RequestContext = ReturnType<typeof createRequestContext>;

export function createRequestContext(basics: RequestBasics) {
  const {
    request,
    response,
    options,
    requestUrl,
    authentication,
    store,
    importQueue,
    reorganizeQueue,
    backupManager,
    covers,
    coverTests,
    vectors,
  } = basics;

  const renderLogin = (): string =>
    renderLoginPage({
      registrationOpen: store.isRegistrationOpen(),
      assetVersion,
    });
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

  // 带回星标要用这个人的基础分析接口；没填就没法开始
  const aiReady = (): boolean =>
    Boolean(
      options.organizer || authentication.getAiConfiguration(appUser().id)
    );
  const coverPending = (collectionId: number): boolean => {
    const status = covers.getTask(collectionId)?.status;
    return status === "waiting" || status === "processing";
  };

  // 正在带回、刚带回的项目现在是什么样子；known 是页面手上已经有的仓库编号
  const homeSync = (known: ReadonlySet<number>): SyncState =>
    syncState({
      open: importQueue.listOpen(appUser().id),
      catalog: catalog(),
      known,
      describe: (collection) => ({
        item: homeItem(
          collection,
          covers.current([collection.id]).get(collection.id)
        ),
        coverPending: coverPending(collection.id),
      }),
    });

  // 头像菜单要的：首页和朋友页是同一份
  const accountMenu = (
    viewer: AuthenticatedUser
  ): Omit<AccountMenuInput, "archivedCount"> => ({
    user: viewer,
    account: appUser(),
    registrationOpen: store.isRegistrationOpen(),
    friendCount: Math.max(0, store.listUsers().length - 1),
  });

  // 首页「找」：本人在用的收藏整份嵌进页面，找、筛、预览都在浏览器里做
  const homePage = (viewer: AuthenticatedUser, notice?: string): string => {
    const collections = catalog().listCollections();
    const vector = authentication.getVectorConfiguration(appUser().id);
    return renderHomePage({
      ...accountMenu(viewer),
      categories: catalog().listCategories(),
      collections,
      archived: catalog().searchCollections({
        status: "archived",
        sort: "recent",
      }),
      sync: homeSync(
        new Set(
          collections
            .filter((collection) => !coverPending(collection.id))
            .map((collection) => collection.repository.id)
        )
      ),
      aiReady: aiReady(),
      similar: Boolean(
        vector && vectors.ready(appUser().id, vector.model).done.size
      ),
      usageTags: usageTagsByUse(catalog().listUsageTags()).map(
        (tag) => tag.name
      ),
      covers: covers.current(collections.map((item) => item.id)),
      assetVersion,
      notice,
    });
  };

  // 预览栏里做完一件事后要的：这条收藏的新样子，和「⋯」菜单要的封面情况
  const collectionState = (collection: Collection) => ({
    item: homeItem(
      collection,
      covers.current([collection.id]).get(collection.id)
    ),
    cover: homeCoverState(
      covers.storedSources(collection.id),
      covers.getTask(collection.id),
      Boolean(authentication.getImageConfiguration(appUser().id))
    ),
  });

  // 预览栏的按钮用脚本提交，带着这个请求头，要的是 JSON，不要整页跳转
  const wantsJson = request.headers["x-hotgithub-json"] === "1";
  const collectionMissing = (message = "它可能已经被归档或移除。"): void => {
    if (wantsJson) sendJson(response, 404, { error: `收藏不存在，${message}` });
    else sendHtml(response, 404, renderStatusPage("收藏不存在", message));
  };

  // 预览栏的一件事办成了：脚本要新数据，没脚本的回首页并打开这一条
  const collectionChanged = (collection: Collection, notice = ""): void => {
    if (wantsJson) {
      sendJson(response, 200, collectionState(collection));
      return;
    }
    response.writeHead(303, {
      location: `/?open=${collection.id}${notice ? `&${notice}=1` : ""}`,
    });
    response.end();
  };
  const collectionRefused = (
    viewer: AuthenticatedUser,
    status: number,
    message: string
  ): void => {
    if (wantsJson) sendJson(response, status, { error: message });
    else sendHtml(response, status, homePage(viewer, message));
  };

  // 设置页要的整份数据：各块都照它画，改完一件事回一份新的
  const settingsPageData = (): SettingsData => {
    const collections = catalog().listCollections();
    const archived = catalog().searchCollections({
      status: "archived",
      sort: "recent",
    });
    const vector = authentication.getVectorConfiguration(appUser().id);
    return settingsData({
      user: user as AuthenticatedUser,
      account: appUser(),
      registrationOpen: store.isRegistrationOpen(),
      friendCount: Math.max(0, store.listUsers().length - 1),
      categories: catalog().listCategories(),
      suggestions: catalog().listCategorySuggestions(),
      collections,
      archived,
      covers: covers.current(
        [...collections, ...archived].map((item) => item.id)
      ),
      usageTags: catalog().listUsageTags(),
      pendingTags: catalog().listPendingTags(),
      ai: authentication.getAiConfiguration(appUser().id),
      aiFromServer: Boolean(options.organizer),
      image: authentication.getImageConfiguration(appUser().id),
      vector: vector && {
        ...vector,
        progress: vectorProgress(
          vectors,
          appUser().id,
          vector,
          collections.map(({ id }) => id)
        ),
      },
      coverPrompt: {
        template: covers.promptTemplate(appUser().id),
        custom: covers.hasCustomPromptTemplate(appUser().id),
      },
      coverTest: coverTests.get(appUser().id),
      importTasks: importQueue.exportData({
        userId: appUser().id,
        includeUnowned: appUser().isOwner,
      }).tasks,
      reorganize: reorganizeQueue.current(appUser().id),
      latestBackup: backupManager.getLatestBackup(),
    });
  };

  // 设置页里的一件事办成了：脚本要新的设置数据（可以捎带别的），没脚本的回设置页那一块
  const settingsChanged = (
    section: string,
    extra: Record<string, unknown> = {}
  ): void => {
    if (wantsJson) {
      sendJson(response, 200, { ...extra, settings: settingsPageData() });
      return;
    }
    response.writeHead(303, { location: `/settings#/${section}` });
    response.end();
  };
  const settingsRefused = (status: number, message: string): void => {
    if (wantsJson) sendJson(response, status, { error: message });
    else sendHtml(response, status, renderStatusPage("没有办成", message));
  };
  const toSettings = (section: string): void => {
    response.writeHead(302, { location: `/settings#/${section}` });
    response.end();
  };

  return {
    ...basics,
    renderLogin,
    user,
    appUser,
    catalog,
    importViewer,
    navData,
    accountMenu,
    aiReady,
    homeSync,
    homePage,
    collectionState,
    wantsJson,
    collectionMissing,
    collectionChanged,
    collectionRefused,
    settingsPageData,
    settingsChanged,
    settingsRefused,
    toSettings,
  };
}
