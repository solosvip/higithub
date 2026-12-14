// 新增分类：和改分类是同一块，只是名字空着。

import {
  icon,
  categoryIcon,
  categoryIconNames,
  categoryColorNames,
} from "./icons.js";
import { escapeHtml, sameKey, toast, openMenu } from "./kit.js";
import { state, store } from "./store.js";
import { isEnter } from "../home/keys.js";
import { MAX_NAME, byId, change, roots } from "./category-tree.js";

/** @param page  清单那边能做的：render 重画、openFor 打开一个、deselect 取消选中 */
export function openNew(host, editor, page) {
  const { render, openFor, deselect } = page;
  const draft = { name: "", parent: null, color: "", icon: "folder" };
  deselect();
  host
    .querySelectorAll(".cat-row.is-on")
    .forEach((row) => row.classList.remove("is-on"));
  editor.open({
    key: "cat:new",
    anchor: host.querySelector(".sec-head"),
    returnTo: host.querySelector('[data-act="add"]'),
    label: "新增分类",
    stateText: "",
    unsaved: () =>
      draft.name.trim() &&
      "新分类还没建。先点「新增这个分类」，不要了就点右上角的关闭",
    render(content, foot) {
      const paint = () => {
        const shown = draft.color || "gray";
        content.innerHTML = `<div class="ed-head"><span class="ed-ic tone-${shown}">${categoryIcon(draft.icon)}</span>\
<input class="ed-name" type="text" value="${escapeHtml(draft.name)}" maxlength="${MAX_NAME}" placeholder="新分类叫什么" \
aria-label="分类名称" autocomplete="off" spellcheck="false" data-field="name"></div>
<p class="ed-sub">新增分类</p>
<section><h3>放在哪里</h3><button class="btn btn--select is-set" type="button" data-act="parent"><span>\
${draft.parent ? `「${escapeHtml(byId(draft.parent).name)}」下面的子分类` : "作为一级分类"}</span>${icon("chevronDown")}</button></section>
<section><h3>颜色<small>不挑就自动配一个用得最少的</small></h3><div class="swatches" role="radiogroup" aria-label="颜色">\
<button class="swatch-auto${draft.color ? "" : " is-on"}" type="button" role="radio" aria-checked="${!draft.color}" data-color="">自动</button>${Object.entries(
          categoryColorNames()
        )
          .map(
            ([color, name]) =>
              `<button class="swatch tone-${color}${draft.color === color ? " is-on" : ""}" type="button" role="radio" \
aria-checked="${draft.color === color}" data-color="${color}" title="${name}" aria-label="${name}"></button>`
          )
          .join("")}</div></section>
<section><h3>图标</h3><div class="iconset tone-${shown}" role="radiogroup" aria-label="图标">${Object.entries(
          categoryIconNames()
        )
          .map(
            ([name, label]) =>
              `<button class="iconpick${draft.icon === name ? " is-on" : ""}" type="button" role="radio" \
aria-checked="${draft.icon === name}" data-icon="${name}" title="${label}" aria-label="${label}">${categoryIcon(name)}</button>`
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
          state.categories.some((item) => sameKey(item.name) === sameKey(name))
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
        if (isEnter(event) && event.target.matches('[data-field="name"]'))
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
