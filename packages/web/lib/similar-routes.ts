// 搜索时「意思相近的」：把打的那句话算成向量，和算过的收藏比
import {
  type Embedder,
  type EmbedderConfiguration,
  EmbeddingError,
} from "../../vectors/index.ts";
import { readForm, sendJson } from "./http.ts";
import type { RequestContext } from "./request-context.ts";

const maxQueryLength = 200;
const keptQueries = 200;

/** 打的那句话的向量；同一句话不重复花钱：改分类、等朋友的收藏算完时会拿同一句再来问 */
export type QueryVectors = (
  userId: string,
  configuration: EmbedderConfiguration,
  text: string
) => Promise<Float32Array>;

export function createQueryVectors(
  embedderFor: (configuration: EmbedderConfiguration) => Embedder,
  /** 真的问通了一次接口 */
  onWorking: (userId: string) => void
): QueryVectors {
  const kept = new Map<string, Promise<Float32Array>>();
  return (userId, configuration, text) => {
    const key = JSON.stringify([userId, configuration.model, text]);
    const known = kept.get(key);
    if (known) return known;
    const asked = embedderFor(configuration)([text], "query").then(
      ([vector]) => {
        if (!vector) throw new EmbeddingError("向量接口没有给结果", "setup");
        onWorking(userId);
        return vector;
      }
    );
    kept.set(key, asked);
    asked.catch(() => kept.delete(key));
    const oldest = kept.keys().next().value;
    if (kept.size > keptQueries && oldest !== undefined) kept.delete(oldest);
    return asked;
  };
}

/** 意思相近的是哪几个；不归它管的返回 false */
export async function similarRoutes(context: RequestContext): Promise<boolean> {
  const { request, response, pathname, user, appUser, catalog, store } =
    context;
  const { authentication, vectors, queueVectors, queryVectors } = context;
  if (request.method !== "POST" || pathname !== "/similar") return false;
  if (!user) {
    sendJson(response, 401, { error: "登录已过期，刷新页面重新登录。" });
    return true;
  }

  const form = await readForm(request);
  const text = form.get("q")?.trim().slice(0, maxQueryLength) ?? "";
  const userId = appUser().id;
  const configuration = authentication.getVectorConfiguration(userId);
  if (!configuration || !text) {
    sendJson(response, 200, { ids: [], left: 0 });
    return true;
  }

  const friends = form.get("where") === "friends";
  const among = new Set(
    (friends
      ? store
          .listSharedCollections(userId)
          .flatMap(({ collections }) => collections)
      : catalog().listCollections()
    ).map(({ id }) => id)
  );
  const { done } = vectors.ready(userId, configuration.model);
  // 朋友的收藏第一次用到时，用我自己的接口算一次存下；我自己的老收藏要在设置里点头才补算
  const missing = friends ? [...among].filter((id) => !done.has(id)) : [];
  if (missing.length) {
    const queued = vectors.queued(userId);
    queueVectors(
      userId,
      missing.filter((id) => !queued.has(id))
    );
  }
  // 一个算过的都没有，就不为这句话花钱；朋友的正停着时例外，问一次才知道接口好了没有
  const paused = () => vectors.pauseReason(userId) !== null;
  const comparable = [...among].some((id) => done.has(id));
  if (!comparable && !(missing.length && paused())) {
    sendJson(response, 200, { ids: [], left: missing.length });
    return true;
  }

  try {
    const query = await queryVectors(userId, configuration, text);
    sendJson(response, 200, {
      ids: vectors.closest(userId, configuration.model, among, query),
      // 停着的时候不会再往下算，别让页面一直等
      left: paused() ? 0 : missing.length,
    });
  } catch (error) {
    if (!(error instanceof EmbeddingError)) throw error;
    sendJson(response, 502, { error: error.message });
  }
  return true;
}
