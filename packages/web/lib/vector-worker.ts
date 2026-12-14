// 后台算向量：新收的、重新整理过的、用户点头要补算的，排着队分批算。每人一条线，互不耽误
import type { Collection } from "../../catalog/index.ts";
import {
  type Embedder,
  type EmbedderConfiguration,
  EmbeddingError,
  type QueuedVector,
  type VectorStore,
} from "../../vectors/index.ts";

/** 一次给接口几段文字；有的服务商一次最多收 10 段 */
export const vectorBatchSize = 10;
/** 过一会儿可能就好的毛病（限流、服务商故障、连不上）：隔一阵再试这么多次，还不行就停下 */
const maxWaits = 3;
/** 连着这么多段它都不收，多半是设置不对，不是文字的问题：停下，不拿剩下的去撞 */
const refusalsBeforeStop = 3;
/** 有的模型一次只看得下 512 个词元，一个汉字约合一个 */
const maxTextLength = 480;

export interface VectorWorkerInput {
  vectors: VectorStore;
  configurationOf: (userId: string) => EmbedderConfiguration | null;
  /** 按编号找这个人看得到的收藏：自己在用的，和朋友公开的 */
  collectionsOf: (userId: string) => Collection[];
  embedderFor: (configuration: EmbedderConfiguration) => Embedder;
  retryDelayMs: number;
  shouldStop: () => boolean;
}

export interface VectorWorker {
  /** 队里有活儿就开始算；正在算的人不会再开一条 */
  kick(): void;
  readonly running: boolean;
}

/** 拿哪些字去算：先放最能说明它是干什么的，太长时截掉的是后面的详细介绍 */
export function vectorText({ repository, organization }: Collection): string {
  return [
    repository.name,
    organization.oneLine,
    organization.aliases?.join("、"),
    organization.scenarios.join("、"),
    organization.capabilities.join("、"),
    organization.detailedSummary,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, maxTextLength);
}

export function createVectorWorker(
  input: VectorWorkerInput,
  /** 所有人的都算完时调用 */
  onIdle: () => void
): VectorWorker {
  const working = new Set<string>();
  const kick = (): void => {
    if (input.shouldStop()) return;
    for (const userId of input.vectors.waitingUsers()) {
      if (working.has(userId) || !input.configurationOf(userId)) continue;
      working.add(userId);
      void computeFor(input, userId)
        .then(
          () => true,
          (error: unknown) => {
            // 只有读写数据库出错才会到这里：这条线先停，下次有活儿时再开
            console.error("算向量的后台出错", error);
            return false;
          }
        )
        .then((finished) => {
          working.delete(userId);
          // 收尾的这一下又有收藏排进来，接着算
          if (finished) kick();
          if (working.size === 0) onIdle();
        });
    }
  };
  return {
    kick,
    get running() {
      return working.size > 0;
    },
  };
}

async function computeFor(
  input: VectorWorkerInput,
  userId: string
): Promise<void> {
  const { vectors } = input;
  let batchSize = vectorBatchSize;
  let waits = 0;
  let worked = false;
  // 接口说不收的那几段，一直排在队伍最前面：后面有一段通了，才能断定是它们自己的问题
  let refused: QueuedVector[] = [];
  let reason = "";

  while (!input.shouldStop()) {
    const configuration = input.configurationOf(userId);
    if (!configuration || vectors.pauseReason(userId) !== null) return;
    const giveUpRefused = (): void => {
      vectors.save(
        userId,
        configuration.model,
        refused.map((item) => ({ ...item, vector: null }))
      );
      refused = [];
    };
    const batch = vectors.next(userId, batchSize, refused.length);
    if (!batch.length) {
      if (refused.length && !worked) vectors.pause(userId, reason);
      else giveUpRefused();
      return;
    }
    const texts = new Map(
      input.collectionsOf(userId).map((item) => [item.id, vectorText(item)])
    );
    const gone = batch.filter(({ collectionId }) => !texts.has(collectionId));
    if (gone.length) {
      vectors.settle(gone);
      continue;
    }
    try {
      const computed = await input.embedderFor(configuration)(
        batch.map(({ collectionId }) => texts.get(collectionId) ?? ""),
        "document"
      );
      vectors.save(
        userId,
        configuration.model,
        batch.map((item, at) => ({ ...item, vector: computed[at] ?? null }))
      );
      giveUpRefused();
      worked = true;
      waits = 0;
    } catch (error) {
      if (!(error instanceof EmbeddingError)) throw error;
      reason = error.message;
      if (error.kind === "later" && waits < maxWaits) {
        waits += 1;
        await new Promise((resolve) =>
          setTimeout(resolve, input.retryDelayMs * waits)
        );
      } else if (error.kind === "input" && batch.length > 1) {
        // 有的服务商一次只收一段，或者这一批里混着一段它不收的：改成一段一段给
        batchSize = 1;
      } else if (
        error.kind === "input" &&
        refused.length + 1 < refusalsBeforeStop
      ) {
        refused.push(...batch);
      } else {
        vectors.pause(userId, reason);
        return;
      }
    }
  }
}
