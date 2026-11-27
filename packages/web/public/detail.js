// 详情页：主体先显示，README 随后向网站要（网站再去 GitHub 取渲染好的版本）。
// 内容比折叠高度长就先折起来，点「展开全文」展开、再点收起。
(() => {
  const section = document.querySelector("[data-readme-src]");
  if (!section) return;
  const body = section.querySelector("[data-readme-body]");
  const toggle = section.querySelector("[data-readme-toggle]");

  let expandedByUser = false;

  const setExpanded = (expanded) => {
    body.classList.toggle("is-collapsed", !expanded);
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.textContent = expanded ? "收起" : "展开全文";
  };

  // 内容比折叠高度长才折起来、出「展开全文」；图片陆续加载后高度会变，再量一次
  const fitCollapse = () => {
    if (expandedByUser) return;
    setExpanded(false);
    const tooTall = body.scrollHeight > body.clientHeight;
    if (!tooTall) body.classList.remove("is-collapsed");
    toggle.hidden = !tooTall;
  };

  toggle.addEventListener("click", () => {
    const expanding = body.classList.contains("is-collapsed");
    expandedByUser = expanding;
    setExpanded(expanding);
    // 收起时回到 README 开头，不留在一大片空白里
    if (!expanding) section.scrollIntoView({ block: "start" });
  });

  (async () => {
    try {
      const response = await fetch(section.dataset.readmeSrc ?? "");
      // 取不到时网站也会给一段说明（原因 + 去 GitHub 的链接），照样放上去
      body.innerHTML = await response.text();
    } catch {
      body.innerHTML =
        '<div class="readme-status"><p>暂时取不到 README，可以点右上角在 GitHub 上看。</p></div>';
      return;
    }
    fitCollapse();
    body.addEventListener("load", fitCollapse, true);
  })();
})();
