// 「带回来」的进度换进页面的数据：占位的换成正式的，收起来的拿掉，
// 记着哪几个摆在墙最上面、第一次同步到哪了。和服务器来回在 sync.js。

import { pendingItem } from "./arrivals.js";
import { prepareItem } from "./data.js";

/**
 * @param onSwap      一条换了新样子（编号可能跟着变）：(原来的编号, 现在的编号)
 * @param onProgress  第一次同步的进度
 */
export function createIncoming({ library, onSwap, onProgress }) {
  const { db } = library;
  let freshRids = new Set(); // 摆在墙最上面「刚带回来的」那几个
  let progress = null; // 第一次同步的进度

  // 服务器给的一条换进数据：占位的换成正式的，对象还是那一个，别处拿着它不会失效
  let stamp = 0;
  function adoptItem(item, fresh) {
    const oldId = item.id;
    for (const key of Object.keys(item)) delete item[key];
    Object.assign(item, fresh);
    item.version = `sync-${(stamp += 1)}`;
    onSwap(oldId, item.id);
  }
  const toLibraryItem = (raw) => {
    const item = prepareItem(raw, db.categoryById);
    item.root = item.category?.root ?? item.cat;
    return item;
  };

  /** 进度换进数据；有看得见的变化返回 true */
  function apply(next) {
    const byRid = new Map(db.items.map((item) => [item.rid, item]));
    const fresh = new Set();
    const waiting = new Set();
    let changed = false;
    for (const entry of next.entries) {
      if (!entry.firstRun && !entry.onWall) fresh.add(entry.rid);
      const have = byRid.get(entry.rid);
      if (entry.pending) {
        waiting.add(entry.rid);
        const key = `${entry.status}:${entry.pending.paused}:${entry.pending.retriesLeft}`;
        if (have && (!have.pending || have.pendingKey === key)) continue;
        const placeholder = toLibraryItem(
          pendingItem(entry, db.today.toISOString())
        );
        placeholder.pendingKey = key;
        if (have) adoptItem(have, placeholder);
        else db.items.push(placeholder);
        changed = true;
      } else if (entry.item) {
        // 封面还在找的每次都会再带一遍，一样的就不动
        const synced = JSON.stringify(entry.item);
        if (have?.synced === synced) continue;
        const organized = toLibraryItem({ ...entry.item });
        organized.synced = synced;
        if (have) adoptItem(have, organized);
        else db.items.push(organized);
        changed = true;
      }
    }
    // 不在进度里的占位（收起来了、归档了）拿掉
    for (let i = db.items.length - 1; i >= 0; i -= 1) {
      const item = db.items[i];
      if (!item.pending || waiting.has(item.rid)) continue;
      db.items.splice(i, 1);
      changed = true;
    }
    if (
      fresh.size !== freshRids.size ||
      [...fresh].some((r) => !freshRids.has(r))
    )
      changed = true;
    freshRids = fresh;
    const since = progress?.since;
    progress = next.firstRun;
    onProgress(progress);
    if (progress?.since !== since) changed = true;
    if (changed) library.touch();
    return changed;
  }

  return {
    apply,
    freshRids: () => freshRids,
    progress: () => progress,
  };
}
