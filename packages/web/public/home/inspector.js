// 预览栏：不离开墙，就地看清一个项目是不是要找的那个，然后一步去 GitHub。
// 宽屏时停在右边，墙让出位置；窄屏时从下面升起来盖住整页。
// 「⋯」菜单里是原来详情页的全部操作：改简介和标签、换封面、移分类、让 AI 重新整理、归档。

import { coverHtml } from "./cover.js";
import { addTag, editHtml, isDirty, tagKey, tagsOf } from "./edit-form.js";
import { bodyHtml, footHtml, menuHtml, pendingHtml } from "./inspector-view.js";
import { escapeHtml } from "./search.js";
import { icon } from "./icons.js";
import { api } from "./api.js";
import { toast } from "./toast.js";
import { isEnter } from "./keys.js";

const COVER_POLL_MS = 4000;

export function createInspector(
  root,
  {
    db,
    onClose,
    onStep,
    onPick,
    onSearch,
    onChanged,
    onArchived,
    onRetry,
    onContinue,
    onCollected,
  }
) {
  root.innerHTML = `<header class="insp-top"><div class="insp-nav"><button class="icon-btn" type="button" data-act="prev" aria-label="上一个">\
${icon("chevronLeft")}</button><button class="icon-btn" type="button" data-act="next" aria-label="下一个">${icon("chevronRight")}\
</button><span class="insp-pos"></span></div><button class="icon-btn" type="button" data-act="close" aria-label="收起预览">\
${icon("close")}</button></header><div class="insp-scroll" tabindex="-1"><div class="insp-content"></div></div>\
<footer class="insp-foot"></footer><div class="insp-menu" hidden></div><input class="visually-hidden" type="file" \
accept="${escapeHtml(db.coverUpload?.accept ?? "")}" tabindex="-1" aria-hidden="true" data-cover-file>`;
  const pos = root.querySelector(".insp-pos");
  const scroll = root.querySelector(".insp-scroll");
  const content = root.querySelector(".insp-content");
  const foot = root.querySelector(".insp-foot");
  const menu = root.querySelector(".insp-menu");
  const prev = root.querySelector('[data-act="prev"]');
  const next = root.querySelector('[data-act="next"]');
  const fileInput = root.querySelector("[data-cover-file]");

  let current = null;
  let context = null;
  let hideTimer = 0;
  let editing = false;
  let busy = false;
  // 封面的情况：存着哪几种、在不在画。打开「⋯」或改了封面时向服务器要一次
  let coverState = null;
  let pollTimer = 0;

  const paintMenu = (item) =>
    (menu.innerHTML = menuHtml(item, { db, coverState }));

  function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    foot
      .querySelector('[data-act="more"]')
      ?.setAttribute("aria-expanded", "false");
  }

  function render({ keepScroll = false } = {}) {
    const item = current;
    const top = scroll.scrollTop;
    if (item.pending) editing = false;
    content.innerHTML = `<div class="insp-hero tone-${escapeHtml(item.category?.color ?? "gray")}">\
<div class="insp-glow" aria-hidden="true"></div><div class="insp-cover">${coverHtml(item, { lazy: false })}</div></div>\
<div class="insp-body">${item.pending ? pendingHtml(item, db) : editing ? editHtml(item, db) : bodyHtml(item, { db, context, coverState })}</div>`;
    foot.innerHTML = footHtml(item);
    const { index, total } = context;
    pos.textContent =
      index >= 0 ? `${index + 1} / ${total}` : "不在这次的结果里";
    prev.disabled = index <= 0;
    next.disabled = index < 0 ? total === 0 : index >= total - 1;
    scroll.scrollTop = keepScroll ? top : 0;
    // 菜单开着时（比如刚拿到封面的最新情况）重画菜单，别把它关掉
    if (!menu.hidden) {
      paintMenu(item);
      foot
        .querySelector('[data-act="more"]')
        ?.setAttribute("aria-expanded", "true");
    }
  }

  // ---------- 封面的情况 ----------
  async function loadState(id) {
    try {
      const data = await api.state(id);
      if (!current || current.id !== id) return;
      coverState = { id, ...data.cover };
      applyItem(data.item);
      if (!menu.hidden) paintMenu(current);
      watchCover();
    } catch {
      // 拿不到就算了：菜单里先只给上传，别的照旧能用
    }
  }

  /** 封面在找或在画：隔一会儿再看一次，好了自动换上 */
  function watchCover() {
    window.clearTimeout(pollTimer);
    const task = coverState?.task;
    if (
      !current ||
      root.hidden ||
      !(task?.status === "processing" || task?.status === "waiting")
    )
      return;
    const id = current.id;
    pollTimer = window.setTimeout(
      () => current?.id === id && loadState(id),
      COVER_POLL_MS
    );
  }

  /** 服务器回来的新样子换进页面：墙、搜索、预览栏都用新的 */
  function applyItem(fresh) {
    if (!fresh || !current) return;
    const changed = onChanged(fresh);
    if (changed && current.id === changed.id) {
      current = changed;
      render({ keepScroll: true });
    }
  }

  async function run(work, done) {
    if (busy) return;
    busy = true;
    root.classList.add("is-busy");
    try {
      const data = await work();
      if (data.cover && current) coverState = { id: current.id, ...data.cover };
      if (data.item) applyItem(data.item);
      if (done) toast(done);
      watchCover();
      return data;
    } catch (error) {
      toast(error.message);
      return null;
    } finally {
      busy = false;
      root.classList.remove("is-busy");
    }
  }

  // ---------- 改简介和标签 ----------
  async function saveEdit(form) {
    const error = form.querySelector("[data-save-error]");
    error.hidden = true;
    const data = await run(() =>
      api
        .edit(current.id, {
          one: form.elements.one.value,
          utags: tagsOf(form, "utags"),
          ttags: tagsOf(form, "ttags"),
        })
        .catch((problem) => {
          error.textContent = problem.message;
          error.hidden = false;
          throw problem;
        })
    );
    if (data) {
      // 手动加的新标签服务器已经收进表，下次挑的时候就有它
      for (const tag of data.item?.utags ?? []) {
        if (!db.usageTags.some((name) => tagKey(name) === tagKey(tag)))
          db.usageTags.push(tag);
      }
      editing = false;
      render({ keepScroll: false });
      toast("已保存");
    }
  }

  root.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-edit-form]");
    if (!form) return;
    event.preventDefault();
    saveEdit(form);
  });
  root.addEventListener("keydown", (event) => {
    if (isEnter(event) && event.target.matches(".edit-add input")) {
      event.preventDefault();
      addTag(event.target.closest("fieldset"), db);
    }
    if (event.key === "Escape" && !menu.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      foot.querySelector('[data-act="more"]')?.focus();
    }
    if (event.key === "Escape" && editing) {
      event.preventDefault();
      event.stopPropagation();
      editing = false;
      render({ keepScroll: true });
    }
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file || !current) return;
    const id = current.id;
    run(() => api.uploadCover(id, file), "封面换好了");
  });

  root.addEventListener("click", (event) => {
    const target = event.target;
    if (target.closest("[data-remove-tag]")) {
      // 去掉一个以后「最多 4 个」的提示就过时了
      target.closest("fieldset").querySelector("[data-tag-error]").hidden =
        true;
      return target.closest(".edit-chip").remove();
    }
    if (target.closest("[data-add-tag]"))
      return addTag(target.closest("fieldset"), db);
    const tag = target.closest("[data-tag]");
    if (tag) return onSearch(tag.dataset.tag);
    const pick = target.closest("[data-pick]");
    if (pick) return onPick(Number(pick.dataset.pick));
    const cat = target.closest("[data-cat]");
    if (cat) {
      closeMenu();
      if (cat.dataset.cat !== current.cat) {
        const name = db.categoryById.get(cat.dataset.cat)?.name ?? "";
        run(() => api.move(current.id, cat.dataset.cat), `已移到「${name}」`);
      }
      return;
    }
    if (target.closest(".insp-menu form")) return; // 「让 AI 重新整理」照常提交表单，去整理预览页
    const act = target.closest("[data-act]")?.dataset.act;
    if (!act) {
      if (!target.closest(".insp-menu")) closeMenu();
      return;
    }
    const id = current.id;
    if (act === "collect") {
      const item = current;
      run(() => api.collect(id)).then(
        (data) => data && onCollected(item, data)
      );
    } else if (act === "retry") onRetry(current);
    else if (act === "continue") onContinue();
    else if (act === "close") onClose();
    else if (act === "prev") onStep(-1);
    else if (act === "next") onStep(1);
    else if (act === "cancel-edit") {
      editing = false;
      render({ keepScroll: true });
    } else if (act === "edit") {
      closeMenu();
      editing = true;
      render();
      content.querySelector("#edit-one")?.focus();
    } else if (act === "upload") {
      closeMenu();
      fileInput.click();
    } else if (act === "regenerate") {
      closeMenu();
      run(() => api.regenerateCover(id), "已经让 AI 去画了，好了会自动换上");
    } else if (act === "remove-upload") {
      closeMenu();
      run(() => api.removeUploadedCover(id), "换回默认封面了");
    } else if (act === "use-original") {
      closeMenu();
      run(() => api.useOriginalCover(id), "换回原来的封面了");
    } else if (act === "archive") {
      closeMenu();
      const item = current;
      run(() => api.archive(id)).then((data) => data && onArchived(item));
    } else if (act === "copy") {
      navigator.clipboard?.writeText(current.url).then(
        () => toast("已复制链接"),
        () => toast("复制没成功，请手动复制")
      );
    } else if (act === "more") {
      const button = foot.querySelector('[data-act="more"]');
      if (!menu.hidden) return closeMenu();
      paintMenu(current);
      menu.hidden = false;
      button.setAttribute("aria-expanded", "true");
      menu.querySelector(".menu-item")?.focus({ preventScroll: true });
      loadState(id);
    }
  });

  return {
    root,
    show(item, ctx) {
      window.clearTimeout(hideTimer);
      const same = current && current.id === item.id && !root.hidden;
      const wasHidden = root.hidden;
      if (!same) {
        closeMenu();
        editing = false;
        coverState = null;
        window.clearTimeout(pollTimer);
      }
      current = item;
      context = ctx;
      root.hidden = false;
      // 正在改简介和标签时，别处来的更新不重画，免得把打了一半的字冲掉
      if (!(same && editing)) render({ keepScroll: same });
      // 朋友的收藏没有「⋯」可改，不用问封面在不在画
      if (!same && !item.pending && !item.by) loadState(item.id);
      if (wasHidden) {
        // 先摆到场外，下一帧再滑进来
        root.classList.remove("is-open");
        void root.offsetWidth;
        root.classList.add("is-open");
      } else if (!same) {
        content.classList.remove("is-swap");
        void content.offsetWidth;
        content.classList.add("is-swap");
      }
    },
    hide() {
      if (root.hidden) return;
      closeMenu();
      editing = false;
      window.clearTimeout(pollTimer);
      root.classList.remove("is-open");
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        root.hidden = true;
        current = null;
      }, 300);
    },
    /** 点了抽屉外面：「⋯」菜单开着先收菜单；简介改了一半没保存，提醒一句，不关 */
    dismiss() {
      if (!menu.hidden) return closeMenu();
      const form = editing && content.querySelector("[data-edit-form]");
      if (form && isDirty(form, current))
        return toast("改的还没保存。先点「保存」，不要了就点「取消」");
      onClose();
    },
    current: () => current,
    isEditing: () => editing,
    isOpen: () => !root.hidden && root.classList.contains("is-open"),
  };
}
