// 已归档：归档的项目不出现在墙上、也搜不到，内容都留着；在这里看、在这里恢复，不要了在这里删。
// 和首页的墙是同一种摆法（封面 2:1、名字、一句话），只是每一块下面多「恢复」和一个删除的小按钮。
// 删除：点垃圾桶，旁边浮出一个小确认框（手机上从底部升起），再点「删除」才删，删了找不回来。
// 确认框浮在上面，不挤动页面里的任何东西。
// 还在 GitHub 星标里的（自己手动归档的）这里不能删：删了下次同步又会被当成新星标带回来，
// 所以确认框里换成一句说明和「去 GitHub 取消星标」，取消后同步一次，它就变成「已取消星标」，可以删了。
// 哪些还是星标，打开这一块时去 GitHub 问一次；问不到时照常显示，删的时候服务器会再核对。

import { icon } from "../icons.js";
import { escapeHtml, toast, dayLabel, openPopover, phone } from "../kit.js";
import { constellation } from "../constellation.js";
import { state, store, send } from "../store.js";

// 问过一次就记着，这一页里换块再回来不再问
let starred = null;

export default {
  id: "archive",
  label: "已归档",
  icon: "archive",
  lead: "归档的项目不出现在墙上，也搜不到，内容都留着，随时能恢复；不要了也能在这里删掉。在 GitHub 取消了星标的，同步时会自动归档到这里。",
  count: (data) => data.archived.length,
  flag: () => 0,
  status: (data) =>
    data.archived.length ? `${data.archived.length} 个` : "没有",

  mount(host) {
    const lead = this.lead;
    const catOf = (id) =>
      state.categories.find((cat) => cat.id === id) ??
      state.categories.find((cat) => cat.id === "other") ?? {
        color: "gray",
        icon: "folder",
        name: "其他",
      };
    const byId = (li) =>
      state.archived.find((project) => String(project.id) === li.dataset.id);
    const isStarred = (project) =>
      starred?.has(project.id) ?? project.atKind === "star";

    function when(project) {
      if (starred && !starred.has(project.id)) return "已取消星标";
      return `${dayLabel(project.at)} ${project.atKind === "star" ? "点的星" : "收的"}`;
    }

    function tile(project) {
      const cat = catOf(project.cat);
      const cover = project.cover
        ? `<img src="${escapeHtml(project.cover)}" alt="" loading="lazy" decoding="async">`
        : constellation(project, {
            tone: `var(--colors-category-${cat.color})`,
            icon: cat.icon,
          });
      return `<li class="arc" data-id="${project.id}">
  <span class="arc-cover">${cover}</span>
  <p class="arc-name">${escapeHtml(project.name)}</p>
  <p class="arc-one">${escapeHtml(project.one)}</p>
  <div class="arc-foot"><p class="arc-meta"><span class="arc-dot tone-${cat.color}"></span><span class="arc-cat">${escapeHtml(cat.name)}</span><i>·</i><span class="arc-when">${when(project)}</span></p><div class="arc-acts"><button class="btn btn--sm" type="button" data-act="restore">${icon("restore")}恢复</button><button class="btn btn--sm btn--icon arc-del" type="button" data-act="ask" aria-haspopup="dialog" aria-expanded="false" aria-label="删除 ${escapeHtml(project.name)}" title="删除">${icon("trash")}</button></div></div>
</li>`;
    }

    // 确认框里的字：不在星标里的是「删掉它？」，还在星标里的是「先去 GitHub 取消星标」
    function confirmHtml(project, message = "") {
      const name = `<b class="cf-name">${escapeHtml(project.name)}</b>`;
      if (message || isStarred(project)) {
        return `<p class="cf-title">${name} 在 GitHub 上还是星标</p><p class="cf-body">这里删了，下次同步又会被当成新星标带回来。先去 GitHub 取消星标，同步之后就能在这里删。</p><div class="cf-acts"><button class="btn" type="button" data-act="no" data-autofocus>知道了</button><a class="btn" href="https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.name)}" target="_blank" rel="noopener noreferrer" data-act="github">去 GitHub 取消星标${icon("arrowOut")}</a></div>`;
      }
      return `<p class="cf-title">删掉 ${name}？</p><p class="cf-body">它的一句话、分类、标签和封面一起删，找不回来。以后在 GitHub 上重新点星，会当成新收藏重新整理。</p><div class="cf-acts"><button class="btn" type="button" data-act="no" data-autofocus>不删了</button><button class="btn btn--danger-solid" type="button" data-act="yes">删除</button></div>`;
    }

    function render() {
      const list = state.archived;
      host.innerHTML = `<div class="sec-head"><p class="lead">${escapeHtml(lead)}</p></div>${
        list.length
          ? `<ul class="arc-grid">${list.map(tile).join("")}</ul><p class="note">想归档一个项目：在首页点开它，右下角「⋯」里有「归档」。删除只在这里：先归档，再删。</p>`
          : `<div class="quiet"><span class="quiet-ic">${icon("archive")}</span><p><b>归档列表是空的。</b>想让一个项目不再出现在墙上，在首页点开它，右下角「⋯」里有「归档」。归档的会出现在这里，随时能恢复，不要了也在这里删。</p></div>`
      }`;
    }

    function leave(li, then) {
      li.classList.add("is-leaving");
      window.setTimeout(then, 200);
    }

    async function remove(project, li, button) {
      try {
        await send(`/collections/${project.id}/delete`);
      } catch (error) {
        // 服务器核对时发现它还是星标：换成「先去 GitHub 取消星标」的说明
        if (/还是星标/u.test(error.message)) {
          starred?.add(project.id);
          return ask(button, li, error.message);
        }
        return toast(error.message);
      }
      leave(li, () => {
        store.emit("archive", "categories-external");
        render();
        toast(`删掉了 ${project.name}。`);
      });
    }

    function ask(button, li, message = "") {
      const project = byId(li);
      if (!project) return;
      let unscroll = null;
      openPopover({
        anchor: button,
        html: confirmHtml(project, message),
        className: "pop pop--confirm",
        label: `删除 ${project.name}`,
        align: "right",
        onOpen(el, close) {
          // 电脑上确认框贴着垃圾桶；页面真滚动了（超过半行）就收起，免得它和垃圾桶分家
          if (phone()) return;
          const start = window.scrollY;
          const onScroll = () =>
            Math.abs(window.scrollY - start) > 12 && close();
          window.addEventListener("scroll", onScroll, { passive: true });
          unscroll = () => window.removeEventListener("scroll", onScroll);
        },
        onClose() {
          unscroll?.();
        },
        onClick(event, close) {
          const act = event.target.closest("[data-act]")?.dataset.act;
          if (act === "no" || act === "github") return close();
          if (act !== "yes") return;
          close();
          remove(project, li, button);
        },
      });
    }

    async function restore(li) {
      const project = byId(li);
      if (!project) return;
      li.querySelector('[data-act="restore"]').disabled = true;
      try {
        await send(`/collections/${project.id}/restore`);
        await send("/settings", { method: "GET" });
      } catch (error) {
        li.querySelector('[data-act="restore"]').disabled = false;
        return toast(error.message);
      }
      leave(li, () => {
        store.emit("archive", "categories-external");
        render();
        toast(`${project.name} 回到墙上了。`, {
          action: "撤销",
          async onAction() {
            try {
              await send(`/collections/${project.id}/archive`);
              await send("/settings", { method: "GET" });
              store.emit("archive", "categories-external");
              render();
            } catch (error) {
              toast(error.message);
            }
          },
        });
      });
    }

    host.addEventListener("click", (event) => {
      const button = event.target.closest("[data-act]");
      if (!button) return;
      const li = button.closest(".arc");
      if (button.dataset.act === "ask") return ask(button, li);
      if (button.dataset.act === "restore") return restore(li);
    });

    render();
    if (!starred && state.archived.length) {
      send("/settings/archive/starred", { method: "GET" })
        .then((data) => {
          starred = new Set(data.starred);
          if (host.isConnected) render();
        })
        .catch(() => {});
    }
    return {
      refresh(topics) {
        if (topics.has("background")) return;
        render();
      },
    };
  },
};
