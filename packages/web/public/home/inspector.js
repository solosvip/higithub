// 预览栏：不离开墙，就地看清一个项目是不是要找的那个，然后一步去 GitHub。
// 宽屏时停在右边，墙让出位置；窄屏时从下面升起来盖住整页。
// 「⋯」菜单里是原来详情页的全部操作：改简介和标签、换封面、移分类、让 AI 重新整理、归档。

import { coverHtml } from "./cover.js";
import { highlight, escapeHtml } from "./search.js";
import { ago, dateLabel, previewTags, starsLabel } from "./data.js";
import { categoryIcon, icon } from "./icons.js";
import { api } from "./api.js";
import { toast } from "./toast.js";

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
  }
) {
  root.innerHTML = `<header class="insp-top"><div class="insp-nav"><button class="icon-btn" type="button" data-act="prev" aria-label="上一个">${icon("chevronLeft")}</button><button class="icon-btn" type="button" data-act="next" aria-label="下一个">${icon("chevronRight")}</button><span class="insp-pos"></span></div><button class="icon-btn" type="button" data-act="close" aria-label="收起预览">${icon("close")}</button></header><div class="insp-scroll" tabindex="-1"><div class="insp-content"></div></div><footer class="insp-foot"></footer><div class="insp-menu" hidden></div><input class="visually-hidden" type="file" accept="${escapeHtml(db.coverUpload.accept)}" tabindex="-1" aria-hidden="true" data-cover-file>`;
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

  const list = (items, pieces) =>
    `<ul class="insp-list">${items.map((text) => `<li>${highlight(text, pieces)}</li>`).join("")}</ul>`;

  function ownerLine(item) {
    const bits = [
      `<span class="insp-who">${item.face ? `<img src="${escapeHtml(item.face)}" alt="" width="18" height="18" loading="lazy">` : ""}${escapeHtml(item.owner)}</span>`,
      `<span class="insp-stars">${icon("starOutline")}${starsLabel(item.stars ?? 0)}</span>`,
      item.lang ? `<span>${escapeHtml(item.lang)}</span>` : "",
      item.license ? `<span>${escapeHtml(item.license)}</span>` : "",
    ].filter(Boolean);
    return `<p class="insp-owner">${bits.join("<i>·</i>")}</p>`;
  }

  function coverStatusHtml() {
    const task = coverState?.task;
    if (!task || current == null || coverState.id !== current.id) return "";
    if (task.status === "processing")
      return `<p class="insp-note" role="status"><i class="spinner" aria-hidden="true"></i>${task.regenerate ? "正在让 AI 画封面，好了会自动换上" : "正在找封面，好了会自动换上"}</p>`;
    if (task.status === "waiting")
      return `<p class="insp-note" role="status">封面在排队，轮到了会自动画好。</p>`;
    if (task.status === "failed")
      return `<p class="insp-note insp-note--error" role="status">封面没生成成功：${escapeHtml(task.errorMessage ?? "原因不明")}</p>`;
    return "";
  }

  function tagButtons(tags, pieces) {
    return tags
      .map(
        (tag) =>
          `<button class="tag" type="button" data-tag="${escapeHtml(tag)}">${highlight(tag, pieces)}</button>`
      )
      .join("");
  }

  function bodyHtml(item) {
    const pieces = context.hit?.pieces ?? null;
    const starred = `<time datetime="${escapeHtml(item.at)}">${dateLabel(item.date)}</time>${item.atKind === "star" ? " 点的星" : " 收进来"}<i>·</i>${ago(item.date, db.today)}`;
    const cat = item.category;
    const tags = previewTags(item);
    const snippet = context.hit?.snippet;
    const matched = snippet
      ? `<p class="insp-hit"><b>对上了${snippet.label ? `「${escapeHtml(snippet.label)}」` : ""}</b>${highlight(snippet.text, pieces)}</p>`
      : "";
    const sections = [
      item.sum
        ? `<section><h3>是什么</h3><p>${highlight(item.sum, pieces)}</p></section>`
        : "",
      item.caps?.length
        ? `<section><h3>能做什么</h3>${list(item.caps, pieces)}</section>`
        : "",
      item.scenes?.length
        ? `<section><h3>什么时候用得上</h3>${list(item.scenes, pieces)}</section>`
        : "",
      // 「怎么用上」「别人会怎么叫它」整理升级之后才有，没有数据时不显示
      item.usage
        ? `<section><h3>怎么用上</h3><p>${highlight(item.usage, pieces)}</p></section>`
        : "",
      item.aliases?.length
        ? `<section><h3>别人会怎么叫它</h3><p>${highlight(item.aliases.join("、"), pieces)}</p></section>`
        : "",
      // 用途和技术标签放进同一组，靠同一个间距换行（分两组时两排之间会贴在一起）
      tags.length
        ? `<section><h3>标签<small>点一个，找同样标签的</small></h3><div class="insp-tags">${tagButtons(tags, pieces)}</div></section>`
        : "",
      `<section><h3>GitHub 上的原话</h3><p class="insp-desc">${highlight(item.desc || "没有写简介", pieces)}</p><dl class="insp-facts">${item.pushed ? `<div><dt>最近更新</dt><dd>${dateLabel(new Date(item.pushed))}</dd></div>` : ""}${item.archivedOnGitHub ? "<div><dt>状态</dt><dd>作者已在 GitHub 上归档</dd></div>" : ""}${item.source === "manual" ? "<div><dt>来源</dt><dd>贴链接收藏</dd></div>" : ""}</dl></section>`,
      context.related?.length
        ? `<section><h3>和它相近的</h3><div class="insp-related">${context.related
            .map(
              ({ item: other, why }) =>
                `<button class="rel" type="button" data-pick="${other.id}"><span class="rel-cover">${coverHtml(other)}</span><span class="rel-text"><b>${escapeHtml(other.name)}</b><span>${escapeHtml(other.one ?? "")}</span><small>${escapeHtml(why)}</small></span></button>`
            )
            .join("")}</div></section>`
        : "",
    ];
    return `<p class="insp-meta"><span class="tile-cat tone-${escapeHtml(cat?.color ?? "gray")}"><i class="dot"></i>${escapeHtml(db.categoryPath(cat))}</span><i>·</i>${starred}</p><h2 class="insp-name">${highlight(item.name, pieces)}</h2>${ownerLine(item)}<p class="insp-one">${highlight(item.one ?? "", pieces)}</p>${coverStatusHtml()}${matched}${sections.join("")}`;
  }

  // 改简介和标签：就在预览栏里改，保存后墙和搜索马上用新的
  function tagEditor(kind, label, tags, limit) {
    const fromTable = kind === "utags";
    const hint = fromTable
      ? "从标签表里挑，最多 4 个；表里没有的会收进表"
      : `最多 4 个，每个不超过 ${limit} 个字`;
    const placeholder = fromTable
      ? "从标签表里挑一个，回车确定"
      : "加一个标签，回车确定";
    return `<fieldset class="edit-tags" data-kind="${kind}"><legend>${label}<small>${hint}</small></legend><div class="edit-chips">${tags
      .map(
        (tag) =>
          `<span class="edit-chip"><span>${escapeHtml(tag)}</span><button type="button" data-remove-tag aria-label="去掉「${escapeHtml(tag)}」">${icon("close")}</button></span>`
      )
      .join(
        ""
      )}</div><div class="edit-add"><input type="text" maxlength="${limit}" list="${kind}-suggestions" placeholder="${placeholder}" aria-label="加一个${label}"><button class="btn" type="button" data-add-tag>加上</button></div><datalist id="${kind}-suggestions">${db.tagSuggestions[
      kind
    ]
      .map((tag) => `<option value="${escapeHtml(tag)}"></option>`)
      .join(
        ""
      )}</datalist><p class="edit-error" data-tag-error role="alert" hidden></p></fieldset>`;
  }

  function editHtml(item) {
    return `<form class="insp-edit" data-edit-form><h2 class="insp-edit-title">改简介和标签</h2><label class="edit-label" for="edit-one">一句话简介</label><input class="edit-input" id="edit-one" name="one" type="text" required maxlength="${Math.max(db.limits.oneLine, (item.one ?? "").length)}" value="${escapeHtml(item.one ?? "")}">${tagEditor("utags", "用途标签", item.utags ?? [], db.limits.usageTag)}${tagEditor("ttags", "技术标签", item.ttags ?? [], db.limits.techTag)}<p class="edit-error" data-save-error role="alert" hidden></p><div class="edit-actions"><button class="btn btn--primary" type="submit">保存</button><button class="btn btn--ghost" type="button" data-act="cancel-edit">取消</button></div></form>`;
  }

  function footHtml(item) {
    const github = `<a class="btn btn--primary btn--lg insp-go" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${icon("github")}<span>打开 GitHub</span><kbd>⌘↵</kbd></a>`;
    const copy = `<button class="btn btn--lg btn--icon" type="button" data-act="copy" aria-label="复制链接" title="复制链接">${icon("link")}</button>`;
    // 还没入库的没有简介、封面、分类可改
    if (item.pending) return `${github}${copy}`;
    return `${github}${copy}<button class="btn btn--lg btn--icon" type="button" data-act="more" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false" title="改简介、换封面、移分类、归档">${icon("more")}</button>`;
  }

  function menuHtml(item) {
    const sources = coverState?.id === item.id ? coverState.sources : null;
    const task = coverState?.id === item.id ? coverState.task : null;
    const pending = task?.status === "processing" || task?.status === "waiting";
    const uploaded = sources?.[0] === "upload";
    const coverItems = [];
    coverItems.push(
      `<button class="menu-item" type="button" role="menuitem" data-act="upload">${icon("image")}<span>上传封面</span></button>`
    );
    if (sources == null) {
      coverItems.push(`<p class="menu-note">正在看封面的情况…</p>`);
    } else {
      if (uploaded)
        coverItems.push(
          `<button class="menu-item" type="button" role="menuitem" data-act="remove-upload">${icon("restore")}<span>恢复默认封面</span></button>`
        );
      if (!uploaded && !pending) {
        coverItems.push(
          coverState.canGenerate
            ? `<button class="menu-item" type="button" role="menuitem" data-act="regenerate">${icon("sync")}<span>重新生成封面</span><small>调用生图接口 1 次</small></button>`
            : `<a class="menu-item" role="menuitem" href="/settings/data#cover-generation">${icon("sync")}<span>重新生成封面要先填好生图接口</span></a>`
        );
      }
      if (sources[0] === "ai" && sources.length > 1)
        coverItems.push(
          `<button class="menu-item" type="button" role="menuitem" data-act="use-original">${icon("restore")}<span>换回原来的封面</span></button>`
        );
    }
    const categories = db.menuCategories
      .map(
        (cat) =>
          `<button class="menu-item tone-${escapeHtml(cat.color)}${cat.id === item.cat ? " is-on" : ""}${cat.parent ? " menu-item--child" : ""}" type="button" role="menuitemradio" aria-checked="${cat.id === item.cat}" data-cat="${escapeHtml(cat.id)}">${categoryIcon(cat)}<span>${escapeHtml(cat.name)}</span>${cat.id === item.cat ? icon("check") : ""}</button>`
      )
      .join("");
    return `<div role="menu" aria-label="更多操作"><button class="menu-item" type="button" role="menuitem" data-act="edit">${icon("edit")}<span>改简介和标签</span></button><div class="menu-sep"></div>${coverItems.join("")}<div class="menu-sep"></div><p class="menu-title">移到别的分类</p>${categories}<div class="menu-sep"></div><form action="/collections/${item.id}/reorganize" method="post"><button class="menu-item" type="submit" role="menuitem">${icon("sync")}<span>让 AI 重新整理</span><small>先出预览，确认了才替换</small></button></form><button class="menu-item" type="button" role="menuitem" data-act="archive">${icon("archive")}<span>归档：不再出现在墙上</span></button></div>`;
  }

  function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    foot
      .querySelector('[data-act="more"]')
      ?.setAttribute("aria-expanded", "false");
  }

  // 还没整理好（或没整理成）的：只有 GitHub 上的原话，说清到哪了、能做什么
  function pendingHtml(item) {
    const starred = `<time datetime="${escapeHtml(item.at)}">${dateLabel(item.date)}</time> 点的星<i>·</i>${ago(item.date, db.today)}`;
    const retry = item.retriesLeft
      ? `<button class="btn" type="button" data-act="retry">${icon("sync")}<span>再试一次</span><small>调用 AI 接口 1 次</small></button>`
      : `<p>已经试过 3 次，先放着。收进墙里以后，下次打开首页它还会算作新星标。</p>`;
    const box = {
      waiting: `<p>排着队，轮到它就开始整理。</p>`,
      processing: `<p class="insp-wait"><i class="spinner" aria-hidden="true"></i>正在让 AI 整理，好了会自动换上。</p>`,
      paused: `<p>整理停下了，还没轮到它。</p><button class="btn" type="button" data-act="continue">${icon("sync")}<span>接着整理</span></button>`,
      failed: `<p class="insp-state-head">${icon("warning")}没整理成</p><p>${escapeHtml(item.error ?? "原因不明")}</p><p class="insp-state-aside">项目已经带回来了，只是还没有中文简介和分类，现在只能按名字和 GitHub 上的原简介搜到它。</p>${retry}`,
    }[item.pending];
    return `<p class="insp-meta"><span>还没整理</span><i>·</i>${starred}</p><h2 class="insp-name">${escapeHtml(item.name)}</h2>${ownerLine(item)}<p class="insp-one insp-one--original">${escapeHtml(item.one)}</p><div class="insp-state" role="status">${box}</div>`;
  }

  function render({ keepScroll = false } = {}) {
    const item = current;
    const top = scroll.scrollTop;
    if (item.pending) editing = false;
    content.innerHTML = `<div class="insp-hero tone-${escapeHtml(item.category?.color ?? "gray")}"><div class="insp-glow" aria-hidden="true"></div><div class="insp-cover">${coverHtml(item, { lazy: false })}</div></div><div class="insp-body">${item.pending ? pendingHtml(item) : editing ? editHtml(item) : bodyHtml(item)}</div>`;
    foot.innerHTML = footHtml(item);
    const { index, total } = context;
    pos.textContent =
      index >= 0 ? `${index + 1} / ${total}` : "不在这次的结果里";
    prev.disabled = index <= 0;
    next.disabled = index < 0 ? total === 0 : index >= total - 1;
    scroll.scrollTop = keepScroll ? top : 0;
    // 菜单开着时（比如刚拿到封面的最新情况）重画菜单，别把它关掉
    if (!menu.hidden) {
      menu.innerHTML = menuHtml(item);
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
      if (!menu.hidden) menu.innerHTML = menuHtml(current);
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
  // 同一个标签：不分大小写、全半角，不管空格
  const tagKey = (tag) =>
    tag.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");

  function addTag(fieldset) {
    const input = fieldset.querySelector("input");
    let value = input.value.trim();
    if (!value) return;
    const chips = fieldset.querySelector(".edit-chips");
    const existing = [...chips.querySelectorAll(".edit-chip > span")].map(
      (node) => node.textContent
    );
    // 提示写在这一组标签自己下面
    const error = fieldset.querySelector("[data-tag-error]");
    error.hidden = true;
    if (fieldset.dataset.kind === "utags") {
      // 表里有同一个就用表里的写法
      value =
        db.usageTags.find((tag) => tagKey(tag) === tagKey(value)) ?? value;
    }
    const already = existing.some((tag) => tagKey(tag) === tagKey(value));
    if (!already && existing.length >= 4) {
      error.textContent = "最多 4 个，先去掉一个再加";
      error.hidden = false;
      return;
    }
    if (!already) {
      const chip = document.createElement("span");
      chip.className = "edit-chip";
      chip.innerHTML = `<span>${escapeHtml(value)}</span><button type="button" data-remove-tag aria-label="去掉「${escapeHtml(value)}」">${icon("close")}</button>`;
      chips.append(chip);
    }
    input.value = "";
    input.focus();
  }

  async function saveEdit(form) {
    const tagsOf = (kind) =>
      [...form.querySelectorAll(`[data-kind="${kind}"] .edit-chip > span`)].map(
        (node) => node.textContent
      );
    const error = form.querySelector("[data-save-error]");
    error.hidden = true;
    const data = await run(() =>
      api
        .edit(current.id, {
          one: form.elements.one.value,
          utags: tagsOf("utags"),
          ttags: tagsOf("ttags"),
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
    if (
      event.key === "Enter" &&
      event.target.matches(".edit-add input") &&
      !event.isComposing
    ) {
      event.preventDefault();
      addTag(event.target.closest("fieldset"));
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
      return addTag(target.closest("fieldset"));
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
    if (act === "retry") onRetry(current);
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
      menu.innerHTML = menuHtml(current);
      menu.hidden = false;
      button.setAttribute("aria-expanded", "true");
      menu.querySelector(".menu-item")?.focus({ preventScroll: true });
      loadState(id);
    }
  });

  return {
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
      if (!same && !item.pending) loadState(item.id);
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
    current: () => current,
    isEditing: () => editing,
    isOpen: () => !root.hidden && root.classList.contains("is-open"),
  };
}
