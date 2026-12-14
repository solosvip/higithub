// 网址：刷新、存书签，条件不丢；别的页面带着一句话回来时也在这里说。

import { monthKey } from "./data.js";
import { rangeFromMonths } from "./timecue.js";
import { toast } from "./toast.js";

export function writeUrl(state) {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.friend) params.set("friend", state.friend);
  if (state.cat) params.set("cat", state.cat);
  if (state.brush)
    params.set(
      "t",
      `${monthKey(state.brush.from)}-${monthKey(state.brush.to)}`
    );
  if (state.sel != null && state.dock) params.set("open", state.sel);
  const query = params.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ""}`;
  if (url !== `${window.location.pathname}${window.location.search}`)
    window.history.replaceState(window.history.state, "", url);
}

/** 网址里的条件读进 state；返回要打开的是哪一个 */
export function readUrl(state, db) {
  const params = new URLSearchParams(window.location.search);
  state.q = params.get("q") ?? "";
  const friend = params.get("friend");
  if (db.people?.some(({ login }) => login === friend)) state.friend = friend;
  // categoryId 是以前首页的写法，别的页面的分类链接和老书签还在用
  const cat = params.get("cat") ?? params.get("categoryId");
  if (cat && db.categoryById.has(cat)) state.cat = cat;
  const t = /^(\d+)-(\d+)$/.exec(params.get("t") ?? "");
  if (t) state.brush = rangeFromMonths(Number(t[1]), Number(t[2]));
  const notices = {
    saved: "保存好了",
    moved: "移好了",
    archived: "已归档",
    reorganized: "重新整理好了",
    exists: "这个项目已经收藏过了，没有再请 AI 整理",
  };
  for (const [key, text] of Object.entries(notices))
    if (params.has(key)) toast(text);
  // 刚才的操作没办成（服务器带着原因回到首页）
  if (db.notice) toast(db.notice, { hold: 8000 });
  const open = Number(params.get("open"));
  return params.has("open") && Number.isFinite(open) ? open : null;
}
