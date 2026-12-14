// 对一条收藏做的事：改简介和标签、换分类、归档、恢复、删除
import { GitHubRepositoryError } from "../../github/index.ts";
import { libraryLocation } from "./category-tree.ts";
import { readForm, sendHtml, sendJson, submittedTags } from "./http.ts";
import { renderStatusPage } from "./page-shell.ts";
import type { RequestContext } from "./request-context.ts";

/** 对一条收藏做的事：改简介和标签、换分类、归档、恢复、删除；不归它管的返回 false */
export async function collectionRoutes(
  context: RequestContext
): Promise<boolean> {
  const {
    request,
    response,
    options,
    pathname,
    covers,
    vectors,
    queueVectors,
    renderLogin,
    user,
    appUser,
    catalog,
    collectionState,
    wantsJson,
    collectionMissing,
    collectionChanged,
    collectionRefused,
    settingsChanged,
    settingsRefused,
  } = context;

  // 预览栏要的这一条的最新情况：封面在画的时候，隔一会儿来问一次画好了没有
  const collectionStateRoute = /^\/collections\/(\d+)\/state$/u.exec(pathname);

  if (request.method === "GET" && collectionStateRoute) {
    if (!user) {
      sendJson(response, 401, { error: "登录已过期，刷新页面重新登录。" });
      return true;
    }
    const collection = catalog().getCollection(
      Number.parseInt(collectionStateRoute[1] ?? "", 10)
    );
    if (!collection || collection.status !== "active") {
      sendJson(response, 404, {
        error: "收藏不存在，它可能已经被归档或移除。",
      });
      return true;
    }
    sendJson(response, 200, collectionState(collection));
    return true;
  }

  const collectionEditRoute = /^\/collections\/(\d+)\/edit$/u.exec(pathname);

  if (request.method === "POST" && collectionEditRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const collection = catalog().getCollection(Number(collectionEditRoute[1]));
    if (collection?.status !== "active") {
      collectionMissing();
      return true;
    }
    try {
      const form = await readForm(request);
      catalog().setCollectionDetails(collection.id, {
        oneLine: form.get("oneLine") ?? "",
        usageTags: submittedTags(form, "usageTag"),
        techTags: submittedTags(form, "techTag"),
      });
    } catch (error) {
      collectionRefused(
        user,
        400,
        error instanceof Error ? error.message : "保存失败"
      );
      return true;
    }
    const saved = catalog().getCollection(collection.id) ?? collection;
    // 只改标签的文字没变，不用重算向量
    if (saved.organization.oneLine !== collection.organization.oneLine)
      queueVectors(appUser().id, [collection.id]);
    collectionChanged(saved, "saved");
    return true;
  }

  const statusRoute = /^\/collections\/(\d+)\/(archive|restore)$/u.exec(
    pathname
  );

  if (request.method === "POST" && statusRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const collectionId = Number.parseInt(statusRoute[1] ?? "", 10);
    const action = statusRoute[2];
    try {
      catalog().setCollectionStatus(
        collectionId,
        action === "archive" ? "archived" : "active"
      );
      // 归档期间没算过向量，或者换过模型：回来时补上
      if (action === "restore") queueVectors(appUser().id, [collectionId]);
      if (wantsJson) {
        const changed = catalog().getCollection(collectionId);
        sendJson(
          response,
          200,
          changed?.status === "active"
            ? collectionState(changed)
            : { archived: collectionId }
        );
        return true;
      }
      response.writeHead(303, {
        location: action === "archive" ? "/?archived=1" : "/settings#/archive",
      });
      response.end();
    } catch (error) {
      const message = error instanceof Error ? error.message : "收藏不存在";
      if (wantsJson) {
        sendJson(response, 404, { error: message });
        return true;
      }
      sendHtml(
        response,
        404,
        renderStatusPage(
          action === "archive" ? "归档失败" : "恢复失败",
          message
        )
      );
    }
    return true;
  }

  const collectionCategoryRoute = /^\/collections\/(\d+)\/category$/u.exec(
    pathname
  );

  if (request.method === "POST" && collectionCategoryRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    const collectionId = Number.parseInt(collectionCategoryRoute[1] ?? "", 10);
    try {
      catalog().setCollectionCategory(
        collectionId,
        form.get("categoryId") ?? ""
      );
    } catch (error) {
      collectionRefused(
        user,
        400,
        error instanceof Error ? error.message : "移动收藏失败"
      );
      return true;
    }
    const moved = catalog().getCollection(collectionId);
    if (moved && form.get("returnTo") !== "/") {
      collectionChanged(moved, "moved");
      return true;
    }
    response.writeHead(303, {
      location: libraryLocation(form.get("returnQuery") ?? ""),
    });
    response.end();
    return true;
  }

  // 删掉一条归档的收藏：只删自己的、已归档的、在 GitHub 上已经不是星标的；删了找不回来
  const deleteRoute = /^\/collections\/(\d+)\/delete$/u.exec(pathname);

  if (request.method === "POST" && deleteRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const collection = catalog().getCollection(
      Number.parseInt(deleteRoute[1] ?? "", 10)
    );
    if (!collection || collection.status !== "archived") {
      settingsRefused(404, "这条收藏不在已归档里，先归档才能删。");
      return true;
    }
    let starred: boolean;
    try {
      starred = await options.repositories.isStarred(
        {
          owner: collection.repository.owner,
          name: collection.repository.name,
        },
        user.accessToken
      );
    } catch (error) {
      settingsRefused(
        502,
        error instanceof GitHubRepositoryError
          ? `${error.message}，这次没有删。`
          : "问不到 GitHub 上它还是不是星标，这次没有删。"
      );
      return true;
    }
    if (starred) {
      settingsRefused(
        409,
        `${collection.repository.name} 在 GitHub 上还是星标。先去 GitHub 取消星标，同步之后就能在这里删。`
      );
      return true;
    }
    catalog().deleteArchivedCollection(collection.id);
    covers.forget(collection.id);
    vectors.forget(collection.id);
    settingsChanged("archive", { deleted: collection.repository.name });
    return true;
  }

  return false;
}
