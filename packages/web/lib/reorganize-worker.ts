// 后台「重新整理」：一个个让 AI 重写文字、重挑标签，换到收藏上
import { openAuthentication } from "../../auth/index.ts";
import { GitHubRepositoryError } from "../../github/index.ts";
import {
  type Organization,
  OrganizerError,
  type TagChoice,
} from "../../organizer/index.ts";
import type {
  ReorganizeItem,
  ReorganizeQueue,
} from "../../reorganize/index.ts";
import { organizeRepository, pickCollectionTags } from "./organize.ts";
import { canReorganize } from "./reorganize-data.ts";
import type { DraftOwner, WebServerOptions } from "./services.ts";

// 连着这么多个都没成，多半是接口那边出了毛病，先停下，不拿剩下的去撞
const missesBeforeStop = 3;

export async function processReorganizeQueue(
  queue: ReorganizeQueue,
  authentication: ReturnType<typeof openAuthentication>,
  resolveOwner: (
    userId: string
  ) => (DraftOwner & { accessToken: string }) | null,
  options: WebServerOptions,
  /** 文字换了新的，向量也要重算 */
  queueVectors: (userId: string, collectionIds: number[]) => void,
  shouldStop: () => boolean
): Promise<void> {
  const misses = new Map<string, number>();

  const failed = (item: ReorganizeItem, error: unknown): void => {
    const reason = error instanceof Error ? error.message : "重新整理失败";
    // 密钥、额度、登录这类毛病换一条也一样过不去：放回去停下，修好了接着跑，不记成这条没成
    if (concernsEveryone(error) && !item.retry) {
      queue.putBack(item.id);
      queue.stop(item.userId, reason);
      return;
    }
    queue.markFailed(item.id, reason);
    if (item.retry) return;
    const count = (misses.get(item.userId) ?? 0) + 1;
    misses.set(item.userId, count);
    if (count < missesBeforeStop) return;
    misses.delete(item.userId);
    queue.stop(
      item.userId,
      `连着 ${missesBeforeStop} 个都没整理成。最后一个的原因：${reason}`
    );
  };

  while (!shouldStop()) {
    const item = queue.claimNext();
    if (!item) return;
    const owner = resolveOwner(item.userId);
    if (!owner) {
      failed(
        item,
        new GitHubRepositoryError(
          "unauthorized",
          "GitHub 登录已过期，重新登录后再继续"
        )
      );
      continue;
    }
    const collection = owner.catalog.getCollection(item.collectionId);
    if (!collection || !canReorganize(collection, item.mode)) {
      queue.drop(item.id);
      continue;
    }
    try {
      const context = { ...owner, options, authentication };
      let organized: Organization | TagChoice;
      if (item.mode === "tags") {
        organized = await pickCollectionTags(context, collection);
      } else {
        const repository = await options.repositories.read(
          collection.repository.canonicalUrl,
          owner.accessToken
        );
        if (repository.id !== collection.repository.id) {
          throw new Error("这个地址现在是另一个仓库了，没有替换");
        }
        organized = await organizeRepository(context, repository);
      }
      owner.catalog.reorganizeCollection(collection.id, organized);
      queue.markSucceeded(item.id);
      // 只重挑标签的文字没变
      if (item.mode === "all") queueVectors(item.userId, [collection.id]);
      misses.delete(item.userId);
    } catch (error) {
      failed(item, error);
    }
  }
}

function concernsEveryone(error: unknown): boolean {
  if (error instanceof OrganizerError) {
    return ["not_configured", "unauthorized", "quota"].includes(error.code);
  }
  return (
    error instanceof GitHubRepositoryError &&
    ["unauthorized", "rate_limited"].includes(error.code)
  );
}
