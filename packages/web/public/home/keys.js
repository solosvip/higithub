// 回车键：中文输入法拼字时按的回车只是在选字，不算「确定」。
// Chrome、Firefox 拼字时 isComposing 是真；Safari 先结束拼字再发这次按键，isComposing 已经是假，
// 只能靠 keyCode 229（这次按键被输入法占用）认出来。
// 首页和设置页所有「按回车就确定」的地方都用 isEnter，不直接比 event.key（tests/keys.test.ts 会扫）。

/** 这次按键是输入法在用（拼字中，或 Safari 刚用它结束拼字） */
export const fromIme = (event) =>
  Boolean(event.isComposing) || event.keyCode === 229;

/** 真正的回车：不是输入法拼字时选字用的那一下 */
export const isEnter = (event) => event.key === "Enter" && !fromIme(event);
