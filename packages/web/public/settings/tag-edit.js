// 改一个标签（改名、说明、并入另一个、删除），和把几个标签并成一个。
// 每一样都马上发给服务器，办完让表跟着重画。

import { escapeHtml, sameKey, toast, openMenu } from "./kit.js";
import { state, store, send } from "./store.js";
import { isEnter } from "../home/keys.js";
import { mergeHtml } from "./tag-forms.js";

const MAX_NAME = state.limits.tagName;
const MAX_NOTE = state.limits.tagNote;

/** 发一个标签操作；成功回服务器的回话，失败时说原因、回 null */
export async function change(action, fields) {
  try {
    return await send(`/settings/tags/${action}`, { fields });
  } catch (error) {
    toast(error.message);
    return null;
  }
}

export const findTag = (name) => state.tags.find((tag) => tag.name === name);

/**
 * 让「改一个标签」那一栏能用起来。
 * @param page  表那边能做的：render 重画、pick 换成选中这几个、reopen 重开这一栏、flash 让新的亮一下
 */
export function wireSingle(content, tag, editor, page) {
  const { render, pick, reopen, flash } = page;
  let target = null;
  const nameInput = content.querySelector('[data-field="name"]');
  const noteInput = content.querySelector('[data-field="note"]');
  nameInput.addEventListener("blur", async () => {
    const name = nameInput.value.trim();
    if (name === tag.name) return (nameInput.value = tag.name);
    if (!name) {
      nameInput.value = tag.name;
      return toast("标签名称不能为空，没有改。");
    }
    const clash = state.tags.find(
      (item) => item !== tag && sameKey(item.name) === sameKey(name)
    );
    if (clash) {
      nameInput.value = tag.name;
      return toast(
        `表里已经有「${clash.name}」了，没有改。想合成一个，用下面的「并入另一个」。`
      );
    }
    const old = tag.name;
    if (
      !(await change("rename", [
        ["name", old],
        ["newName", name],
      ]))
    ) {
      nameInput.value = old;
      return;
    }
    // 改了名字，服务器回来的是一个新名字的标签：换到它上面接着改；
    // 等服务器的这一会儿右栏已经收起了，就不再选中它
    pick(editor.isOpen() ? [name] : []);
    store.emit("tags");
    render();
    editor.saved(`已保存，${tag.count} 个项目跟着改了`);
    toast(`「${old}」改名成了「${name}」。`);
  });
  nameInput.addEventListener("keydown", (event) => {
    if (isEnter(event)) nameInput.blur();
    if (event.key === "Escape") nameInput.value = tag.name;
  });
  noteInput.addEventListener(
    "input",
    () =>
      (content.querySelector("[data-counter]").textContent =
        `${noteInput.value.length} / ${MAX_NOTE}`)
  );
  noteInput.addEventListener("blur", async () => {
    const note = noteInput.value.trim();
    if (note === tag.note) return;
    if (
      !(await change("note", [
        ["name", tag.name],
        ["note", note],
      ]))
    )
      return;
    editor.saved();
  });
  noteInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      noteInput.value = tag.note;
      content.querySelector("[data-counter]").textContent =
        `${tag.note.length} / ${MAX_NOTE}`;
    }
  });
  content.addEventListener("click", async (event) => {
    const act = event.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "pick-target") {
      const anchor = event.target.closest("[data-act]");
      return openMenu({
        anchor,
        label: "并到哪个标签",
        align: "left",
        filter: true,
        filterHint: "找一个标签",
        items: state.tags
          .filter((item) => item !== tag)
          .map((item) => ({
            label: item.name,
            note: String(item.count),
            value: item.name,
          })),
        onPick(item) {
          target = findTag(item.value);
          anchor.querySelector("[data-target-label]").textContent =
            `并到「${target.name}」`;
          anchor.classList.add("is-set");
          content.querySelector('[data-act="fold-into"]').disabled = false;
        },
      });
    }
    if (act === "fold-into" && target) {
      const { name } = tag;
      const into = target.name;
      if (
        !(await change("merge", [
          ["name", name],
          ["name", into],
          ["into", into],
        ]))
      )
        return;
      flash(into);
      pick([]);
      editor.close({ focus: false });
      store.emit("tags");
      render();
      return toast(`「${name}」并进了「${into}」。`);
    }
    if (act === "delete") {
      const line = event.target.closest("[data-delete]");
      line.innerHTML = `<p><b>真的删除「${escapeHtml(tag.name)}」？</b>${tag.count ? `${tag.count} 个项目上的这个标签会一起去掉。` : ""}删了不能恢复。</p>\
<div class="ed-pair"><button class="btn" type="button" data-act="delete-no">不删了</button>\
<button class="btn btn--danger-solid" type="button" data-act="delete-yes">删除</button></div>`;
      return line.querySelector('[data-act="delete-no"]').focus();
    }
    if (act === "delete-no") return reopen();
    if (act === "delete-yes") {
      const { name } = tag;
      if (!(await change("delete", [["name", name]]))) return;
      pick([]);
      editor.close({ focus: false });
      store.emit("tags");
      render();
      return toast(`「${name}」从表里删掉了。`);
    }
  });
}

/** 把选中的几个并成一个；page 同上 */
export function openMerge(names, editor, { anchor, onClose, page }) {
  const { render, pick, flash } = page;
  const tags = names.map(findTag);
  let keepName = tags.slice().sort((a, b) => b.count - a.count)[0].name;
  let custom = "";
  editor.open({
    key: `tag:merge`,
    anchor,
    label: "合并标签",
    stateText: "",
    onClose,
    unsaved: () =>
      custom.trim() && "还没并。先点下面的「并成…」，不要了就点「不并了」",
    render(content, foot) {
      const paint = () => {
        content.innerHTML = mergeHtml(tags, keepName, custom, editor.mode());
        foot.innerHTML = `<button class="btn" type="button" data-act="cancel">不并了</button>\
<button class="btn btn--primary dock-go" type="button" data-act="merge">并成「${escapeHtml(custom.trim() || keepName)}」</button>`;
      };
      paint();
      content.addEventListener("click", (event) => {
        const chip = event.target.closest("[data-keep]");
        if (!chip) return;
        keepName = chip.dataset.keep;
        custom = "";
        paint();
      });
      content.addEventListener("input", (event) => {
        if (!event.target.matches('[data-field="custom"]')) return;
        custom = event.target.value;
        const final = custom.trim() || keepName;
        content.querySelectorAll("[data-keep]").forEach((chip) => {
          const on = !custom.trim() && chip.dataset.keep === keepName;
          chip.classList.toggle("is-on", on);
          chip.setAttribute("aria-checked", String(on));
        });
        content.querySelector("[data-result]").textContent = `${tags
          .filter((tag) => tag.name !== final)
          .map((tag) => `「${tag.name}」`)
          .join(
            ""
          )}从表里消失，贴着它们的项目改贴「${final}」。同一个项目原来同时贴着其中几个的，只留一个。`;
        foot.querySelector('[data-act="merge"]').textContent =
          `并成「${final}」`;
      });
      foot.onclick = async (event) => {
        const act = event.target.closest("[data-act]")?.dataset.act;
        if (act === "cancel") return editor.close();
        if (act !== "merge") return;
        const final = custom.trim() || keepName;
        const clash = state.tags.find(
          (tag) => !tags.includes(tag) && sameKey(tag.name) === sameKey(final)
        );
        if (clash)
          return toast(
            `表里已经有「${clash.name}」了，换个名字，或者把它也点上一起并。`
          );
        if (final.length > MAX_NAME)
          return toast(`标签最多 ${MAX_NAME} 个字。`);
        const button = foot.querySelector('[data-act="merge"]');
        button.disabled = true;
        const done = await change("merge", [
          ...tags.map((tag) => ["name", tag.name]),
          ["into", keepName],
          ...(custom.trim() ? [["newName", final]] : []),
        ]);
        button.disabled = false;
        if (!done) return;
        flash(final);
        pick([]);
        editor.close({ focus: false });
        store.emit("tags");
        render();
        toast(`并成了「${final}」。`);
      };
    },
  });
}
