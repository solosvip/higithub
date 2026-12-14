// 点抽屉外面的空白处，收起抽屉。首页的预览栏、设置页右边那一栏共用这一份。
// 只认空白处：外面的封面、按钮、输入框、时间轴照常干自己的事，不会顺手把抽屉关掉。

// 点了有自己用处的东西；浮层和提示条盖在抽屉上面，也不算「外面」
const HAS_OWN_USE =
  "a, button, input, select, textarea, label, summary, [role=option], [role=switch], .tl-plot, .layer, .toasts";

// 按下和松开离得比这远，就是在拖着选字，不是点
const DRAG_PX = 6;

/** 这一下点的是不是抽屉外面的空白处 */
export const isBlankOutside = (target, drawer) =>
  !drawer.contains(target) && !target.closest?.(HAS_OWN_USE);

/**
 * @param drawer  抽屉本身
 * @param isOpen  () => 现在是不是停在旁边开着（盖住整页时没有「外面」）
 * @param onBlank 点了外面的空白处
 */
export function watchOutside(drawer, { isOpen, onBlank }) {
  // 按下的那一刻就判断：松开时，页面可能已经因为别的事重画过了
  let from = null;
  document.addEventListener(
    "pointerdown",
    (event) => {
      from =
        isOpen() && isBlankOutside(event.target, drawer)
          ? { x: event.clientX, y: event.clientY }
          : null;
    },
    true
  );
  document.addEventListener("click", (event) => {
    const start = from;
    from = null;
    if (!start || !isOpen() || !isBlankOutside(event.target, drawer)) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_PX)
      return;
    onBlank();
  });
}
