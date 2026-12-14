// 草稿：贴链接建草稿、重新整理、看草稿、确认或取消
import type { Collection } from "../../catalog/index.ts";
import { GitHubRepositoryError } from "../../github/index.ts";
import {
  renderOrganizationPreview,
  renderRepositoryPreview,
} from "./draft-pages.ts";
import {
  readForm,
  redirectToDraftPreview,
  sendHtml,
  submittedTags,
} from "./http.ts";
import { renderStatusPage } from "./page-shell.ts";
import type { RequestContext } from "./request-context.ts";

/** 草稿：贴链接建草稿、重新整理、看草稿、确认或取消；不归它管的返回 false */
export async function draftRoutes(context: RequestContext): Promise<boolean> {
  const {
    request,
    response,
    options,
    pathname,
    queueCover,
    queueVectors,
    previews,
    renderLogin,
    user,
    appUser,
    catalog,
    navData,
    homePage,
  } = context;

  if (request.method === "POST" && pathname === "/repositories/preview") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    const repositoryUrl = form.get("repositoryUrl")?.trim() ?? "";
    try {
      const snapshot = await options.repositories.read(
        repositoryUrl,
        user.accessToken
      );
      const existing = catalog().findByRepositoryId(snapshot.id);
      // 收藏过的不再调 AI：回首页打开它；已经归档的去归档页找
      if (existing) {
        response.writeHead(303, {
          location:
            existing.status === "active"
              ? `/?open=${existing.id}&exists=1`
              : "/settings#/archive",
        });
        response.end();
        return true;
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
      sendHtml(response, status, homePage(user, repositoryError.message));
    }
    return true;
  }

  const reorganizeRoute = /^\/collections\/(\d+)\/reorganize$/u.exec(pathname);

  if (request.method === "POST" && reorganizeRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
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
      return true;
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
      sendHtml(response, 502, homePage(user, `${message}，原收藏没有变化。`));
    }
    return true;
  }

  const draftPreviewRoute = /^\/drafts\/([^/]+)\/preview$/u.exec(pathname);

  if (request.method === "GET" && draftPreviewRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const draft = catalog().getDraft(draftPreviewRoute[1] ?? "");
    if (!draft) {
      sendHtml(
        response,
        404,
        renderStatusPage("收藏预览已失效", "请重新粘贴仓库链接。")
      );
      return true;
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
      return true;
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
      return true;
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
    return true;
  }

  const draftRoute = /^\/drafts\/([^/]+)\/(regenerate|save|cancel)$/u.exec(
    pathname
  );

  if (request.method === "POST" && draftRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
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
      return true;
    }
    if (action === "cancel") {
      catalog().cancelDraft(draftId);
      previews.takeError(draftId);
      response.writeHead(303, { location: "/" });
      response.end();
      return true;
    }
    if (action === "regenerate") {
      previews.start(
        draft,
        { accountId: appUser().id, catalog: catalog() },
        true
      );
      redirectToDraftPreview(response, draft.id);
      return true;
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
      return true;
    }
    // 收藏已经存好；排封面、算向量放在出错处理外面，它出问题也不会让页面说「保存失败」
    queueCover(collection.id, appUser().id);
    queueVectors(appUser().id, [collection.id]);
    previews.takeError(draft.id);
    response.writeHead(303, { location: `/?open=${collection.id}&saved=1` });
    response.end();
    return true;
  }

  return false;
}
