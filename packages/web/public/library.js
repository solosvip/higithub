// 收藏库首页的即时筛选：改条件时不刷新页面，向服务器要筛好的结果区换上；滚到底自动加载下一批。
// 结果区和卡片都是服务器画的，这里只负责「什么时候去要、要来放哪」。
// 任何一步出错就退回整页跳转；没有脚本时，同样的表单和链接照常整页工作。
(() => {
  const form = document.querySelector('form.search-form[action="/"]');
  if (!form || !document.getElementById("library-results")) return;

  // 打字停下来多久再去取结果（毫秒）
  const typingPause = 250;
  const status = document.querySelector("[data-results-status]");
  let pending = null;
  let typingTimer = 0;
  // 一次连续打字只记一条历史：第一下新开一条，后面都改这一条
  let typingPushed = false;
  let loadingMore = false;
  let observer = null;
  form.classList.add("is-instant");

  const fetchPart = async (url, part, signal) => {
    const response = await fetch(url, {
      headers: { "x-hotgithub-partial": part },
      signal,
    });
    if (!response.ok) throw new Error(`结果区加载失败：${response.status}`);
    const template = document.createElement("template");
    template.innerHTML = (await response.text()).trim();
    return template.content.firstElementChild;
  };

  // 跟没有脚本时提交表单得到的网址一样，只是去掉空值和默认排序
  const urlFromForm = () => {
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      const text = String(value).trim();
      if (!text || (key === "sort" && text === "recent")) continue;
      params.append(key, text);
    }
    const query = params.toString();
    return query ? `/?${query}` : "/";
  };

  const currentUrl = () => window.location.pathname + window.location.search;

  // fromTyping：这次是打字触发的，搜索框里正在打的字不要去动它
  async function show(
    url,
    { push = true, scrollToResults = false, fromTyping = false } = {}
  ) {
    if (!fromTyping) {
      window.clearTimeout(typingTimer);
      typingPushed = false;
    }
    pending?.abort();
    pending = new AbortController();
    const current = document.getElementById("library-results");
    const hadFocus = current.contains(document.activeElement);
    current.setAttribute("aria-busy", "true");
    try {
      const fresh = await fetchPart(url, "results", pending.signal);
      current.replaceWith(fresh);
      if (push && url !== currentUrl()) {
        window.history.pushState(null, "", url);
      } else {
        window.history.replaceState(null, "", url);
      }
      syncControls(new URL(url, window.location.href), fromTyping);
      fresh.dispatchEvent(
        new CustomEvent("hotgithub:results-updated", { bubbles: true })
      );
      watchLoadMore();
      if (status) {
        const total = fresh.dataset.total ?? "0";
        status.textContent =
          total === "0" ? "没有匹配的项目" : `找到 ${total} 个项目`;
      }
      // 点的是结果区里的条件小块或标签，焦点跟着落到新结果区开头，键盘用户不会掉回页面顶上
      if (hadFocus) fresh.focus({ preventScroll: true });
      if (scrollToResults && fresh.getBoundingClientRect().top < 0) {
        fresh.scrollIntoView({ block: "start" });
      }
    } catch (error) {
      if (error.name === "AbortError") return;
      window.location.href = url;
    }
  }

  // 网址变了，搜索框、下拉框、隐藏条件、视图按钮、侧栏选中项、侧栏菜单要回到的位置都跟着对上
  function syncControls(url, fromTyping) {
    const params = url.searchParams;
    const query = form.elements.namedItem("q");
    if (query && !fromTyping) query.value = params.get("q") ?? "";
    const language = form.elements.namedItem("language");
    if (language) language.value = params.get("language") ?? "";
    const sort = form.elements.namedItem("sort");
    if (sort) sort.value = params.get("sort") ?? "recent";
    // 网址里除了看得见的输入框、下拉框之外的条件，都放进隐藏字段，按网址整组重建
    const visible = new Set(["q", "language", "sort", "limit"]);
    for (const field of form.querySelectorAll('input[type="hidden"]')) {
      field.remove();
    }
    for (const [name, value] of params) {
      if (visible.has(name)) continue;
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = name;
      field.value = value;
      form.append(field);
    }
    const view = params.get("view") === "list" ? "list" : "cards";
    for (const option of document.querySelectorAll(".view-option")) {
      if (option.dataset.view === view) {
        option.setAttribute("aria-current", "true");
      } else {
        option.removeAttribute("aria-current");
      }
    }
    const categoryId = params.get("categoryId") ?? "";
    for (const link of document.querySelectorAll(".category-link")) {
      const linkCategory =
        new URL(link.href).searchParams.get("categoryId") ?? "";
      link.classList.toggle(
        "is-active",
        categoryId
          ? linkCategory === categoryId
          : link.getAttribute("href") === "/"
      );
    }
    for (const field of document.querySelectorAll(
      'input[name="returnQuery"]'
    )) {
      field.value = url.search.slice(1);
    }
  }

  async function loadMore(link) {
    if (loadingMore) return;
    loadingMore = true;
    const region = document.getElementById("library-results");
    link.setAttribute("aria-busy", "true");
    link.textContent = "正在加载…";
    const url = new URL(window.location.href);
    url.searchParams.delete("limit");
    url.searchParams.set("from", link.dataset.nextFrom ?? "0");
    try {
      const more = await fetchPart(url.pathname + url.search, "more");
      // 等结果回来时条件已经换过，这一批就不要了
      if (!region.isConnected) return;
      const items = region.querySelector("[data-result-items]");
      const added = [...more.querySelector(".more-items").children];
      items.append(...added);
      for (const card of added) {
        card.dispatchEvent(
          new CustomEvent("hotgithub:results-updated", { bubbles: true })
        );
      }
      const count = more.querySelector(".library-count");
      if (count) region.querySelector(".library-count")?.replaceWith(count);
      const next = more.querySelector(".load-more");
      if (next) link.replaceWith(next);
      else link.remove();
      // 记住已经显示到第几张，从详情页返回时还是这么多
      const kept = new URL(window.location.href);
      kept.searchParams.set(
        "limit",
        String(items.querySelectorAll("[data-collection-id]").length)
      );
      window.history.replaceState(null, "", kept.pathname + kept.search);
    } catch {
      window.location.href = link.href;
    } finally {
      loadingMore = false;
      watchLoadMore();
    }
  }

  // 「再显示」进入屏幕下方一屏的范围内就自动加载
  function watchLoadMore() {
    observer?.disconnect();
    const link = document.querySelector("#library-results .load-more");
    if (!link || !("IntersectionObserver" in window)) return;
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore(link);
      },
      { rootMargin: "0% 0% 100% 0%" }
    );
    observer.observe(link);
  }
  watchLoadMore();

  function scheduleTyping() {
    window.clearTimeout(typingTimer);
    typingTimer = window.setTimeout(() => {
      show(urlFromForm(), { push: !typingPushed, fromTyping: true });
      typingPushed = true;
    }, typingPause);
  }

  // 拼音、五笔还在组字时不搜，选好字再搜
  form.addEventListener("input", (event) => {
    if (event.target.name === "q" && !event.isComposing) scheduleTyping();
  });
  form.addEventListener("compositionend", (event) => {
    if (event.target.name === "q") scheduleTyping();
  });
  // 只有下拉框改了才算换条件；标签面板里的搜标签框也在这个表单里，不能算
  form.addEventListener("change", (event) => {
    if (event.target.matches("select")) show(urlFromForm());
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    show(urlFromForm());
  });

  const instantLinks =
    ".condition-chip, .condition-clear, .card-tags a.tag, .tag-option, .no-results a, .category-link";
  document.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const link = event.target.closest("a");
    if (!link) return;
    if (link.matches(".load-more")) {
      event.preventDefault();
      loadMore(link);
      return;
    }
    // 切换视图：条件以当前网址为准（按钮上的链接是页面打开时画的，条件可能已经变了）
    if (link.matches(".view-option")) {
      event.preventDefault();
      const url = new URL(window.location.href);
      url.searchParams.delete("limit");
      if (link.dataset.view === "list") url.searchParams.set("view", "list");
      else url.searchParams.delete("view");
      show(url.pathname + url.search);
      return;
    }
    if (!link.matches(instantLinks)) return;
    const url = new URL(link.href);
    if (url.origin !== window.location.origin || url.pathname !== "/") return;
    event.preventDefault();
    // 侧栏分类的链接不带视图，点了要留在当前视图
    const view = new URLSearchParams(window.location.search).get("view");
    if (link.matches(".category-link") && view) {
      url.searchParams.set("view", view);
    }
    show(url.pathname + url.search, { scrollToResults: true });
  });

  window.addEventListener("popstate", () => {
    show(currentUrl(), { push: false });
  });
})();
