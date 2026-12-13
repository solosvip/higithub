// 首页、好朋友的收藏，和跳到新位置的旧地址
import { renderFriends } from "./friends-page.ts";
import { sendHtml } from "./http.ts";
import { hasSearchConditions, searchFromUrl } from "./library-search.ts";
import { renderTagFilterList } from "./library-tags.ts";
import type { RequestContext } from "./request-context.ts";

/** 首页、好朋友的收藏，和跳到新位置的旧地址；不归它管的返回 false */
export async function pageRoutes(context: RequestContext): Promise<boolean> {
  const {
    request,
    response,
    requestUrl,
    pathname,
    store,
    renderLogin,
    user,
    appUser,
    navData,
    coverUrls,
    homePage,
    toSettings,
  } = context;

  if (request.method === "GET" && pathname === "/") {
    if (!user) {
      sendHtml(response, 200, renderLogin());
      return true;
    }
    sendHtml(response, 200, homePage(user));
    return true;
  }

  if (request.method === "GET" && pathname === "/imports") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    toSettings("sync");
    return true;
  }

  if (request.method === "GET" && pathname === "/friends") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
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
      return true;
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
    return true;
  }

  if (request.method === "GET" && pathname === "/archive") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    toSettings("archive");
    return true;
  }

  // 旧的详情页地址（书签、别处的链接）：回首页并打开这一条的预览栏
  const collectionDetailRoute = /^\/collections\/(\d+)$/u.exec(pathname);

  if (request.method === "GET" && collectionDetailRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    response.writeHead(302, {
      location: `/?open=${Number.parseInt(collectionDetailRoute[1] ?? "", 10)}`,
    });
    response.end();
    return true;
  }

  if (request.method === "GET" && pathname === "/settings/categories") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    toSettings("categories");
    return true;
  }

  if (request.method === "GET" && pathname === "/settings/data") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    toSettings("interfaces");
    return true;
  }

  return false;
}
