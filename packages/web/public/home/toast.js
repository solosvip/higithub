// 底部的一句话提示：做完一件事后告诉用户结果，可以带一个「撤销」。

export function toast(
  text,
  { action = "", onAction = null, hold = 3600 } = {}
) {
  const host = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = "toast";
  const label = document.createElement("span");
  label.textContent = text;
  el.append(label);
  let timer = 0;
  const close = () => {
    window.clearTimeout(timer);
    el.classList.remove("is-in");
    window.setTimeout(() => el.remove(), 240);
  };
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toast-act";
    button.textContent = action;
    button.addEventListener("click", () => {
      onAction?.();
      close();
    });
    el.append(button);
  }
  // 同时只留一条，新的顶掉旧的
  for (const old of host.children) old.classList.remove("is-in");
  window.setTimeout(
    () => [...host.children].forEach((old) => old !== el && old.remove()),
    240
  );
  host.append(el);
  void el.offsetWidth;
  el.classList.add("is-in");
  timer = window.setTimeout(close, action ? hold + 2400 : hold);
  return close;
}
