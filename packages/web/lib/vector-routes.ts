// 设置里的「向量接口」：保存、测试、补算老收藏
import { readForm, sendHtml, serviceUrl } from "./http.ts";
import type { RequestContext } from "./request-context.ts";
import { missingVectors } from "./vector-data.ts";

/** 设置里的「向量接口」；不归它管的返回 false */
export async function vectorRoutes(context: RequestContext): Promise<boolean> {
  const {
    request,
    pathname,
    response,
    authentication,
    vectors,
    embedderFor,
    queueVectors,
    resumeVectors,
    renderLogin,
    user,
    appUser,
    catalog,
    settingsChanged,
    settingsRefused,
  } = context;
  if (
    request.method !== "POST" ||
    !pathname.startsWith("/settings/data/vector")
  ) {
    return false;
  }
  if (!user) {
    sendHtml(response, 401, renderLogin());
    return true;
  }
  const userId = appUser().id;

  if (pathname === "/settings/data/vector") {
    const form = await readForm(request);
    const previous = authentication.getVectorConfiguration(userId);
    try {
      const saved = authentication.saveVectorConfiguration(userId, {
        baseUrl: serviceUrl(form.get("baseUrl") ?? ""),
        model: form.get("model")?.trim() ?? "",
        ...(form.get("apiKey") ? { apiKey: form.get("apiKey") as string } : {}),
      });
      // 换了模型要全部重算，先问过再开始：之前答应算的那些不作数了
      if (previous?.model !== saved.model) vectors.clearQueue(userId);
      resumeVectors(userId);
      settingsChanged("interfaces");
    } catch (error) {
      settingsRefused(
        400,
        error instanceof Error ? error.message : "向量接口保存失败"
      );
    }
    return true;
  }

  // 补算老收藏：页面先说清要算几个，点了「开始」才到这里；停下以后「接着算」也是它
  if (pathname === "/settings/data/vector/backfill") {
    const configuration = authentication.getVectorConfiguration(userId);
    if (!configuration) {
      settingsRefused(409, "先填好向量接口，才能补算。");
      return true;
    }
    vectors.resume(userId);
    queueVectors(
      userId,
      missingVectors(
        vectors,
        userId,
        configuration.model,
        catalog()
          .listCollections()
          .map(({ id }) => id)
      )
    );
    settingsChanged("interfaces");
    return true;
  }

  if (pathname === "/settings/data/vector/test") {
    const configuration = authentication.getVectorConfiguration(userId);
    const startedAt = Date.now();
    let test: { ok: boolean; message: string };
    try {
      if (!configuration) throw new Error("还没填向量接口");
      const [vector] = await embedderFor(configuration)(
        ["做幻灯片的"],
        "query"
      );
      const seconds = ((Date.now() - startedAt) / 1_000).toFixed(1);
      test = {
        ok: true,
        message: `用了 ${seconds} 秒，这个模型的向量是 ${vector?.length} 维`,
      };
      resumeVectors(userId);
    } catch (error) {
      test = {
        ok: false,
        message: error instanceof Error ? error.message : "测试失败",
      };
    }
    settingsChanged("interfaces", { test });
    return true;
  }

  return false;
}
