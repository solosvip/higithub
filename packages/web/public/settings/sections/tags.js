// 标签：待收的标签（AI 提的，等你定）+ 标签表（每人一份，整理时 AI 只能从里面挑）。
// 表里能做：加、改名、几个并成一个、并入另一个、删除，看每个标签用在几个项目上。
// 待收的能做：收进表、并入已有的、丢掉。每一样都发给服务器，办完回新的设置数据，这里照着重画。

import { icon } from "../icons.js";
import { escapeHtml, sameKey, toast, openMenu } from "../kit.js";
import { state, store } from "../store.js";
import { change, findTag, openMerge, wireSingle } from "../tag-edit.js";
import { singleHtml } from "../tag-forms.js";
import { homeSearch } from "../topbar.js";
import { isEnter } from "../../home/keys.js";

const MAX_NAME = state.limits.tagName;
const MAX_PER_PROJECT = state.limits.tagsPerProject;

/** 收进表、并入以后：几个项目贴上了，几个已经贴满 4 个没贴上 */
const taggedText = (result) =>
  `${result.tagged ? `${result.tagged} 个项目贴上了「${result.tag}」` : "没有项目新贴上"}${result.full ? `，${result.full} 个已经贴满 ${MAX_PER_PROJECT} 个没贴上` : ""}`;

export default {
  id: "tags",
  label: "标签",
  icon: "tag",
  lead: "用途标签只从这张表里挑，每个项目最多 4 个。表是你自己的：随时能加、改名、合并、删除。",
  count: (state) => state.tags.length,
  flag: (state) => state.pending.length,
  status: (state) =>
    `表里 ${state.tags.length} 个${state.pending.length ? `，${state.pending.length} 个待收` : ""}`,

  mount(host, ctx) {
    const { editor } = ctx;
    let picked = [];
    let query = "";
    let fresh = "";

    const flash = (name) => {
      fresh = name;
      window.setTimeout(() => (fresh = ""), 1600);
    };

    /** 打的字对上了名字里的哪一段，就把那一段用荧光笔划出来 */
    function marked(name) {
      const text = query.trim();
      if (!text) return escapeHtml(name);
      const at = name.toLowerCase().indexOf(text.toLowerCase());
      if (at < 0)
        return sameKey(name).includes(sameKey(text))
          ? `<mark>${escapeHtml(name)}</mark>`
          : escapeHtml(name);
      return `${escapeHtml(name.slice(0, at))}<mark>${escapeHtml(name.slice(at, at + text.length))}</mark>${escapeHtml(name.slice(at + text.length))}`;
    }

    const chipHtml = (tag) => {
      const hit = !query.trim() || sameKey(tag.name).includes(sameKey(query));
      const on = picked.includes(tag.name);
      return `<button class="tagchip${on ? " is-on" : ""}${tag.count ? "" : " is-zero"}${hit ? "" : " is-dim"}${fresh === tag.name ? " is-new" : ""}" \
type="button" aria-pressed="${on}" data-name="${escapeHtml(tag.name)}"><span>${marked(tag.name)}</span><i>${tag.count}</i></button>`;
    };

    function findMessage() {
      const text = query.trim();
      if (!text) return "";
      const same = state.tags.find(
        (tag) => sameKey(tag.name) === sameKey(text)
      );
      if (same)
        return `<span class="tagfind-msg">表里已经有「${escapeHtml(same.name)}」了</span>`;
      if (text.length > MAX_NAME)
        return `<span class="tagfind-msg is-bad">标签最多 ${MAX_NAME} 个字，现在 ${text.length} 个</span>`;
      return `<button class="btn btn--primary" type="button" data-act="add">${icon("plus")}把「${escapeHtml(text)}」加进表<kbd>↵</kbd></button>`;
    }

    function pendingHtml() {
      if (!state.pending.length) {
        return `<div class="quiet"><span class="quiet-ic">${icon("check")}</span><p><b>现在没有待收的标签。</b>整理时 AI 觉得表里没有合适的，会把想贴的标签放在这里，写明是哪几个项目提的，等你点头。</p></div>`;
      }
      return `<div class="sheet pend"><h3 class="group-title">待收的标签<small>AI 整理时想贴、表里又没有的。它们还没贴到项目上</small></h3><ul class="pend-list">${state.pending
        .map(
          (item, index) =>
            `<li class="pend-row"><div class="pend-main"><b class="pend-name">${escapeHtml(item.name)}</b><p class="pend-by">\
${item.projects.length} 个项目提的：${item.projects
              .slice(0, 3)
              .map(
                (project) =>
                  `<a class="repo" href="${homeSearch(project.name)}" title="${escapeHtml(`${project.owner}/${project.name}`)}">${escapeHtml(project.name)}</a>`
              )
              .join(
                "、"
              )}${item.projects.length > 3 ? ` 等 ${item.projects.length} 个` : ""}</p></div><div class="pend-acts">\
<button class="btn btn--primary" type="button" data-act="take" data-index="${index}">收进表</button>\
<button class="btn" type="button" data-act="fold" data-index="${index}">并入已有的${icon("chevronDown")}</button>\
<button class="btn btn--ghost" type="button" data-act="drop" data-index="${index}">丢掉</button></div></li>`
        )
        .join(
          ""
        )}</ul><p class="note">收进表以后，提过它的项目自动贴上（每个项目仍然最多 ${MAX_PER_PROJECT} 个）。想让别的老项目也补上，去\
<button class="textlink" type="button" data-go="reorganize">重新整理</button>里跑一次「只重挑标签」。</p></div>`;
    }

    function render() {
      host.innerHTML = `<div class="sec-head"><p class="lead">${escapeHtml(this_lead)}</p></div>
${pendingHtml()}
<div class="tagbar"><h3 class="group-title">标签表<small>${state.tags.length} 个，按用得多少排</small></h3><div class="tagfind-wrap">\
<label class="tagfind">${icon("search")}<input type="text" value="${escapeHtml(query)}" placeholder="找一个标签，或者打一个新的加进表" \
aria-label="找一个标签，或者打一个新的加进表" autocomplete="off" spellcheck="false" data-find></label><span data-find-msg>${findMessage()}</span></div></div>
<div class="tagcloud" data-cloud>${state.tags.map(chipHtml).join("")}</div>
<p class="note">点一个改它<span class="wide-only">；接着再点别的，可以把几个并成一个</span>。数字是它现在贴在几个项目上。技术标签（Python、React 这类）不归这张表管，照旧由 AI 写。</p>`;
      if (
        picked.length &&
        editor.isOpen() &&
        String(editor.key()).startsWith("tag:")
      )
        openEditor({ keep: true });
    }
    const this_lead = this.lead;

    function paintCloud() {
      const cloud = host.querySelector("[data-cloud]");
      // 展开在清单下面的那一块（一页到底的摆法）不能被冲掉，所以只换小块
      cloud.innerHTML = state.tags.map(chipHtml).join("");
      host.querySelector("[data-find-msg]").innerHTML = findMessage();
    }

    function openEditor({ keep = false } = {}) {
      picked = picked.filter((name) => findTag(name));
      host.querySelectorAll(".tagchip[data-name]").forEach((chip) => {
        const on = picked.includes(chip.dataset.name);
        chip.classList.toggle("is-on", on);
        chip.setAttribute("aria-pressed", String(on));
      });
      if (!picked.length) return editor.close({ focus: false });
      const cloud = host.querySelector("[data-cloud]");
      const onClose = (info) => {
        if (info?.silent) return;
        picked = [];
        host.querySelectorAll(".tagchip.is-on").forEach((chip) => {
          chip.classList.remove("is-on");
          chip.setAttribute("aria-pressed", "false");
        });
      };

      if (picked.length === 1) {
        const tag = findTag(picked[0]);
        const at = state.tags.indexOf(tag);
        // 按点的那一刻在表里的位置找邻居：开着的时候表可能被后台进度刷新过
        const step = (delta) => () => {
          const next = state.tags[state.tags.indexOf(tag) + delta];
          if (!next) return;
          picked = [next.name];
          openEditor();
        };
        return editor.open({
          key: `tag:${tag.name}`,
          anchor: cloud,
          returnTo: host.querySelector(
            `.tagchip[data-name="${CSS.escape(tag.name)}"]`
          ),
          label: `改标签「${tag.name}」`,
          pos: `${at + 1} / ${state.tags.length}`,
          onPrev: at > 0 ? step(-1) : "off",
          onNext: at < state.tags.length - 1 ? step(1) : "off",
          onClose,
          render(content, foot) {
            content.innerHTML = singleHtml(tag);
            foot.innerHTML = `<a class="btn dock-go" href="${homeSearch(tag.name)}"${tag.count ? "" : ' aria-disabled="true" tabindex="-1"'}>\
${tag.count ? `去首页看全部 ${tag.count} 个` : "还没有项目贴它"}${tag.count ? icon("arrowOut") : ""}</a>`;
            wireSingle(content, tag, editor, page);
            if (!keep && editor.mode() !== "inline")
              content.closest(".dock-scroll")?.scrollTo(0, 0);
          },
        });
      }

      openMerge(picked, editor, { anchor: cloud, onClose, page });
    }

    const page = {
      render,
      pick: (names) => (picked = names),
      reopen: () => openEditor({ keep: true }),
      flash,
    };

    async function addTag() {
      const name = query.trim();
      if (
        !name ||
        name.length > MAX_NAME ||
        state.tags.some((tag) => sameKey(tag.name) === sameKey(name))
      )
        return;
      if (!(await change("add", [["name", name]]))) return;
      query = "";
      flash(name);
      picked = [];
      editor.close({ focus: false });
      store.emit("tags");
      render();
      toast(`「${name}」加进表了。以后整理时 AI 可以挑它。`);
    }
    host.addEventListener("input", (event) => {
      if (!event.target.matches("[data-find]")) return;
      query = event.target.value;
      paintCloud();
    });
    host.addEventListener("keydown", (event) => {
      if (!event.target.matches("[data-find]")) return;
      if (isEnter(event)) addTag();
      if (event.key === "Escape" && query) {
        event.stopPropagation();
        query = "";
        event.target.value = "";
        paintCloud();
      }
    });

    host.addEventListener("click", async (event) => {
      if (event.target.closest(".dock-content, .inline-foot, .inline-top"))
        return;
      const chip = event.target.closest(".tagchip[data-name]");
      if (chip) {
        const name = chip.dataset.name;
        picked = picked.includes(name)
          ? picked.filter((item) => item !== name)
          : [...picked, name];
        return openEditor();
      }
      const go = event.target.closest("[data-go]");
      if (go) return ctx.go(go.dataset.go);
      const act = event.target.closest("[data-act]");
      if (!act) return;
      if (act.dataset.act === "add") return addTag();
      const item = state.pending[Number(act.dataset.index)];
      if (!item) return;
      if (act.dataset.act === "take") {
        const clash = state.tags.find(
          (tag) => sameKey(tag.name) === sameKey(item.name)
        );
        if (clash)
          return toast(`表里已经有「${clash.name}」了，用「并入已有的」。`);
        act.disabled = true;
        const done = await change("pending/adopt", [["id", item.id]]);
        act.disabled = false;
        if (!done) return;
        flash(done.result.tag);
        store.emit("tags");
        render();
        return toast(`「${item.name}」收进表了，${taggedText(done.result)}。`);
      }
      if (act.dataset.act === "fold") {
        return openMenu({
          anchor: act,
          label: "并入哪个标签",
          filter: true,
          filterHint: "找一个标签",
          items: [
            {
              title: `提过「${item.name}」的 ${item.projects.length} 个项目改贴`,
            },
            ...state.tags.map((tag) => ({
              label: tag.name,
              note: String(tag.count),
              value: tag.name,
            })),
          ],
          async onPick(choice) {
            const done = await change("pending/merge", [
              ["id", item.id],
              ["into", choice.value],
            ]);
            if (!done) return;
            flash(done.result.tag);
            store.emit("tags");
            render();
            toast(
              `「${item.name}」并进了「${done.result.tag}」，${taggedText(done.result)}。`
            );
          },
        });
      }
      if (act.dataset.act === "drop") {
        if (!(await change("pending/discard", [["id", item.id]]))) return;
        store.emit("tags");
        render();
        return toast(`丢掉了「${item.name}」这条建议。`);
      }
    });

    render();
    const open = new URLSearchParams(window.location.search).get("open");
    if (open?.startsWith("tag:")) {
      window.setTimeout(() => {
        picked = open
          .slice(4)
          .split("+")
          .filter((name) => findTag(name));
        openEditor();
      }, 60);
    }
    return {
      refresh(topics) {
        if (topics.has("categories-external")) render();
      },
    };
  },
};
