// 朋友：头像怎么画，和「看哪位朋友的」那一排。

import { icon } from "./icons.js";
import { escapeHtml } from "./search.js";
import { createStrip } from "./strip.js";

/** 圆头像：名字第一个字打底，头像盖在上面；没有头像、图片打不开时就露出那个字 */
export function faceHtml({ name, avatarUrl }) {
  const photo = avatarUrl
    ? `<img src="${escapeHtml(avatarUrl)}" alt="" draggable="false" data-cover-photo>`
    : "";
  return `<span class="face" aria-hidden="true">${escapeHtml([...name][0].toUpperCase())}${photo}</span>`;
}

/** @param onPick 点了哪一位（登录名），点「全部朋友」是 null */
export function createPeople(root, { people, onPick }) {
  const chip = (id, mark, name) =>
    `<button class="cat" type="button" data-id="${escapeHtml(id)}">${mark}<span>${escapeHtml(name)}</span><span class="cat-n"></span></button>`;
  const { scroll, refresh } = createStrip(
    root,
    chip("", icon("friends"), "全部朋友") +
      people
        .map((person) => chip(person.login, faceHtml(person), person.name))
        .join("")
  );
  let selected = null;
  scroll.addEventListener("click", (event) => {
    const button = event.target.closest(".cat");
    if (!button) return;
    const id = button.dataset.id || null;
    onPick(id === selected ? null : id);
  });

  return {
    /** counts：登录名 → 还有几个你没收藏的；total 是全部朋友合起来几个（同一个项目算一次） */
    update({ counts, total, selected: next }) {
      selected = next;
      for (const button of scroll.querySelectorAll(".cat")) {
        const id = button.dataset.id || null;
        const n = id ? (counts.get(id) ?? 0) : total;
        button.lastElementChild.textContent = n;
        button.classList.toggle("is-on", id === selected);
        button.classList.toggle("is-zero", n === 0);
        button.setAttribute("aria-pressed", String(id === selected));
      }
      refresh();
    },
  };
}
