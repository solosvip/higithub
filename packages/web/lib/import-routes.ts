// 带回 GitHub 星标：看新星标、开工、停下、继续、重试
import { firstRunBatches, newStars, readStars } from "./home-sync.ts";
import { readForm, sendHtml, sendJson } from "./http.ts";
import { dropUnstarredPlaceholders } from "./import-worker.ts";
import type { RequestContext } from "./request-context.ts";

/** 带回 GitHub 星标：看新星标、开工、停下、继续、重试；不归它管的返回 false */
export async function importRoutes(context: RequestContext): Promise<boolean> {
  const {
    request,
    response,
    options,
    pathname,
    authentication,
    importQueue,
    runImportWorker,
    starCheck,
    renderLogin,
    user,
    appUser,
    catalog,
    importViewer,
    aiReady,
    homeSync,
    wantsJson,
    settingsChanged,
    settingsRefused,
  } = context;

  if (request.method === "POST" && pathname === "/imports/preview") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    try {
      const { starred, archived } = await readStars(
        options.repositories,
        catalog(),
        user.accessToken
      );
      dropUnstarredPlaceholders(importQueue, appUser().id, starred);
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
      // 带回前先说清：要带回哪几个、几个已经在、几个带不回来、要调用几次 AI
      settingsChanged("sync", {
        preview: {
          ...preview,
          incoming: starred.repositories
            .filter((repository) => !existingIds.has(repository.id))
            .map((repository) => ({
              full: repository.fullName,
              at: repository.starredAt,
            })),
        },
        archived: archived.map((collection) => collection.repository.fullName),
      });
    } catch (error) {
      settingsRefused(
        502,
        error instanceof Error ? error.message : "读取 GitHub Stars 失败"
      );
    }
    return true;
  }

  if (request.method === "POST" && pathname === "/imports/start") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    try {
      if (
        !options.organizer &&
        !authentication.getAiConfiguration(appUser().id)
      ) {
        throw new Error("请先到设置的「接口」里填好基础分析接口");
      }
      importQueue.start(form.get("previewId") ?? "", importViewer());
      runImportWorker();
      settingsChanged("sync");
    } catch (error) {
      settingsRefused(
        400,
        error instanceof Error ? error.message : "创建导入任务失败"
      );
    }
    return true;
  }

  // 只作用于本人的任务（停下是全部在跑的，继续是最近一次），所以不接收任务号，别人的任务碰不到
  if (
    request.method === "POST" &&
    (pathname === "/imports/stop" || pathname === "/imports/resume")
  ) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    if (pathname === "/imports/stop") {
      importQueue.stopAll(appUser().id);
    } else {
      const task = importQueue.getLatestTask(appUser().id);
      if (task) {
        importQueue.resume(task.id);
        runImportWorker();
      }
    }
    settingsChanged("sync");
    return true;
  }

  const retryImportRoute = /^\/imports\/items\/(\d+)\/retry$/u.exec(pathname);

  if (request.method === "POST" && retryImportRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    try {
      if (
        !options.organizer &&
        !authentication.getAiConfiguration(appUser().id)
      ) {
        throw new Error("请先到设置的「接口」里填好基础分析接口");
      }
      importQueue.retry(
        Number.parseInt(retryImportRoute[1] ?? "", 10),
        importViewer()
      );
      runImportWorker();
      settingsChanged("sync");
    } catch (error) {
      settingsRefused(400, error instanceof Error ? error.message : "重试失败");
    }
    return true;
  }

  // 首页「带进来」的几个动作，只给页面脚本用：看新星标、带回、查进度、收进墙里、接着整理
  if (
    request.method === "POST" &&
    (pathname === "/stars/check" ||
      pathname === "/stars/bring" ||
      pathname === "/imports/state" ||
      pathname === "/imports/shelve" ||
      pathname === "/imports/continue")
  ) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    if (!wantsJson) {
      response.writeHead(303, { location: "/" });
      response.end();
      return true;
    }
    const userId = appUser().id;
    // 几百个仓库编号放在表单里，比默认的表单大
    const form = await readForm(request, 256 * 1024);
    const numbers = (name: string): Set<number> =>
      new Set(
        (form.get(name) ?? "")
          .split(",")
          .map((value) => Number.parseInt(value, 10))
          .filter((value) => Number.isFinite(value))
      );
    // banner 是第一次同步那几批，group 是其余几批，不说就是全部：
    // 横幅和提示各写各的调用次数，接着整理时也各接各的
    const batches = (scope: string | null): string[] => {
      const open = importQueue.listOpen(userId);
      const first = firstRunBatches(open, catalog());
      return open
        .filter((task) => !scope || first.has(task.id) === (scope === "banner"))
        .map((task) => task.id);
    };
    const look = () =>
      starCheck.look(
        userId,
        catalog(),
        user.accessToken,
        form.get("force") === "1"
      );
    try {
      if (pathname === "/stars/check") {
        const seen = await look();
        sendJson(response, 200, {
          aiReady: aiReady(),
          news: {
            items: newStars(
              seen.starred.repositories,
              catalog(),
              importQueue.listOpen(userId)
            ).map((repository) => ({
              rid: repository.id,
              full: repository.fullName,
              at: repository.starredAt,
              face: repository.about?.avatarUrl ?? null,
            })),
            unavailable: seen.starred.unavailableCount,
            // 看完以后又恢复了的不算
            archived: seen.archived
              .filter(
                (collection) =>
                  catalog().getCollection(collection.id)?.status === "archived"
              )
              .map((collection) => ({
                id: collection.id,
                full: collection.repository.fullName,
              })),
          },
        });
        return true;
      }
      if (pathname === "/stars/bring") {
        if (!aiReady())
          throw new Error("请先到设置的「接口」里填好基础分析接口");
        const seen = await look();
        // 从这里到开工之间没有等待：连点两下也只开一批
        const open = importQueue.listOpen(userId);
        if (open.some((task) => task.status === "running")) {
          throw new Error("上一批还在整理，整理完再带这一批");
        }
        const wanted = numbers("ids");
        const repositories = newStars(
          seen.starred.repositories,
          catalog(),
          open
        ).filter((repository) => wanted.has(repository.id));
        if (repositories.length) {
          const preview = importQueue.createPreview(
            userId,
            repositories,
            new Set(),
            0
          );
          importQueue.start(preview.id, importViewer());
          runImportWorker();
        }
      } else if (pathname === "/imports/shelve") {
        // 「知道了」收的是第一次同步那几批，「收进墙里」收的是其余几批
        importQueue.shelve(userId, batches(form.get("scope") ?? "group"), [
          ...numbers("known"),
        ]);
      } else if (pathname === "/imports/continue") {
        if (!aiReady())
          throw new Error("请先到设置的「接口」里填好基础分析接口");
        importQueue.resumeOpen(userId, batches(form.get("scope")));
        runImportWorker();
      }
      sendJson(response, 200, {
        aiReady: aiReady(),
        state: homeSync(numbers("known")),
      });
    } catch (error) {
      sendJson(response, pathname === "/stars/check" ? 502 : 400, {
        error: error instanceof Error ? error.message : "没有办成",
      });
    }
    return true;
  }

  return false;
}
