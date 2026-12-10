// 分类：清单 + 改一个分类的那一块。
// 原来分类设置页能做的一样不少：新增一级 / 子分类、改名、排序、颜色图标、分类说明、停用并迁移、重新启用、删除、采纳或忽略分类建议。
// 每一样都走原来的分类地址，服务器办完回新的设置数据，这里照着更新。

import {
  icon,
  categoryIcon,
  categoryIconNames,
  categoryColorNames,
} from "../icons.js";
import {
  escapeHtml,
  sameKey,
  toast,
  openMenu,
  toneIcon,
  paintBars,
} from "../kit.js";
import { state, store, send } from "../store.js";

const MAX_NAME = state.limits.categoryName;
const MAX_NOTE = state.limits.categoryNote;

/** 发一个分类操作；失败时说原因，回 false */
async function change(action, fields) {
  try {
    await send(`/settings/categories/${action}`, { fields });
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}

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

    const byId = (id) => state.categories.find((cat) => cat.id === id);
    const roots = () =>
      state.categories.filter((cat) => !cat.parent && cat.enabled);
    const childrenOf = (id) =>
      state.categories.filter((cat) => cat.parent === id);
    const ordered = () =>
      roots().flatMap((root) => [
        root,
        ...childrenOf(root.id).filter((cat) => cat.enabled),
      ]);
    const disabled = () => state.categories.filter((cat) => !cat.enabled);
    const total = (cat) =>
      cat.count +
      childrenOf(cat.id).reduce((sum, child) => sum + child.count, 0);
    const path = (cat) =>
      cat.parent ? `${byId(cat.parent).name} / ${cat.name}` : cat.name;

    function rowHtml(cat, max) {
      const count = cat.parent ? cat.count : total(cat);
      return `<li class="cat-li${cat.parent ? " is-child" : ""}${cat.enabled ? "" : " is-off"}" data-id="${escapeHtml(cat.id)}">
  <button class="row cat-row${selected === cat.id ? " is-on" : ""}" type="button" aria-expanded="${selected === cat.id}">
    ${toneIcon(cat)}
    <span class="cat-name"><span class="cut">${escapeHtml(cat.name)}</span>${cat.enabled ? "" : '<span class="pill">已停用</span>'}</span>
    <span class="cat-count"><span class="bar"><i data-bar="${max ? Math.max(count ? 3 : 0, Math.round((count / max) * 100)) : 0}"></i></span><b>${count}</b></span>
    <span class="cat-note${cat.note ? "" : " is-empty"}">${cat.note ? escapeHtml(cat.note) : "还没写"}</span>
    ${icon("chevronRight", "icon row-chev")}
  </button>
</li>`;
    }

    function render() {
      const list = ordered();
      const off = disabled();
      const max = Math.max(1, ...roots().map(total));
      host.innerHTML = `<div class="sec-head"><p class="lead">${this_lead}</p><div class="sec-acts"><button class="btn" type="button" data-act="add">${icon("plus")}新增分类</button></div></div>
${
  state.suggestions.length
    ? `<div class="sheet sug"><h3 class="group-title">AI 的分类建议<small>整理时觉得现有分类放不下，才会提</small></h3><ul class="sug-list">${state.suggestions
        .map(
          (item, index) =>
            `<li class="sug-row"><p><b>「${escapeHtml(item.name)}」</b><span>采纳后多一个一级分类，颜色图标先自动配，之后可以改。</span></p><div class="sug-acts"><button class="btn btn--primary" type="button" data-act="adopt" data-index="${index}">采纳</button><button class="btn" type="button" data-act="ignore" data-index="${index}">忽略</button></div></li>`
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
    ? `<h3 class="group-title group-title--gap">已停用<small>整理时 AI 不会往里放，名字和外观都留着</small></h3><div class="table cat-table"><ul class="rows">${off.map((cat) => rowHtml(cat, max)).join("")}</ul></div>`
    : ""
}`;
      paintBars(host);
      if (selected && editor.isOpen() && editor.key() === `cat:${selected}`)
        openFor(selected, { keep: true });
    }
    const this_lead = escapeHtml(this.lead);

    // ---------- 改一个分类 ----------
    function editorHtml(cat) {
      const isRoot = !cat.parent;
      const kids = childrenOf(cat.id);
      const siblings = state.categories.filter(
        (item) => item.parent === cat.parent && item.enabled
      );
      const index = siblings.indexOf(cat);
      const count = isRoot ? total(cat) : cat.count;
      const activeKids = kids.filter((kid) => kid.enabled).length;
      const swatches = Object.entries(categoryColorNames())
        .map(
          ([color, name]) =>
            `<button class="swatch tone-${color}${cat.color === color ? " is-on" : ""}" type="button" role="radio" aria-checked="${cat.color === color}" data-color="${color}" title="${name}" aria-label="${name}"></button>`
        )
        .join("");
      const icons = Object.entries(categoryIconNames())
        .map(
          ([name, label]) =>
            `<button class="iconpick${cat.icon === name ? " is-on" : ""}" type="button" role="radio" aria-checked="${cat.icon === name}" data-icon="${name}" title="${label}" aria-label="${label}">${categoryIcon(name)}</button>`
        )
        .join("");
      const danger = !cat.enabled
        ? `<div class="ed-line"><p>重新启用后，整理时 AI 又可以往这里放。${cat.parent && !byId(cat.parent).enabled ? "它的上一级还停用着，要先启用上一级。" : ""}</p><button class="btn btn--primary" type="button" data-act="enable"${cat.parent && !byId(cat.parent).enabled ? " disabled" : ""}>重新启用</button></div>`
        : `<div class="ed-line"><p><b>停用</b>整理时 AI 不再往这里放。${
            activeKids
              ? `下面还有 ${activeKids} 个在用的子分类，要先停用或删掉它们。`
              : cat.count
                ? `里面的 ${cat.count} 个项目要先搬到别的分类。`
                : "里面没有项目，可以直接停用。"
          }</p>${
            activeKids
              ? '<button class="btn" type="button" disabled>停用</button>'
              : cat.count
                ? `<div class="ed-pair"><button class="btn btn--select" type="button" data-act="pick-target"><span data-target-label>搬到哪个分类</span>${icon("chevronDown")}</button><button class="btn" type="button" data-act="disable" disabled>搬走并停用</button></div>`
                : '<button class="btn" type="button" data-act="disable">停用</button>'
          }</div>${
            cat.id === "other"
              ? '<div class="ed-line"><p><b>删除</b>「其他」是放不进别处的项目的去处，删别的分类时项目也往这里放，所以它不能删。</p></div>'
              : `<div class="ed-line" data-delete><p><b>删除</b>${kids.length ? `下面还有 ${kids.length} 个子分类，要先删掉或停用它们。` : `${cat.count ? `里面的 ${cat.count} 个项目会移到「其他」，收藏不会丢。` : "里面没有项目。"}删了不能恢复。`}</p><button class="btn btn--danger" type="button" data-act="delete"${kids.length ? " disabled" : ""}>删除…</button></div>`
          }`;
      return `<div class="ed-head"><span class="ed-ic tone-${cat.color}" data-ed-icon>${categoryIcon(cat.icon)}</span><input class="ed-name" type="text" value="${escapeHtml(cat.name)}" maxlength="${MAX_NAME}" aria-label="分类名称" autocomplete="off" spellcheck="false" data-field="name"></div>
<p class="ed-sub">${isRoot ? "一级分类" : `子分类，在「${escapeHtml(byId(cat.parent).name)}」下面`}<span class="ed-preview">首页分类条上长这样<span class="chip-preview tone-${cat.color}" data-ed-chip>${categoryIcon(cat.icon)}<span>${escapeHtml(cat.name)}</span><i>${count}</i></span></span></p>
<section><h3>颜色</h3><div class="swatches" role="radiogroup" aria-label="颜色">${swatches}</div></section>
<section><h3>图标</h3><div class="iconset tone-${cat.color}" role="radiogroup" aria-label="图标" data-ed-iconset>${icons}</div></section>
<section><h3>分类说明<small>写给整理收藏的 AI 看：什么样的项目放这里</small></h3>
  <textarea class="textarea" rows="4" maxlength="${MAX_NOTE}" placeholder="比如：凡是给 AI 助手用的技能包，不管什么领域，一律放这里。" aria-label="分类说明" data-field="note">${escapeHtml(cat.note)}</textarea>
  <p class="field-foot"><span>写了「一律」的，优先于按领域分。</span><span class="counter" data-counter>${cat.note.length} / ${MAX_NOTE}</span></p>
</section>
${
  isRoot && cat.enabled
    ? `<section><h3>子分类<small>分类最多两级</small></h3>${
        kids.length
          ? `<ul class="kid-list">${kids.map((kid) => `<li><button class="kid" type="button" data-open="${escapeHtml(kid.id)}">${toneIcon(kid)}<span class="cut">${escapeHtml(kid.name)}</span>${kid.enabled ? "" : '<span class="pill">已停用</span>'}<i>${kid.count}</i>${icon("chevronRight", "icon row-chev")}</button></li>`).join("")}</ul>`
          : ""
      }<form class="inline-add" data-form="add-child"><input class="input" type="text" maxlength="${MAX_NAME}" placeholder="加一个子分类，比如「前端」" aria-label="子分类名称" autocomplete="off"><button class="btn" type="submit">添加</button></form></section>`
    : ""
}
${
  cat.enabled
    ? `<section><h3>顺序</h3><div class="order"><button class="btn btn--icon" type="button" data-act="up" aria-label="上移"${index <= 0 ? " disabled" : ""}>${icon("arrowUp")}</button><button class="btn btn--icon" type="button" data-act="down" aria-label="下移"${index >= siblings.length - 1 ? " disabled" : ""}>${icon("arrowDown")}</button><span>${isRoot ? "一级分类里" : "同级里"}排第 ${index + 1} 个，共 ${siblings.length} 个</span></div></section>`
    : ""
}
<section class="ed-danger"><h3>${cat.enabled ? "不用它了" : "已停用"}</h3>${danger}</section>`;
    }

    function openFor(id, { keep = false } = {}) {
      const cat = byId(id);
      if (!cat) return;
      selected = id;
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
        render(content, foot) {
          content.innerHTML = editorHtml(cat);
          const count = cat.parent ? cat.count : total(cat);
          foot.innerHTML = `<a class="btn dock-go" href="/?cat=${encodeURIComponent(cat.id)}"${count ? "" : ' aria-disabled="true" tabindex="-1"'}>${count ? `去首页看这一类的 ${count} 个项目` : "这一类里还没有项目"}${count ? icon("arrowOut") : ""}</a>`;
          wireEditor(content, cat);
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

    function wireEditor(content, cat) {
      let target = null;
      const nameInput = content.querySelector('[data-field="name"]');
      const noteInput = content.querySelector('[data-field="note"]');
      const chip = content.querySelector("[data-ed-chip]");

      const refreshLook = () => {
        content.querySelector("[data-ed-icon]").className =
          `ed-ic tone-${cat.color}`;
        content.querySelector("[data-ed-icon]").innerHTML = categoryIcon(
          cat.icon
        );
        chip.className = `chip-preview tone-${cat.color}`;
        chip.querySelector("svg").outerHTML = categoryIcon(cat.icon);
        content.querySelector("[data-ed-iconset]").className =
          `iconset tone-${cat.color}`;
        content.querySelectorAll(".swatch").forEach((node) => {
          const on = node.dataset.color === cat.color;
          node.classList.toggle("is-on", on);
          node.setAttribute("aria-checked", String(on));
        });
        content.querySelectorAll(".iconpick").forEach((node) => {
          const on = node.dataset.icon === cat.icon;
          node.classList.toggle("is-on", on);
          node.setAttribute("aria-checked", String(on));
        });
        patchRow(cat);
      };

      async function commitName() {
        const name = nameInput.value.trim();
        if (name === cat.name) return (nameInput.value = cat.name);
        if (!name) {
          nameInput.value = cat.name;
          return toast("分类名称不能为空，没有改。");
        }
        if (
          state.categories.some(
            (item) => item !== cat && sameKey(item.name) === sameKey(name)
          )
        ) {
          nameInput.value = cat.name;
          return toast(`已经有一个叫「${name}」的分类了，没有改。`);
        }
        if (
          !(await change("rename", [
            ["categoryId", cat.id],
            ["name", name],
          ]))
        ) {
          nameInput.value = cat.name;
          return;
        }
        nameInput.value = cat.name;
        chip.querySelector("span").textContent = cat.name;
        patchRow(cat);
        editor.saved();
        store.emit("categories");
      }
      nameInput.addEventListener(
        "input",
        () =>
          (chip.querySelector("span").textContent = nameInput.value || cat.name)
      );
      nameInput.addEventListener("blur", commitName);
      nameInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") nameInput.blur();
        if (event.key === "Escape") nameInput.value = cat.name;
      });

      noteInput.addEventListener(
        "input",
        () =>
          (content.querySelector("[data-counter]").textContent =
            `${noteInput.value.length} / ${MAX_NOTE}`)
      );
      noteInput.addEventListener("blur", async () => {
        const note = noteInput.value.trim();
        if (note === cat.note) return;
        if (
          !(await change("note", [
            ["categoryId", cat.id],
            ["note", note],
          ]))
        )
          return;
        patchRow(cat);
        editor.saved();
        store.emit("categories");
      });
      noteInput.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          noteInput.value = cat.note;
          content.querySelector("[data-counter]").textContent =
            `${cat.note.length} / ${MAX_NOTE}`;
        }
      });

      const setLook = async (look) => {
        if (
          !(await change("appearance", [
            ["categoryId", cat.id],
            ["color", look.color ?? cat.color],
            ["icon", look.icon ?? cat.icon],
          ]))
        )
          return;
        refreshLook();
        editor.saved();
        store.emit("categories");
      };

      content.addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = event.target.querySelector("input");
        const name = input.value.trim();
        if (!name) return input.focus();
        if (
          state.categories.some((item) => sameKey(item.name) === sameKey(name))
        )
          return toast(`已经有一个叫「${name}」的分类了。`);
        if (
          !(await change("add", [
            ["name", name],
            ["parentId", cat.id],
          ]))
        )
          return;
        store.emit("categories");
        render();
        toast(`已在「${cat.name}」下面加了「${name}」。`);
      });

      content.addEventListener("click", async (event) => {
        const swatch = event.target.closest(".swatch");
        if (swatch) return setLook({ color: swatch.dataset.color });
        const pick = event.target.closest(".iconpick");
        if (pick) return setLook({ icon: pick.dataset.icon });
        const kid = event.target.closest("[data-open]");
        if (kid) return openFor(kid.dataset.open);
        const act = event.target.closest("[data-act]")?.dataset.act;
        if (!act) return;

        if (act === "up" || act === "down") {
          if (
            !(await change("move", [
              ["categoryId", cat.id],
              ["direction", act],
            ]))
          )
            return;
          store.emit("categories");
          render();
          return editor.saved();
        }
        if (act === "pick-target") {
          const anchor = event.target.closest("[data-act]");
          return openMenu({
            anchor,
            label: "搬到哪个分类",
            align: "left",
            items: [
              { title: `把这 ${cat.count} 个项目搬到` },
              ...state.categories
                .filter(
                  (item) =>
                    item.enabled && item !== cat && item.parent !== cat.id
                )
                .map((item) => ({
                  label: path(item),
                  cat: item,
                  value: item.id,
                })),
            ],
            onPick(item) {
              target = byId(item.value);
              anchor.querySelector("[data-target-label]").textContent =
                `搬到「${path(target)}」`;
              anchor.classList.add("is-set");
              content.querySelector('[data-act="disable"]').disabled = false;
            },
          });
        }
        if (act === "disable") {
          const moved = cat.count;
          if (moved && !target) return;
          const to = target;
          if (
            !(await change("disable", [
              ["categoryId", cat.id],
              ...(moved ? [["migrateToId", to.id]] : []),
            ]))
          )
            return;
          store.emit("categories");
          selected = null;
          editor.close({ focus: false });
          render();
          return toast(
            moved
              ? `「${cat.name}」已停用，${moved} 个项目搬到了「${to.name}」。`
              : `「${cat.name}」已停用。`
          );
        }
        if (act === "enable") {
          if (!(await change("enable", [["categoryId", cat.id]]))) return;
          store.emit("categories");
          render();
          openFor(cat.id);
          return toast(`「${cat.name}」重新启用了。`);
        }
        if (act === "delete") {
          const line = event.target.closest("[data-delete]");
          line.innerHTML = `<p><b>真的删除「${escapeHtml(cat.name)}」？</b>${cat.count ? `里面的 ${cat.count} 个项目会移到「其他」。` : ""}删了不能恢复。</p><div class="ed-pair"><button class="btn" type="button" data-act="delete-no">不删了</button><button class="btn btn--danger-solid" type="button" data-act="delete-yes">删除</button></div>`;
          return line.querySelector('[data-act="delete-no"]').focus();
        }
        if (act === "delete-no") return openFor(cat.id, { keep: true });
        if (act === "delete-yes") {
          const { name, count } = cat;
          if (!(await change("delete", [["categoryId", cat.id]]))) return;
          store.emit("categories");
          selected = null;
          editor.close({ focus: false });
          render();
          return toast(
            `「${name}」删掉了${count ? `，${count} 个项目移到了「其他」` : ""}。`
          );
        }
      });
    }

    // ---------- 新增分类：和改分类是同一块，只是名字空着 ----------
    function openNew() {
      const draft = { name: "", parent: null, color: "", icon: "folder" };
      selected = null;
      host
        .querySelectorAll(".cat-row.is-on")
        .forEach((row) => row.classList.remove("is-on"));
      editor.open({
        key: "cat:new",
        anchor: host.querySelector(".sec-head"),
        returnTo: host.querySelector('[data-act="add"]'),
        label: "新增分类",
        stateText: "",
        render(content, foot) {
          const paint = () => {
            const shown = draft.color || "gray";
            content.innerHTML = `<div class="ed-head"><span class="ed-ic tone-${shown}">${categoryIcon(draft.icon)}</span><input class="ed-name" type="text" value="${escapeHtml(draft.name)}" maxlength="${MAX_NAME}" placeholder="新分类叫什么" aria-label="分类名称" autocomplete="off" spellcheck="false" data-field="name"></div>
<p class="ed-sub">新增分类</p>
<section><h3>放在哪里</h3><button class="btn btn--select is-set" type="button" data-act="parent"><span>${draft.parent ? `「${escapeHtml(byId(draft.parent).name)}」下面的子分类` : "作为一级分类"}</span>${icon("chevronDown")}</button></section>
<section><h3>颜色<small>不挑就自动配一个用得最少的</small></h3><div class="swatches" role="radiogroup" aria-label="颜色"><button class="swatch-auto${draft.color ? "" : " is-on"}" type="button" role="radio" aria-checked="${!draft.color}" data-color="">自动</button>${Object.entries(
              categoryColorNames()
            )
              .map(
                ([color, name]) =>
                  `<button class="swatch tone-${color}${draft.color === color ? " is-on" : ""}" type="button" role="radio" aria-checked="${draft.color === color}" data-color="${color}" title="${name}" aria-label="${name}"></button>`
              )
              .join("")}</div></section>
<section><h3>图标</h3><div class="iconset tone-${shown}" role="radiogroup" aria-label="图标">${Object.entries(
              categoryIconNames()
            )
              .map(
                ([name, label]) =>
                  `<button class="iconpick${draft.icon === name ? " is-on" : ""}" type="button" role="radio" aria-checked="${draft.icon === name}" data-icon="${name}" title="${label}" aria-label="${label}">${categoryIcon(name)}</button>`
              )
              .join("")}</div></section>`;
          };
          paint();
          foot.innerHTML =
            '<button class="btn btn--primary dock-go" type="button" data-act="create">新增这个分类</button>';
          content
            .querySelector('[data-field="name"]')
            .focus({ preventScroll: true });
          const create = async () => {
            const name = draft.name.trim();
            if (!name) {
              toast("先给新分类起个名字。");
              return content.querySelector('[data-field="name"]').focus();
            }
            if (
              state.categories.some(
                (item) => sameKey(item.name) === sameKey(name)
              )
            )
              return toast(`已经有一个叫「${name}」的分类了。`);
            const fields = [
              ["name", name],
              ["icon", draft.icon],
            ];
            if (draft.parent) fields.push(["parentId", draft.parent]);
            if (draft.color) fields.push(["color", draft.color]);
            if (!(await change("add", fields))) return;
            const created = state.categories.find((item) => item.name === name);
            store.emit("categories");
            render();
            if (created) openFor(created.id);
            toast(
              `新增了分类「${name}」。给它写一句分类说明，AI 才知道什么往里放。`
            );
          };
          content.addEventListener("input", (event) => {
            if (event.target.matches('[data-field="name"]'))
              draft.name = event.target.value;
          });
          content.addEventListener("keydown", (event) => {
            if (
              event.key === "Enter" &&
              event.target.matches('[data-field="name"]')
            )
              create();
          });
          content.addEventListener("click", (event) => {
            const swatch = event.target.closest("[data-color]");
            const pick = event.target.closest(".iconpick");
            if (swatch) draft.color = swatch.dataset.color;
            if (pick) draft.icon = pick.dataset.icon;
            if (swatch || pick) return paint();
            if (event.target.closest('[data-act="parent"]')) {
              openMenu({
                anchor: event.target.closest('[data-act="parent"]'),
                label: "放在哪里",
                align: "left",
                items: [
                  {
                    label: "作为一级分类",
                    icon: "all",
                    value: null,
                    checked: !draft.parent,
                  },
                  "sep",
                  { title: "放在它下面，当子分类" },
                  ...roots().map((root) => ({
                    label: root.name,
                    cat: root,
                    value: root.id,
                    checked: draft.parent === root.id,
                  })),
                ],
                onPick(item) {
                  draft.parent = item.value;
                  paint();
                },
              });
            }
          });
          foot.addEventListener("click", (event) => {
            if (event.target.closest('[data-act="create"]')) create();
          });
        },
      });
    }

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
        return editor.key() === "cat:new" ? editor.close() : openNew();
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
        () => (key === "new" ? openNew() : hit && openFor(hit.id)),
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
