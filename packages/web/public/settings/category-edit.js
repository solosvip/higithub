// 「改一个分类」那一块：改名、颜色图标、说明、子分类、顺序、停用并搬走、启用、删除。
// 每一样都马上发给服务器，办完让清单跟着变。

import { categoryIcon } from "./icons.js";
import { escapeHtml, sameKey, toast, openMenu } from "./kit.js";
import { state, store } from "./store.js";
import { isEnter } from "../home/keys.js";
import { MAX_NOTE, byId, change, path } from "./category-tree.js";

/**
 * 让「改一个分类」那一块能用起来。
 * @param page  清单那边能做的：render 重画、patchRow 只换一行、openFor 打开另一个、deselect 取消选中
 */
export function wireEditor(content, cat, editor, page) {
  const { render, patchRow, openFor, deselect } = page;
  let target = null;
  const nameInput = content.querySelector('[data-field="name"]');
  const noteInput = content.querySelector('[data-field="note"]');
  const chip = content.querySelector("[data-ed-chip]");

  const refreshLook = () => {
    content.querySelector("[data-ed-icon]").className =
      `ed-ic tone-${cat.color}`;
    content.querySelector("[data-ed-icon]").innerHTML = categoryIcon(cat.icon);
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
    () => (chip.querySelector("span").textContent = nameInput.value || cat.name)
  );
  nameInput.addEventListener("blur", commitName);
  nameInput.addEventListener("keydown", (event) => {
    if (isEnter(event)) nameInput.blur();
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
    if (state.categories.some((item) => sameKey(item.name) === sameKey(name)))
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
              (item) => item.enabled && item !== cat && item.parent !== cat.id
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
      deselect();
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
      line.innerHTML = `<p><b>真的删除「${escapeHtml(cat.name)}」？</b>${cat.count ? `里面的 ${cat.count} 个项目会移到「其他」。` : ""}删了不能恢复。</p>\
<div class="ed-pair"><button class="btn" type="button" data-act="delete-no">不删了</button>\
<button class="btn btn--danger-solid" type="button" data-act="delete-yes">删除</button></div>`;
      return line.querySelector('[data-act="delete-no"]').focus();
    }
    if (act === "delete-no") return openFor(cat.id, { keep: true });
    if (act === "delete-yes") {
      const { name, count } = cat;
      if (!(await change("delete", [["categoryId", cat.id]]))) return;
      store.emit("categories");
      deselect();
      editor.close({ focus: false });
      render();
      return toast(
        `「${name}」删掉了${count ? `，${count} 个项目移到了「其他」` : ""}。`
      );
    }
  });
}
