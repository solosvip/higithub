// 朋友页，和「我也收藏」
import { assetVersion } from "./asset-routes.ts";
import { renderFriendsPage } from "./friends-page.ts";
import { sendHtml, sendJson } from "./http.ts";
import type { RequestContext } from "./request-context.ts";

/** 朋友页，和「我也收藏」；不归它管的返回 false */
export async function friendRoutes(context: RequestContext): Promise<boolean> {
  const {
    request,
    response,
    pathname,
    authentication,
    store,
    covers,
    queueCover,
    queueVectors,
    renderLogin,
    user,
    appUser,
    catalog,
    accountMenu,
  } = context;

  if (request.method === "GET" && pathname === "/friends") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const friends = store.listSharedCollections(appUser().id);
    sendHtml(
      response,
      200,
      renderFriendsPage({
        ...accountMenu(user),
        archivedCount: catalog().searchCollections({
          status: "archived",
          sort: "recent",
        }).length,
        categories: catalog().listCategories(),
        friends,
        covers: covers.current(
          friends.flatMap(({ collections }) => collections.map(({ id }) => id))
        ),
        similar: Boolean(authentication.getVectorConfiguration(appUser().id)),
        assetVersion,
      })
    );
    return true;
  }

  // 「我也收藏」：照搬朋友整理好的那一份，不读 GitHub、不调用 AI
  const collectRoute = /^\/collections\/(\d+)\/collect$/u.exec(pathname);

  if (request.method === "POST" && collectRoute) {
    if (!user) {
      sendJson(response, 401, { error: "登录已过期，刷新页面重新登录。" });
      return true;
    }
    const theirId = Number.parseInt(collectRoute[1] ?? "", 10);
    let result: ReturnType<typeof store.collectShared>;
    try {
      result = store.collectShared(appUser().id, theirId);
    } catch (error) {
      sendJson(response, 409, {
        error:
          error instanceof Error ? error.message : "没有收进来，请再试一次",
      });
      return true;
    }
    if (!result) {
      sendJson(response, 404, {
        error: "朋友已经归档了它，或者不再公开收藏，刷新页面看看最新的。",
      });
      return true;
    }
    const { collection, placed } = result;
    // 朋友没有能照搬的封面（没找到过，或者是他自己上传的）：照常给这一条自己找
    if (placed !== "already" && !covers.copy(theirId, collection.id))
      queueCover(collection.id, appUser().id);
    if (placed !== "already") queueVectors(appUser().id, [collection.id]);
    sendJson(response, 200, {
      id: collection.id,
      placed,
      category: collection.category.name,
      theirCategory: placed === "already" ? null : result.theirCategory,
    });
    return true;
  }

  return false;
}
