// 设置里的「重新整理」：开始、继续、停下、到此为止、单个再试
import { readForm, sendHtml } from "./http.ts";
import { reorganizeOrder, sampleSize } from "./reorganize-data.ts";
import type { RequestContext } from "./request-context.ts";

/** 「重新整理」的几个按钮；不归它管的返回 false */
export async function reorganizeRoutes(
  context: RequestContext
): Promise<boolean> {
  const { request, response, pathname, reorganizeQueue, user } = context;
  if (
    request.method !== "POST" ||
    !pathname.startsWith("/settings/reorganize/")
  ) {
    return false;
  }
  if (!user) {
    sendHtml(response, 401, context.renderLogin());
    return true;
  }
  const userId = context.appUser().id;
  const retry = /^\/settings\/reorganize\/items\/(\d+)\/retry$/u.exec(pathname);
  try {
    if (pathname === "/settings/reorganize/start") {
      const mode = (await readForm(request)).get("mode");
      if (mode !== "all" && mode !== "tags") throw new Error("没有这一档");
      if (!context.aiReady()) throw new Error("要先填基础分析接口");
      reorganizeQueue.start(
        userId,
        mode,
        reorganizeOrder(context.catalog().listCollections(), mode),
        sampleSize
      );
    } else if (pathname === "/settings/reorganize/continue") {
      reorganizeQueue.proceed(userId);
    } else if (pathname === "/settings/reorganize/stop") {
      reorganizeQueue.stop(userId);
    } else if (pathname === "/settings/reorganize/finish") {
      reorganizeQueue.finish(userId);
    } else if (retry) {
      reorganizeQueue.retry(userId, Number(retry[1]));
    } else {
      throw new Error("重新整理没有这个操作");
    }
  } catch (error) {
    context.settingsRefused(
      400,
      error instanceof Error ? error.message : "没有办成"
    );
    return true;
  }
  context.runReorganizeWorker();
  context.settingsChanged("reorganize");
  return true;
}
