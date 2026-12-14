// 朋友页：在公用的「找」（find.js）上接好朋友页自己的事——看哪位朋友的、「我也收藏」。
// 这里只有朋友公开的、而且你还没收藏的。几位朋友都有的同一个项目，墙上只摆一块，用最近收藏的那一份。

import { friendsWords } from "./empty-friends.js";
import { createFind } from "./find.js";
import { createLibrary } from "./library.js";
import { createPeople } from "./people.js";
import { toast } from "./toast.js";

const raw = JSON.parse(document.getElementById("library-data").textContent);
const library = createLibrary(raw, new Date());
const { db } = library;

/** 给每条标上都有谁收藏了（自己那一位打头），和「全部朋友」里由哪一条出面 */
function markOwners() {
  const copies = new Map();
  for (const item of [...db.items].sort((a, b) => b.time - a.time))
    copies.set(item.rid, [...(copies.get(item.rid) ?? []), item]);
  const person = (item) => db.people.find(({ login }) => login === item.from);
  for (const items of copies.values())
    for (const item of items) {
      item.lead = item === items[0];
      item.by = [item, ...items.filter((other) => other !== item)].map(person);
    }
}
markOwners();

const peopleBar = document.getElementById("people");
peopleBar.hidden = db.people.length === 0;
const people = createPeople(peopleBar, {
  people: db.people,
  onPick: (login) => find.set({ friend: login }),
});

const find = createFind(library, {
  emptyWords: friendsWords({ people: db.people, joinOpen: db.join }),
  similar: { enabled: raw.similar, where: "friends" },
  // 先定好在谁的收藏里找，再算墙上该有什么
  onState: ({ friend }) =>
    library.narrow(friend, (item) =>
      friend ? item.from === friend : item.lead
    ),
  onPaint({ friend }) {
    const counts = new Map();
    for (const item of db.items)
      counts.set(item.from, (counts.get(item.from) ?? 0) + 1);
    people.update({
      counts,
      total: db.items.filter((item) => item.lead).length,
      selected: friend,
    });
  },
  inspector: {
    // 收下的这次先留在墙上、标着「已收藏」，接着看不会跳走；下次打开这一页就不再出现
    onCollected(item, { id, category, placed, theirCategory }) {
      for (const copy of db.items)
        if (copy.rid === item.rid) {
          copy.mine = id;
          find.wall.refresh(copy.id);
        }
      find.dock.show();
      const look = (action) => ({
        action,
        onAction: () => window.location.assign(`/?open=${id}`),
      });
      if (placed === "already")
        toast(`「${item.name}」你早就收藏过了`, look("去看看"));
      else if (placed === "matched")
        toast(`收进来了，放在「${category}」`, look("去看看"));
      else
        toast(
          `收进来了。你没有「${theirCategory}」这个分类，先放在「${category}」`,
          { ...look("去改分类"), hold: 6000 }
        );
    },
  },
});

find.start({
  missing: "要打开的这一条不在了：可能你已经收藏了它，也可能朋友不再公开",
});
