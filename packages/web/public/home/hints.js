// 底下那条按键提示：说清现在这一步能按什么。

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const modKey = isMac ? "⌘" : "Ctrl";

export function createHints(root, { state, input, wall }) {
  let timer = 0;

  function render() {
    const key = (label) => `<kbd>${label}</kbd>`;
    const narrowed = Boolean(state.q || state.brush || state.cat);
    let html = "";
    if (state.dock)
      html = `<span>${key("←")}${key("→")}换一个</span><span>${key(modKey)}${key("↵")}去 GitHub</span><span>${key("Esc")}收起</span>`;
    else if (state.sel != null)
      html = `<span>${key("←")}${key("↑")}${key("↓")}${key("→")}换一个</span><span>${key("空格")}预览</span><span>\
${key(modKey)}${key("↵")}去 GitHub</span><span>${key("Esc")}回输入框</span>`;
    else if (
      document.activeElement === input &&
      narrowed &&
      wall.order().length
    )
      html = `<span>${key("↓")}到墙上挑</span><span>${key("↵")}预览第一个</span><span>${key(modKey)}${key("↵")}第一个直接去 GitHub</span>`;
    if (html && root.dataset.html !== html) {
      root.dataset.html = html;
      root.innerHTML = html;
    }
    root.classList.toggle("is-off", !html);
    // 提示浮在墙上面，会挡住一点内容：停手几秒就自己退下去，再动键盘又出来
    window.clearTimeout(timer);
    if (html)
      timer = window.setTimeout(() => root.classList.add("is-off"), 4200);
  }
  input.addEventListener("focus", render);
  input.addEventListener("blur", () => window.setTimeout(render, 0));

  return { render };
}
