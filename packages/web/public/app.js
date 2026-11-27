// 渐进增强层：负责手势、浮层定位，以及向服务器取一段现成 HTML 换上（比如标签面板），
// 所有业务逻辑仍在服务端。
// 脚本没加载、或被禁用时，页面上的表单照常能用，功能不消失。
(() => {
  document.documentElement.classList.add("js");

  // 菜单浮层的位置用无单位数字写进 CSS 变量，单位在样式表里换算，
  // 这样脚本里不出现任何像素值，样式仍然只由设计令牌决定。
  const setPosition = (element, left, top) => {
    element.style.setProperty("--menu-left", String(Math.round(left)));
    element.style.setProperty("--menu-top", String(Math.round(top)));
  };

  const closeAllMenus = (except) => {
    for (const menu of document.querySelectorAll(
      ".row-menu[open], .detail-menu[open]"
    )) {
      if (menu !== except) menu.open = false;
    }
  };

  // 浮层贴着触发点放，快到视口边缘时往回收，保证整个菜单都在屏幕里
  const placeMenu = (menu, anchorLeft, anchorTop) => {
    const body = menu.querySelector(".row-menu-body");
    if (!body) return;
    setPosition(body, anchorLeft, anchorTop);
    const box = body.getBoundingClientRect();
    let left = anchorLeft;
    let top = anchorTop;
    if (box.right > window.innerWidth) left -= box.right - window.innerWidth;
    if (box.bottom > window.innerHeight) top -= box.height;
    setPosition(body, Math.max(0, left), Math.max(0, top));
  };

  const openMenuAt = (menu, left, top) => {
    closeAllMenus(menu);
    menu.open = true;
    placeMenu(menu, left, top);
    const firstField = menu.querySelector("input");
    if (firstField) firstField.focus();
  };

  document.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".tree-row");
    if (!row) return;
    const menu = row.querySelector(".row-menu");
    if (!menu) return;
    event.preventDefault();
    openMenuAt(menu, event.clientX, event.clientY);
  });

  // 点「⋯」时用原生折叠行为，只补一个贴着按钮的位置
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest(".row-menu-trigger");
    if (trigger) {
      const menu = trigger.closest(".row-menu");
      closeAllMenus(menu);
      // details 的开合发生在本次点击之后，等它切换完再定位
      requestAnimationFrame(() => {
        if (menu.open) {
          const box = trigger.getBoundingClientRect();
          placeMenu(menu, box.left, box.bottom);
        }
      });
      return;
    }
    // 点在菜单里面（选分类、点按钮）不关；详情页的「⋯」按钮自己会开合
    if (!event.target.closest(".row-menu-body, .detail-menu")) closeAllMenus();
  });

  // Esc 关菜单；焦点原来在菜单里的，回到打开它的那个按钮上
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const inside = document.activeElement?.closest(
      ".row-menu[open], .detail-menu[open]"
    );
    closeAllMenus();
    inside?.querySelector("summary")?.focus();
  });

  // 作者头像打不开时直接藏起来，不留裂图。脚本加载前就已经失败的，进来先补查一遍
  const hideBrokenImage = (image) => {
    image.hidden = true;
  };
  document.addEventListener(
    "error",
    (event) => {
      if (
        event.target instanceof HTMLImageElement &&
        event.target.matches("[data-hide-when-broken]")
      ) {
        hideBrokenImage(event.target);
      }
    },
    true
  );
  for (const image of document.querySelectorAll("img[data-hide-when-broken]")) {
    if (image.complete && image.naturalWidth === 0) hideBrokenImage(image);
  }

  // 页面上有「过几秒刷新」的标记（比如设置页的测试生成正在画），到点整页刷新一次。
  // 用 reload：地址带 #位置 时也会真的刷新，刷新后还停在原来的位置
  const reloadAfter = document.querySelector("[data-reload-after]");
  if (reloadAfter) {
    setTimeout(
      () => window.location.reload(),
      Number(reloadAfter.dataset.reloadAfter) * 1000
    );
  }

  // 「选择图片」按钮：浏览器自带的文件框藏起来了，选好后把文件名写在按钮旁边
  document.addEventListener("change", (event) => {
    const input = event.target.closest?.("input[data-file-name-target]");
    if (!input) return;
    const label = document.getElementById(input.dataset.fileNameTarget);
    if (label) {
      label.textContent = input.files?.[0]?.name ?? label.dataset.emptyText;
    }
  });

  // 手机顶栏的搜索按钮：这一页有搜索框就直接把光标放进去，没有就跟着链接去首页的搜索框
  document.addEventListener("click", (event) => {
    if (!event.target.closest("[data-focus-search]")) return;
    const field = document.getElementById("search");
    if (!field) return;
    event.preventDefault();
    field.focus();
  });
  if (window.location.hash === "#search") {
    document.getElementById("search")?.focus();
  }

  // 标签筛选面板：打开时按当前网址取一份最新的标签列表（已选状态会随条件变），
  // 输入时搜标签；按 Esc 或点面板外面就关上。没有脚本时它就是一列普通链接。
  for (const panel of document.querySelectorAll("[data-tag-panel]")) {
    setUpTagPanel(panel);
  }

  function setUpTagPanel(panel) {
    const form = panel.closest("form");
    const input = panel.querySelector("[data-tag-search]");
    const count = panel.querySelector("[data-tag-count]");
    let timer = 0;
    let pending = null;

    const showCount = (selected) => {
      if (!count) return;
      count.textContent = String(selected);
      count.hidden = selected === 0;
    };

    const stop = () => {
      window.clearTimeout(timer);
      pending?.abort();
    };

    const refresh = async () => {
      pending?.abort();
      pending = new AbortController();
      const url = new URL(
        form?.getAttribute("action") ?? "/",
        window.location.href
      );
      const params = new URLSearchParams(window.location.search);
      params.delete("limit");
      const query = input?.value.trim() ?? "";
      if (query) params.set("tagQuery", query);
      url.search = params.toString();
      try {
        const response = await fetch(url, {
          headers: { "x-hotgithub-partial": "tags" },
          signal: pending.signal,
        });
        if (!response.ok) return;
        const template = document.createElement("template");
        template.innerHTML = (await response.text()).trim();
        const fresh = template.content.firstElementChild;
        if (!fresh) return;
        const old = panel.querySelector("[data-tag-list]");
        // 刚点的标签就在被换掉的列表里，焦点挪回搜标签框，键盘还在面板里、Esc 照样能关
        const hadFocus = old?.contains(document.activeElement);
        old?.replaceWith(fresh);
        if (hadFocus) (input ?? panel.querySelector("summary"))?.focus();
        showCount(Number(fresh.dataset.selectedCount ?? "0"));
      } catch {
        // 取不到就留着原来那份列表，里面的链接照样能用
      }
    };

    panel.addEventListener("toggle", () => {
      // 关上时清掉搜过的字、停掉还在路上的请求，下次打开先看到常用标签
      if (!panel.open) {
        stop();
        if (input) input.value = "";
        return;
      }
      refresh();
      input?.focus();
    });
    const scheduleRefresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 200);
    };
    // 拼音还在组字时不搜，选好字再搜
    input?.addEventListener("input", (event) => {
      if (!event.isComposing) scheduleRefresh();
    });
    input?.addEventListener("compositionend", scheduleRefresh);
    // 在搜标签框里按回车，不要提交整个搜索表单
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
    });
    // Esc 在页面任何地方都能关上面板（焦点可能已经不在面板里）
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !panel.open) return;
      const focusInside =
        panel.contains(document.activeElement) ||
        document.activeElement === document.body;
      panel.open = false;
      if (focusInside) panel.querySelector("summary")?.focus();
    });
    document.addEventListener("click", (event) => {
      if (panel.open && !panel.contains(event.target)) panel.open = false;
    });
    // 首页换过结果（比如刚在面板里点了一个标签）：数字跟着变，面板开着就刷新已选状态
    document.addEventListener("hotgithub:results-updated", (event) => {
      if (event.target.id !== "library-results") return;
      const params = new URLSearchParams(window.location.search);
      showCount(
        params.getAll("usageTag").length + params.getAll("techTag").length
      );
      if (panel.open) refresh();
    });
  }

  // 把收藏卡片拖到左边的分类上就换分类，落点用的是详情页同一个后端接口。
  // 用事件委托：结果区换过之后，新换上来的卡片也照样能拖
  let draggedCollectionId = null;

  const enableDragging = (root) => {
    for (const card of root.querySelectorAll("[data-collection-id]")) {
      card.draggable = true;
    }
  };
  enableDragging(document);
  // 首页脚本换上新的结果区或下一批卡片后会发这个事件
  document.addEventListener("hotgithub:results-updated", (event) => {
    enableDragging(event.target);
  });

  document.addEventListener("dragstart", (event) => {
    const card = event.target.closest?.("[data-collection-id]");
    if (!card) return;
    draggedCollectionId = card.dataset.collectionId ?? null;
    card.classList.add("is-dragging");
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  });
  document.addEventListener("dragend", (event) => {
    draggedCollectionId = null;
    event.target
      .closest?.("[data-collection-id]")
      ?.classList.remove("is-dragging");
    for (const target of document.querySelectorAll(".is-drop-target")) {
      target.classList.remove("is-drop-target");
    }
  });

  for (const target of document.querySelectorAll("[data-category-id]")) {
    const categoryId = target.dataset.categoryId;
    if (!categoryId) continue;
    target.addEventListener("dragover", (event) => {
      if (!draggedCollectionId) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      target.classList.add("is-drop-target");
    });
    target.addEventListener("dragleave", () => {
      target.classList.remove("is-drop-target");
    });
    target.addEventListener("drop", (event) => {
      if (!draggedCollectionId) return;
      event.preventDefault();
      submitMove(draggedCollectionId, categoryId);
    });
  }

  // 用表单提交而不是后台请求：走的是和无 JS 时完全一样的那条路径，
  // 跨站保护、校验和错误页都不用再写一遍。
  function submitMove(collectionId, categoryId) {
    const form = document.createElement("form");
    form.method = "post";
    form.action = `/collections/${encodeURIComponent(collectionId)}/category`;
    form.append(hiddenField("categoryId", categoryId));
    form.append(hiddenField("returnTo", "/"));
    // 带上当前的筛选条件，放完还停在原来那一屏，不被弹回全部收藏
    form.append(hiddenField("returnQuery", window.location.search.slice(1)));
    document.body.append(form);
    form.submit();
  }

  function hiddenField(name, value) {
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = name;
    field.value = value;
    return field;
  }
})();
