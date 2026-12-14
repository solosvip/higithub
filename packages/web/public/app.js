// 渐进增强层：负责菜单的开合和定位，所有业务逻辑仍在服务端。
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
})();
