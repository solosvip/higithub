// 设置页本身，和账号、导出、已归档
import { assetVersion } from "./asset-routes.ts";
import { readForm, sendHtml, sendJson } from "./http.ts";
import type { RequestContext } from "./request-context.ts";
import { renderSettingsPage } from "./settings-page.ts";

/** 设置页本身，和账号、导出、已归档；不归它管的返回 false */
export async function settingsRoutes(
  context: RequestContext
): Promise<boolean> {
  const {
    request,
    response,
    options,
    requestUrl,
    pathname,
    store,
    importQueue,
    covers,
    renderLogin,
    user,
    appUser,
    catalog,
    importViewer,
    wantsJson,
    settingsPageData,
    settingsChanged,
    settingsRefused,
  } = context;

  // 设置页：整份设置嵌在页面里；带 JSON 请求头时只要这份数据（页面隔一会儿来问进度时用）
  if (request.method === "GET" && pathname === "/settings") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    if (wantsJson) {
      sendJson(response, 200, { settings: settingsPageData() });
      return true;
    }
    sendHtml(
      response,
      200,
      renderSettingsPage(settingsPageData(), assetVersion)
    );
    return true;
  }

  if (request.method === "POST" && pathname === "/settings/sharing") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    store.setSharesCollections(appUser().id, form.get("shared") === "1");
    settingsChanged("account");
    return true;
  }

  if (request.method === "POST" && pathname === "/settings/registration") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    if (!appUser().isOwner) {
      settingsRefused(
        403,
        "只有管理员能改「允许新朋友加入」，请联系管理员处理。"
      );
      return true;
    }
    const form = await readForm(request);
    store.setRegistrationOpen(form.get("open") === "1");
    settingsChanged("account");
    return true;
  }

  if (request.method === "GET" && pathname === "/exports/data.json") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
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
    // 页面把浏览器本地的今天带过来，下载到的文件名和页面上写的一致；直接打开网址时按部署时区
    const asked = requestUrl.searchParams.get("day") ?? "";
    const day = /^\d{4}-\d{2}-\d{2}$/u.test(asked)
      ? asked
      : new Intl.DateTimeFormat("en-CA", {
          timeZone: options.backupTimeZone ?? "UTC",
        }).format(new Date());
    response.writeHead(200, {
      "content-disposition": `attachment; filename="higithub-export-${day}.json"`,
      "content-type": "application/json; charset=utf-8",
    });
    response.end(exported);
    return true;
  }

  // 已归档里哪些还在 GitHub 星标里：这些不能在这里删（删了下次同步又会被带回来）
  if (request.method === "GET" && pathname === "/settings/archive/starred") {
    if (!user) {
      sendJson(response, 401, { error: "登录已过期，刷新页面重新登录。" });
      return true;
    }
    try {
      const starred = new Set(
        (
          await options.repositories.listStarred(user.accessToken)
        ).repositories.map((repository) => repository.id)
      );
      sendJson(response, 200, {
        starred: catalog()
          .searchCollections({ status: "archived", sort: "recent" })
          .filter((collection) => starred.has(collection.repository.id))
          .map((collection) => collection.id),
      });
    } catch (error) {
      sendJson(response, 502, {
        error: error instanceof Error ? error.message : "读取 GitHub 星标失败",
      });
    }
    return true;
  }

  return false;
}
