import type { Catalog } from "../../catalog/index.ts";
import type { RepositoryReader } from "../../github/index.ts";

/** 补点星时间要用的：这个人的收藏空间和 GitHub 令牌（登录过期时是 null，等下次登录再补） */
export interface StarredTimesOwner {
  catalog: Catalog;
  accessToken: string | null;
}

export interface StarredTimesBackfillInput {
  repositories: RepositoryReader;
  ownerOf: (userId: string) => StarredTimesOwner | null;
  shouldStop: () => boolean;
}

export interface StarredTimesBackfill {
  /** 把这些人排进来，空着就开始补；已经补过的人自动跳过 */
  kick(userIds: string[]): void;
  readonly running: boolean;
}

/**
 * 升级前收的老收藏没有点星时间：拿这个人的 GitHub 令牌读一遍完整星标列表，
 * 对得上的收藏补上。只读 GitHub，不调用 AI，也不归档、不新增收藏；
 * 一个人补成一次就不再补（之后每次同步星标都会顺带更新）。
 * 读 GitHub 失败（登录过期、限流、网络）就放着，下次启动或登录时再试。
 */
export function createStarredTimesBackfill(
  input: StarredTimesBackfillInput,
  /** 手上的人都补完时调用 */
  onIdle: () => void
): StarredTimesBackfill {
  const pending: string[] = [];
  let work: Promise<void> | null = null;
  const run = async () => {
    while (!input.shouldStop()) {
      const userId = pending.shift();
      if (!userId) return;
      const owner = input.ownerOf(userId);
      if (!owner?.accessToken || !owner.catalog.needsStarredTimes()) continue;
      try {
        const starred = await input.repositories.listStarred(owner.accessToken);
        if (input.shouldStop()) return;
        owner.catalog.recordStarredTimes(starred.repositories);
      } catch (error) {
        console.error("补点星时间失败，下次启动或登录时再试", error);
      }
    }
  };
  const start = (): void => {
    if (work) return;
    work = run().finally(() => {
      work = null;
      // 收尾的这一下又有人排进来，接着补
      if (pending.length && !input.shouldStop()) start();
      else onIdle();
    });
  };
  return {
    kick(userIds) {
      for (const userId of userIds) {
        if (!pending.includes(userId)) pending.push(userId);
      }
      start();
    },
    get running() {
      return work !== null;
    },
  };
}
