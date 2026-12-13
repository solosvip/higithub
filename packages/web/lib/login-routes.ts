// GitHub 登录和退出
import { sendHtml } from "./http.ts";
import { renderStatusPage } from "./page-shell.ts";
import type { RequestBasics } from "./services.ts";

/** GitHub 登录和退出；不归它管的返回 false */
export async function loginRoutes(context: RequestBasics): Promise<boolean> {
  const {
    request,
    response,
    requestUrl,
    pathname,
    redirectUri,
    secureCookie,
    authentication,
    store,
    runImportWorker,
    queueMissingCovers,
    backfillStarredTimes,
  } = context;

  if (request.method === "GET" && pathname === "/login/github") {
    response.writeHead(302, {
      location: authentication.beginLogin(redirectUri).toString(),
    });
    response.end();
    return true;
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
      return true;
    }
    const code = requestUrl.searchParams.get("code");
    const state = requestUrl.searchParams.get("state");
    if (!code || !state) {
      sendHtml(
        response,
        400,
        renderStatusPage("登录状态已失效", "请重新从登录入口开始。")
      );
      return true;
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
      return true;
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
        return true;
      }
      sendHtml(
        response,
        403,
        renderStatusPage(
          "这是一个私有项目，暂不开放注册",
          "如果你应该有账号，请联系站主开放注册后再登录。"
        )
      );
      return true;
    }
    if (result.reason === "invalid_state") {
      sendHtml(
        response,
        400,
        renderStatusPage("登录状态已失效", "请重新从登录入口开始。")
      );
      return true;
    }
    sendHtml(
      response,
      502,
      renderStatusPage(
        "GitHub 暂时无法完成登录",
        "收藏数据没有变化，请稍后重试。"
      )
    );
    return true;
  }

  if (request.method === "POST" && pathname === "/logout") {
    response.writeHead(303, {
      location: "/",
      "set-cookie": authentication.logout(request.headers.cookie, secureCookie),
    });
    response.end();
    return true;
  }

  return false;
}
