// 设置页「向量」那一栏要的：老收藏算了多少、要不要先问一句再补算
import type { VectorConfiguration } from "../../auth/index.ts";
import type { VectorStore } from "../../vectors/index.ts";
import { vectorBatchSize } from "./vector-worker.ts";

export interface VectorProgress {
  /** 在用的收藏一共几个、在这个模型下算过几个、其中接口不收的几个 */
  total: number;
  ready: number;
  rejected: number;
  /**
   * ask      有没算过的，等用户点头
   * running  点过头了，正在算
   * stopped  算到一半接口出了毛病，停着
   * done     都算过了
   */
  phase: "ask" | "running" | "stopped" | "done";
  /** 停着的原因：服务商的原话 */
  reason: string | null;
  /** 剩下的大约要调用几次接口 */
  calls: number;
  /** 以前用别的模型算过：这次是换了模型，要全部重算 */
  changedModel: boolean;
}

/** 还没在现在这个模型下算过的 */
export function missingVectors(
  vectors: VectorStore,
  userId: string,
  model: string,
  collectionIds: number[]
): number[] {
  const { done } = vectors.ready(userId, model);
  return collectionIds.filter((id) => !done.has(id));
}

/** 现在到哪一步，全靠「还差几个、差的是不是都排上队了」算出来，不另存，不会和实际对不上 */
export function vectorProgress(
  vectors: VectorStore,
  userId: string,
  { model }: VectorConfiguration,
  collectionIds: number[]
): VectorProgress {
  const missing = missingVectors(vectors, userId, model, collectionIds);
  const { rejected } = vectors.ready(userId, model);
  const queued = vectors.queued(userId);
  const reason = vectors.pauseReason(userId);
  const agreed = missing.every((id) => queued.has(id));
  return {
    total: collectionIds.length,
    ready: collectionIds.length - missing.length,
    rejected: collectionIds.filter((id) => rejected.has(id)).length,
    phase: !missing.length
      ? "done"
      : !agreed
        ? "ask"
        : reason === null
          ? "running"
          : "stopped",
    reason,
    calls: Math.ceil(missing.length / vectorBatchSize),
    changedModel: vectors.hasOtherModel(userId, model),
  };
}
