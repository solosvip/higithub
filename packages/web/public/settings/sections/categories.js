// 分类：清单 + 改一个分类的那一块。
// 原来分类设置页能做的一样不少：新增一级 / 子分类、改名、排序、颜色图标、分类说明、停用并迁移、重新启用、删除、采纳或忽略分类建议。
// 每一样都走原来的分类地址，服务器办完回新的设置数据，这里照着更新。

import { icon } from "../icons.js";
import { escapeHtml, sameKey, toast, toneIcon, paintBars } from "../kit.js";
import { state, store } from "../store.js";
import { wireEditor } from "../category-edit.js";
import { editorHtml } from "../category-form.js";
import { openNew } from "../category-new.js";
import {
  byId,
  change,
  disabled,
  ordered,
  roots,
  total,
} from "../category-tree.js";

export default {
  id: "categories",
  label: "分类",
  icon: "all",
  lead: "收藏按这些分类放。整理时 AI 只能从里面挑，挑不出来才放「其他」；给分类写一句说明，它会照着判断。",
  count: (state) =>
    state.categories.filter((cat) => cat.enabled && !cat.parent).length,
  flag: (state) => state.suggestions.length,
  status(state) {
    const on = state.categories.filter((cat) => cat.enabled);
    const noted = on.filter((cat) => cat.note).length;
    const off = state.categories.length - on.length;
    return `${on.length} 个${noted ? `，${noted} 个写了分类说明` : "，都还没写分类说明"}${off ? `，${off} 个已停用` : ""}`;
  },

  mount(host, ctx) {
    const { editor } = ctx;
    let selected = null;

    function rowHtml(cat, max) {
      const count = cat.parent ? cat.count : total(cat);
      return `<li class="cat-li${cat.parent ? " is-child" : ""}${cat.enabled ? "" : " is-off"}" data-id="${escapeHtml(cat.id)}">
  <button class="row cat-row${selected === cat.id ? " is-on" : ""}" type="button" aria-expanded="${selected === cat.id}">
    ${toneIcon(cat)}
    <span class="cat-name"><span class="cut">${escapeHtml(cat.name)}</span>${cat.enabled ? "" : '<span class="pill">已停用</span>'}</span>
    <span class="cat-count"><span class="bar"><i data-bar="${max ? Math.max(count ? 3 : 0, Math.round((count / max) * 100)) : 0}"></i></span>\
<b>${count}</b></span>
    <span class="cat-note${cat.note ? "" : " is-empty"}">${cat.note ? escapeHtml(cat.note) : "还没写"}</span>
    ${icon("chevronRight", "icon row-chev")}
  </button>
</li>`;
    }

    function render() {
      const list = ordered();
      const off = disabled();
      const max = Math.max(1, ...roots().map(total));
      host.innerHTML = `<div class="sec-head"><p class="lead">${this_lead}</p><div class="sec-acts">\
<button class="btn" type="button" data-act="add">${icon("plus")}新增分类</button></div></div>
${
  state.suggestions.length
    ? `<div class="sheet sug"><h3 class="group-title">AI 的分类建议<small>整理时觉得现有分类放不下，才会提</small></h3><ul class="sug-list">${state.suggestions
        .map(
          (item, index) =>
            `<li class="sug-row"><p><b>「${escapeHtml(item.name)}」</b><span>采纳后多一个一级分类，颜色图标先自动配，之后可以改。</span></p>\
<div class="sug-acts"><button class="btn btn--primary" type="button" data-act="adopt" data-index="${index}">采纳</button>\
<button class="btn" type="button" data-act="ignore" data-index="${index}">忽略</button></div></li>`
        )
        .join("")}</ul></div>`
    : ""
}
<div class="table cat-table" data-anchor>
  <div class="thead" aria-hidden="true"><span>分类</span><span>在用的项目</span><span>分类说明（写给 AI 看）</span></div>
  <ul class="rows">${list.map((cat) => rowHtml(cat, max)).join("")}</ul>
</div>
<p class="note">这里的顺序用在「移动分类」的菜单和交给 AI 的分类表里；首页的分类条按里面的项目数从多到少排。</p>
${
  off.length
    ? `<h3 class="group-title group-title--gap">已停用<small>整理时 AI 不会往里放，名字和外观都留着</small></h3><div class="table cat-table">\
<ul class="rows">${off.map((cat) => rowHtml(cat, max)).join("")}</ul></div>`
    : ""
}`;
      paintBars(host);
      if (selected && editor.isOpen() && editor.key() === `cat:${selected}`)
        openFor(selected, { keep: true });
    }
    const this_lead = escapeHtml(this.lead);

    function openFor(id, { keep = false } = {}) {
      const cat = byId(id);
      if (!cat) return;
      selected = id;
      let kidName = null;
      const list = [...ordered(), ...disabled()];
      const at = list.indexOf(cat);
      const li = host.querySelector(`.cat-li[data-id="${CSS.escape(id)}"]`);
      host.querySelectorAll(".cat-row").forEach((row) => {
        const on = row.parentElement === li;
        row.classList.toggle("is-on", on);
        row.setAttribute("aria-expanded", String(on));
      });
      // 用上一个 / 下一个翻到屏幕外的那一行时，清单跟着滚到看得见
      if (!keep && editor.mode() === "dock")
        li?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      editor.open({
        key: `cat:${id}`,
        anchor: li?.querySelector(".cat-row"),
        label: `改分类「${cat.name}」`,
        pos: `${at + 1} / ${list.length}`,
        onPrev: at > 0 ? () => openFor(list[at - 1].id) : "off",
        onNext: at < list.length - 1 ? () => openFor(list[at + 1].id) : "off",
        onClose(info) {
          if (info?.silent) return;
          selected = null;
          host.querySelectorAll(".cat-row.is-on").forEach((row) => {
            row.classList.remove("is-on");
            row.setAttribute("aria-expanded", "false");
          });
        },
        unsaved: () =>
          kidName?.value.trim() &&
          "子分类还没加上。先点「添加」，不要了就把字删掉",
        render(content, foot) {
          content.innerHTML = editorHtml(cat);
          kidName = content.querySelector('[data-form="add-child"] input');
          const count = cat.parent ? cat.count : total(cat);
          foot.innerHTML = `<a class="btn dock-go" href="/?cat=${encodeURIComponent(cat.id)}"${count ? "" : ' aria-disabled="true" tabindex="-1"'}>\
${count ? `去首页看这一类的 ${count} 个项目` : "这一类里还没有项目"}${count ? icon("arrowOut") : ""}</a>`;
          wireEditor(content, cat, editor, page);
          if (!keep && editor.mode() !== "inline")
            content.closest(".dock-scroll")?.scrollTo(0, 0);
        },
      });
    }

    /** 清单里那一行跟着改动更新，不重画整张表（不然正在改的那一块会被冲掉） */
    function patchRow(cat) {
      const li = host.querySelector(`.cat-li[data-id="${CSS.escape(cat.id)}"]`);
      if (!li) return;
      li.querySelector(".tone-ic").outerHTML = toneIcon(cat);
      li.querySelector(".cat-name .cut").textContent = cat.name;
      const note = li.querySelector(".cat-note");
      note.textContent = cat.note || "还没写";
      note.classList.toggle("is-empty", !cat.note);
    }

    const page = {
      render,
      patchRow,
      openFor,
      deselect: () => (selected = null),
    };

    host.addEventListener("click", async (event) => {
      const row = event.target.closest(".cat-row");
      if (row) {
        const id = row.parentElement.dataset.id;
        if (selected === id && editor.isOpen()) return editor.close();
        return openFor(id);
      }
      const act = event.target.closest("[data-act]");
      if (!act || act.closest(".dock-content, .inline-foot")) return;
      if (act.dataset.act === "add")
        return editor.key() === "cat:new"
          ? editor.close()
          : openNew(host, editor, page);
      const item = state.suggestions[Number(act.dataset.index)];
      if (!item) return;
      if (act.dataset.act === "adopt") {
        if (
          state.categories.some(
            (cat) => sameKey(cat.name) === sameKey(item.name)
          )
        )
          return toast(`已经有一个叫「${item.name}」的分类了。`);
        if (!(await change("suggestions/adopt", [["suggestionId", item.id]])))
          return;
        const created = state.categories.find((cat) => cat.name === item.name);
        store.emit("categories");
        render();
        if (created) openFor(created.id);
        return toast(`采纳了，多了一个「${item.name}」分类。`);
      }
      if (act.dataset.act === "ignore") {
        if (!(await change("suggestions/ignore", [["suggestionId", item.id]])))
          return;
        store.emit("categories");
        render();
        return toast(`忽略了「${item.name}」这条建议。`);
      }
    });

    render();
    const open = new URLSearchParams(window.location.search).get("open");
    if (open?.startsWith("cat:")) {
      // 网址里可以写分类的名字（?open=cat:SKILL），也可以写它的编号
      const key = open.slice(4);
      const hit = state.categories.find(
        (cat) => cat.id === key || cat.name === key
      );
      window.setTimeout(
        () =>
          key === "new" ? openNew(host, editor, page) : hit && openFor(hit.id),
        60
      );
    }
    return {
      refresh(topics) {
        if (topics.has("categories-external") || topics.has("tags")) render();
      },
    };
  },
};
