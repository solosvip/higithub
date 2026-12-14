// 首页「我的星标」：在公用的「找」（find.js）上接好首页自己的事——
// 带回星标（sync.js 和服务器来回，拿到的新样子由 incoming.js 换进数据）、第一次同步、归档。

import { api } from "./api.js";
import { homeWords } from "./empty-home.js";
import { createFind } from "./find.js";
import { createFirstRun } from "./first-run.js";
import { createIncoming } from "./incoming.js";
import { createLibrary } from "./library.js";
import { createSync } from "./sync.js";
import { toast } from "./toast.js";

const raw = JSON.parse(document.getElementById("library-data").textContent);
const library = createLibrary(raw, new Date());
const { db, byId } = library;

const firstRun = createFirstRun(document.querySelector(".cues"), {
  onStop: () => sync.stop(),
  onContinue: () => sync.resume("banner"),
  onDismiss: () => sync.dismiss(),
});

const incoming = createIncoming({
  library,
  onSwap(oldId, id) {
    const { state, wall } = find;
    if (oldId === id) return wall.refresh(id);
    wall.adopt(oldId, id);
    if (state.sel === oldId) state.sel = id;
    if (state.pinned === oldId) state.pinned = id;
  },
  onProgress: (progress) => firstRun.show(progress),
});

const find = createFind(library, {
  freshRids: incoming.freshRids,
  since: () => incoming.progress()?.since,
  emptyWords: homeWords({
    news: () => sync.news(),
    firstRun: incoming.progress,
  }),
  similar: { enabled: raw.similar, where: "mine" },
  onGroupAction(key) {
    if (key === "new") sync.shelve();
  },
  onWay(way) {
    if (way === "bring") sync.bring();
    else if (way === "recheck") sync.recheck();
  },
  onPaint: () => sync.paint(),
  onStart: () => incoming.apply(raw.sync),
  inspector: {
    onRetry: (item) => sync.retry(item.itemId),
    onContinue: () => sync.resume(),
    onArchived(item) {
      const { dock, wall } = find;
      const next = dock.neighbour(item.id);
      library.archive(item);
      find.update({ animate: true });
      if (next != null && wall.box(next)) dock.select(next);
      else dock.close();
      toast(`已归档「${item.name}」`, {
        action: "撤销",
        onAction: () =>
          api.restore(item.id).then(
            () => {
              library.restore(item);
              find.update({ animate: true });
              toast(`已恢复「${item.name}」`);
            },
            (error) => toast(error.message)
          ),
      });
    },
  },
});

const libraryEmpty = () => library.pool().items.length === 0;

/** 看一眼发现取消了星标的：服务器已经归档，页面上也拿下来 */
function onArchived(list) {
  let removed = 0;
  for (const { id } of list) {
    const item = byId(id);
    if (!item || item.status === "archived") continue;
    library.archive(item);
    removed += 1;
  }
  if (!removed) return 0;
  find.update({ animate: true });
  return removed;
}

const sync = createSync({
  button: document.getElementById("sync"),
  initial: raw.sync,
  rids: raw.items.map((item) => item.rid),
  today: db.today,
  aiReady: raw.aiReady,
  quiet: libraryEmpty,
  onState(next) {
    if (incoming.apply(next)) find.update({ animate: true });
  },
  onArchived,
  onNews() {
    if (libraryEmpty()) find.update({ animate: false });
  },
});

find.start({
  missing:
    "要打开的这一条不在了，可能已经归档；归档的收藏在头像菜单的「已归档」里",
});
sync.start();
