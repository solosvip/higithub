// 「重新整理」要整理哪些、先跑哪几个样品，和设置页要看的进度
import type { Collection } from "../../catalog/index.ts";
import type { ReorganizeMode, ReorganizeRun } from "../../reorganize/index.ts";

/** 这条收藏在这一档里有没有东西可整理：归档的不动；标签是自己定的，就没有标签可重挑 */
export function canReorganize(
  collection: Collection,
  mode: ReorganizeMode
): boolean {
  return (
    collection.status === "active" &&
    !(mode === "tags" && collection.organization.handEdited?.tags)
  );
}

/** 先跑几个样品停下给人看 */
export const sampleSize = 20;

/** 这一档要整理哪些，排在前面的是样品：各分类轮着取一个，尽量每个分类都看得到 */
export function reorganizeOrder(
  collections: Collection[],
  mode: ReorganizeMode
): number[] {
  const groups = new Map<string, number[]>();
  for (const collection of collections) {
    if (!canReorganize(collection, mode)) continue;
    const group = groups.get(collection.category.id) ?? [];
    group.push(collection.id);
    groups.set(collection.category.id, group);
  }
  const order: number[] = [];
  const lists = [...groups.values()];
  for (let round = 0; lists.some((list) => round < list.length); round += 1) {
    for (const list of lists) {
      const id = list[round];
      if (id !== undefined) order.push(id);
    }
  }
  return order;
}

/** 设置页要看的：两档各要整理几个，和现在这一趟到哪了 */
export function reorganizeData<Project>(
  run: ReorganizeRun | null,
  collections: Collection[],
  describe: (collection: Collection) => Project
) {
  const byId = new Map(collections.map((item) => [item.id, item]));
  // 跑完以后又归档、删掉的，这里就不列了
  const project = (id: number): Project | null => {
    const collection = byId.get(id);
    return collection ? describe(collection) : null;
  };
  const count = (mode: ReorganizeMode) =>
    collections.filter((item) => canReorganize(item, mode)).length;
  return {
    sampleSize,
    counts: { all: count("all"), tags: count("tags") },
    run: run
      ? {
          ...run,
          current: run.current === null ? null : project(run.current),
          samples: run.samples.map(project).filter((item) => item !== null),
          failed: run.failed.flatMap(({ id, reason, retrying, ...item }) => {
            const of = project(item.collectionId);
            return of ? [{ id, reason, retrying, project: of }] : [];
          }),
        }
      : null,
  };
}
