// 设置页的入口：「一次一块」。上面一条小块（和首页的分类条同一个样子），一次只看一块；
// 改东西时宽屏从右边滑出一栏，窄屏从下面升起盖住整页。各块的内容在 sections/ 里一块一个文件。

import { state, store, dueItems, reload } from "./store.js";
import { createEditor } from "./editor.js";
import { mountTopbar, HOME } from "./topbar.js";
import { icon } from "./icons.js";
import { closeLayers, toast } from "./kit.js";
import { watchBrokenCovers } from "../home/cover.js";
import overview from "./sections/overview.js";
import categories from "./sections/categories.js";
import tags from "./sections/tags.js";
import reorganize, { reorganizeNews } from "./sections/reorganize.js";
import interfaces from "./sections/interfaces.js";
import sync from "./sections/sync.js";
import backup from "./sections/backup.js";
import archive from "./sections/archive.js";
import account from "./sections/account.js";

const sections = [
  overview,
  categories,
  tags,
  reorganize,
  interfaces,
  sync,
  backup,
  archive,
  account,
];
const byId = (id) => sections.find((section) => section.id === id);

const head = document.getElementById("head");
const nav = document.getElementById("nav");
const main = document.getElementById("main");
const editor = createEditor({ layout: "pages" });
const mounted = new Map();
let currentId = null;

const ctx = { state, layout: "pages", editor, sections, go };
mountTopbar({ go });

// ---------- 最上面那一行：和首页的输入框是同一行的位置。左边是「设置」，右边是等你定的事有几件 ----------
let lastDue = -1;
function paintHead() {
  const due = dueItems().length;
  if (due === lastDue) return;
  lastDue = due;
  head.innerHTML = `<div class="head-row">
  <a class="head-back" href="${HOME}" aria-label="回到星标墙" title="回到星标墙">${icon("arrowLeft")}</a>
  <h1 class="head-title">设置</h1>
  <div class="head-side">${
    due
      ? `<button class="head-due" type="button" data-go="overview" aria-label="${due} 件事等你定，去看看"><b>${due}</b><span>件事等你定</span></button>`
      : `<p class="head-due head-due--none">${icon("check")}<span>没有等你定的事</span></p>`
  }</div>
</div>`;
}
head.addEventListener("click", (event) => {
  const button = event.target.closest("[data-go]");
  if (button) go(button.dataset.go);
});

// ---------- 导航：一条小块（窄屏能横着滑） ----------
function buildNav() {
  nav.className = "nav nav--chips";
  nav.setAttribute("aria-label", "设置里的各个部分");
  nav.innerHTML = `<div class="cats"><button class="cats-more cats-more--left" type="button" tabindex="-1" aria-hidden="true">${icon("chevronLeft")}</button><div class="cats-scroll">${sections
    .map(
      (section) =>
        `<a class="cat" href="#/${section.id}" data-go="${section.id}">${icon(section.icon)}<span class="cat-label">${section.label}</span><span class="cat-n"></span><i class="flag-dot" hidden></i></a>`
    )
    .join(
      ""
    )}</div><button class="cats-more cats-more--right" type="button" tabindex="-1" aria-hidden="true">${icon("chevronRight")}</button></div>`;
  const strip = nav.querySelector(".cats");
  const scroller = nav.querySelector(".cats-scroll");
  const edges = () => {
    strip.classList.toggle("can-left", scroller.scrollLeft > 4);
    strip.classList.toggle(
      "can-right",
      scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 4
    );
  };
  scroller.addEventListener("scroll", edges, { passive: true });
  new ResizeObserver(edges).observe(scroller);
  nav.addEventListener("click", (event) => {
    const more = event.target.closest(".cats-more");
    if (more)
      return scroller.scrollBy({
        left:
          scroller.clientWidth *
          (more.classList.contains("cats-more--left") ? -0.6 : 0.6),
        behavior: "smooth",
      });
    const link = event.target.closest("[data-go]");
    if (!link) return;
    event.preventDefault();
    go(link.dataset.go);
  });
  // 贴到顶上以后垫一层半透明的纸，下面的内容滚过去时不糊在一起
  const sentinel = document.getElementById("nav-sentinel");
  new IntersectionObserver(([entry]) =>
    nav.classList.toggle(
      "is-stuck",
      !entry.isIntersecting && entry.boundingClientRect.top < 0
    )
  ).observe(sentinel);
}

function paintNav() {
  for (const link of nav.querySelectorAll("[data-go]")) {
    const section = byId(link.dataset.go);
    const count = section.count(state);
    const flag = section.flag(state);
    const on = section.id === currentId;
    const n = link.querySelector(".cat-n");
    if (n.textContent !== String(count ?? "")) n.textContent = count ?? "";
    link.querySelector(".flag-dot").hidden = !flag;
    link.classList.toggle("is-on", on);
    if (on) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
    link.title = flag ? `有 ${flag} 件事等你定` : "";
  }
}

function revealNav() {
  const link = nav.querySelector(".cat.is-on");
  const scroller = nav.querySelector(".cats-scroll");
  if (!link || scroller.scrollWidth <= scroller.clientWidth) return;
  const left = link.offsetLeft - scroller.offsetLeft;
  if (
    left < scroller.scrollLeft + 24 ||
    left + link.offsetWidth > scroller.scrollLeft + scroller.clientWidth - 24
  ) {
    scroller.scrollTo({
      left: Math.max(0, left - (scroller.clientWidth - link.offsetWidth) / 2),
      behavior: "smooth",
    });
  }
}

// ---------- 内容 ----------
function showPage(id) {
  const section = byId(id) ?? overview;
  if (currentId === section.id) return;
  closeLayers();
  editor.close({ focus: false });
  for (const instance of mounted.values()) instance?.destroy?.();
  mounted.clear();
  main.innerHTML = "";
  currentId = section.id;
  const wrap = document.createElement("section");
  wrap.className = `sec sec--${section.id}`;
  wrap.id = section.id;
  wrap.setAttribute("aria-labelledby", `h-${section.id}`);
  wrap.innerHTML = `<h2 class="sr-only" id="h-${section.id}">${section.label}</h2><div class="sec-body"></div>`;
  main.append(wrap);
  mounted.set(section.id, section.mount(wrap.querySelector(".sec-body"), ctx));
  paintNav();
  revealNav();
  // 已经往下滚过了，换一块时回到这一块的开头（小块那一条还贴在顶上）
  const top =
    document.getElementById("nav-sentinel").getBoundingClientRect().top +
    window.scrollY;
  if (window.scrollY > top) window.scrollTo(0, top);
}

function go(id) {
  const section = byId(id) ?? overview;
  showPage(section.id);
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}#/${section.id}`
  );
}

paintHead();
buildNav();
watchBrokenCovers();

const params = new URLSearchParams(window.location.search);
const fromOpen = { cat: "categories", tag: "tags", if: "interfaces" }[
  (params.get("open") ?? "").split(":")[0]
];
const fromHash = window.location.hash.replace(/^#\/?/, "");
showPage(byId(fromHash)?.id ?? fromOpen ?? "overview");
window.addEventListener("hashchange", () =>
  showPage(window.location.hash.replace(/^#\/?/, ""))
);

// ?open= 只管第一次打开；用过就从网址里拿掉，免得换一块再回来又弹开
if (params.has("open")) {
  window.setTimeout(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("open");
    window.history.replaceState(null, "", url);
  }, 200);
}

store.on((topics) => {
  paintHead();
  paintNav();
  for (const instance of mounted.values()) instance?.refresh?.(topics);
  watch();
});

// ---------- 后台在跑的事（带回星标、重新整理、测试生成封面、补算向量）：隔几秒问一次进度，跑完就不问了 ----------
let watching = 0;
function busy() {
  return (
    state.sync.busy ||
    state.reorganize.run?.busy ||
    state.interfaces.image.cover?.phase === "running" ||
    state.interfaces.vector.progress?.phase === "running"
  );
}
function watch() {
  if (watching || !busy()) return;
  watching = window.setTimeout(async () => {
    watching = 0;
    if (document.hidden) return watch();
    try {
      const wasSyncing = state.sync.task?.phase === "running";
      const reorganizing = state.reorganize.run;
      const computing = state.interfaces.vector.progress?.phase;
      await reload();
      store.emit("sync", "interfaces", "reorganize", "background");
      const news = reorganizeNews(reorganizing, state.reorganize.run);
      if (news) toast(news);
      const { progress } = state.interfaces.vector;
      if (computing === "running" && progress?.phase === "done")
        toast("向量补算完了，搜索时会在后面补上意思相近的。");
      if (wasSyncing && state.sync.task?.phase === "finished") {
        const { succeeded, failed } = state.sync.task.progress;
        toast(
          failed
            ? `带回完了：整理好 ${succeeded} 个，${failed} 个没整理成。`
            : `带回完了：${succeeded} 个都整理好了，已经在墙上。`
        );
      }
    } catch {
      watch();
    }
  }, 3000);
}
document.addEventListener(
  "visibilitychange",
  () => !document.hidden && watch()
);
watch();

document.body.classList.remove("is-booting");
