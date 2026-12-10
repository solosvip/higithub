// 首页的「带进来」要的两样数据：GitHub 上有哪些还没带回来的星标（只读 GitHub，不调用 AI），
// 和正在带回、刚带回的项目现在是什么样子。路由在 server.ts，页面怎么摆在 public/home/。

import type { Catalog, Collection } from "../../catalog/index.ts";
import type {
  RepositoryReader,
  StarredAbout,
  StarredRepositories,
  StarredRepository,
} from "../../github/index.ts";
import type { ImportItemStatus, ImportTask } from "../../imports/index.ts";
import type { HomeItem } from "./home-page.ts";

/** 打开首页看过一次以后，这么久以内再打开不再去读 GitHub */
export const defaultStarCheckTtlMs = 10 * 60 * 1_000;

/**
 * 读完整的星标列表，顺带做完同步的另一半：来自 Stars、但已经取消星标的收藏自动归档，
 * 点星时间记下来。分页不完整会直接报错，所以不会误归档。
 */
export async function readStars(
  repositories: RepositoryReader,
  catalog: Catalog,
  accessToken: string
): Promise<{ starred: StarredRepositories; archived: Collection[] }> {
  const starred = await repositories.listStarred(accessToken);
  const archived = catalog.archiveUnstarred(
    starred.repositories.map((repository) => repository.id)
  );
  catalog.recordStarredTimes(starred.repositories);
  return { starred, archived };
}

export interface StarLook {
  starred: StarredRepositories;
  /** 这一次看的时候自动归档掉的 */
  archived: Collection[];
  at: number;
}

export interface StarCheck {
  /** 看一眼；刚看过就直接用上次的，除非 force */
  look(
    userId: string,
    catalog: Catalog,
    accessToken: string,
    force?: boolean
  ): Promise<StarLook>;
}

export function createStarCheck(
  repositories: RepositoryReader,
  ttlMs = defaultStarCheckTtlMs,
  /** 真的读了一遍 GitHub 以后（用缓存的那次不算） */
  onRead: (userId: string, starred: StarredRepositories) => void = () => {}
): StarCheck {
  const seen = new Map<string, StarLook>();
  const reading = new Map<string, Promise<StarLook>>();
  return {
    look(userId, catalog, accessToken, force = false) {
      const last = seen.get(userId);
      if (!force && last && Date.now() - last.at < ttlMs) {
        return Promise.resolve(last);
      }
      // 两个标签页同时打开：只读一次 GitHub
      let work = reading.get(userId);
      if (!work) {
        work = readStars(repositories, catalog, accessToken)
          .then((result) => {
            onRead(userId, result.starred);
            const look = { ...result, at: Date.now() };
            seen.set(userId, look);
            return look;
          })
          .finally(() => reading.delete(userId));
        reading.set(userId, work);
      }
      return work;
    },
  };
}

function allCollections(catalog: Catalog): Collection[] {
  return [
    ...catalog.listCollections(),
    ...catalog.searchCollections({ status: "archived", sort: "recent" }),
  ];
}

/** 还没带回来的星标：收藏里没有（归档的也算有），首页上也没有它的位置 */
export function newStars(
  starred: StarredRepository[],
  catalog: Catalog,
  open: ImportTask[]
): StarredRepository[] {
  const have = new Set(
    allCollections(catalog).map((collection) => collection.repository.id)
  );
  for (const task of open) {
    for (const item of task.items) {
      // 墙顶上摆着的、墙上占着位置的都算「有」。整理好的看收藏就够了
      if (
        item.shelf === "fresh" ||
        (item.shelf === "wall" && item.status !== "succeeded")
      )
        have.add(item.repository.id);
    }
  }
  return starred.filter((repository) => !have.has(repository.id));
}

export interface SyncEntry {
  itemId: number;
  /** GitHub 上的仓库编号 */
  rid: number;
  status: ImportItemStatus;
  /** 第一次同步带回来的：直接落到墙上它该在的位置，不摆进「刚带回来的」 */
  firstRun: boolean;
  /** 收进墙里了：同样按时间摆，不进「刚带回来的」 */
  onWall?: true;
  /** 还没整理好、没整理成的带这几项，页面先拿它们摆一块 */
  pending?: {
    owner: string;
    name: string;
    url: string;
    at: string | null;
    about: StarredAbout | null;
    /** 任务被停下了，还没轮到它 */
    paused: boolean;
    error: string | null;
    retriesLeft: number;
  };
  /** 整理好、页面手上还没有（或者封面还没找完）的带这两项 */
  item?: HomeItem;
  coverPending?: boolean;
}

export interface SyncState {
  /** 正在整理的这一批做到哪了；没有在整理的是 null */
  working: { done: number; total: number } | null;
  /** 第一次同步的进度；不是第一次同步是 null */
  firstRun: {
    done: number;
    total: number;
    failed: number;
    running: boolean;
    /** 停下以后还在手上的（正在整理的、单个再试排着的），不算进「还剩几个」 */
    busy: number;
    /** 这一批里最早的点星时间：时间轴一开始就按它铺开，柱子从新到旧长出来 */
    since: string | null;
  } | null;
  entries: SyncEntry[];
}

/** 单条最多重试这么多次，和导入队列的上限一致 */
const maxRetries = 3;

/** 哪几批算第一次同步：开始之前还从来没有从 Stars 收进过任何东西 */
export function firstRunBatches(
  open: ImportTask[],
  catalog: Catalog
): Set<string> {
  let earliest = "";
  if (open.length) {
    for (const collection of allCollections(catalog)) {
      if (collection.source !== "stars") continue;
      if (!earliest || collection.collectedAt < earliest) {
        earliest = collection.collectedAt;
      }
    }
  }
  return new Set(
    open
      .filter((task) => !earliest || earliest >= task.createdAt)
      .map((task) => task.id)
  );
}

export function syncState(input: {
  /** importQueue.listOpen 的结果 */
  open: ImportTask[];
  catalog: Catalog;
  /** 页面手上已经有、封面也定下来了的仓库编号 */
  known: ReadonlySet<number>;
  describe: (collection: Collection) => {
    item: HomeItem;
    coverPending: boolean;
  };
}): SyncState {
  const firstBatches = firstRunBatches(input.open, input.catalog);
  const working = { done: 0, total: 0 };
  const firstRun = {
    done: 0,
    total: 0,
    failed: 0,
    running: false,
    busy: 0,
    since: null as string | null,
  };
  // 横幅只替第一遍带回说话：收起过以后，单个补上的那几个不再把它叫出来
  let announce = false;
  // 同一个仓库在两批里都有时，后一批说了算
  const entries = new Map<number, SyncEntry>();
  for (const task of input.open) {
    const running = task.status === "running";
    const isFirst = firstBatches.has(task.id);
    // 整批都收进墙里的不再计进横幅
    if (isFirst && task.items.some((item) => item.shelf === "fresh")) {
      const { total, succeeded, failed } = task.progress;
      firstRun.total += total;
      firstRun.done += succeeded + failed;
      firstRun.failed += failed;
      firstRun.running ||= running;
      for (const { repository } of task.items) {
        const at = repository.starredAt;
        if (at && (!firstRun.since || at < firstRun.since)) firstRun.since = at;
      }
    }
    for (const item of task.items) {
      if (item.shelf === "history") continue;
      const onWall = item.shelf === "wall";
      const settled = item.status === "succeeded" || item.status === "failed";
      // 停下的那批里，手上那条和单个再试的也算「正在整理」，页面才会接着问进度
      const inHand = !running && (item.status === "processing" || item.solo);
      // 墙上早就没整理成的不是这一趟的活；做完的仍算在总数里，进度才走得到头
      if ((running || inHand) && !(onWall && item.status === "failed")) {
        working.total += 1;
        if (settled) working.done += 1;
      }
      // 收进墙里以后才整理好的：把正式那一条交给页面换掉占位，页面有了就不用再说
      if (
        onWall &&
        item.status === "succeeded" &&
        input.known.has(item.repository.id)
      )
        continue;
      if (isFirst && !onWall) {
        if (inHand) firstRun.busy += 1;
        if (!item.retryCount && item.status !== "failed") announce = true;
      }
      const entry: SyncEntry = {
        itemId: item.id,
        rid: item.repository.id,
        status: item.status,
        firstRun: isFirst,
        ...(onWall ? { onWall: true as const } : {}),
      };
      if (item.status === "succeeded") {
        // 第一次同步几百条：页面已经有的不用每次再说一遍
        const have = input.known.has(item.repository.id);
        if (have && isFirst) continue;
        if (!have) {
          const collection = input.catalog.findByRepositoryId(
            item.repository.id
          );
          if (!collection || collection.status === "archived") continue;
          Object.assign(entry, input.describe(collection));
        }
      } else {
        // 第一次同步只摆整理好的和没整理成的，排着队的只算进进度里；
        // 点过「再试一次」的留在原地，不能一点就从墙上消失
        if (isFirst && !onWall && item.status !== "failed" && !item.retryCount)
          continue;
        // 别的路子已经收进来了（比如贴过链接），不再留占位
        if (
          (onWall || item.status === "failed") &&
          input.catalog.findByRepositoryId(item.repository.id)
        )
          continue;
        const [owner = "", name = ""] = item.repository.fullName.split("/");
        entry.pending = {
          owner,
          name,
          url: item.repository.canonicalUrl,
          at: item.repository.starredAt,
          about: item.repository.about ?? null,
          paused: !running && item.status === "waiting" && !item.solo,
          error: item.errorMessage,
          retriesLeft: Math.max(0, maxRetries - item.retryCount),
        };
      }
      entries.set(entry.rid, entry);
    }
  }
  return {
    working: working.total > working.done ? working : null,
    firstRun: firstRun.total && announce ? firstRun : null,
    entries: [...entries.values()],
  };
}
