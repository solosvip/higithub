/**
 * 首页「找」在浏览器里跑的几块纯计算：拆词匹配、认时间说法、封面墙排版、认网址、带回进度、认回车键、点抽屉外面、
 * 墙上分几堆、什么时候去问意思相近的。
 * 页面直接加载 public/home/ 下的模块；这个入口只是让测试按包的入口去用它们。
 */
export { createSearcher, parseTerms, highlight } from "./public/home/search.js";
export { parseTimeCue, rangeFromMonths } from "./public/home/timecue.js";
export { dayLabel, prepareLibrary, previewTags } from "./public/home/data.js";
export { computeLayout, readTiers, tierFor } from "./public/home/layout.js";
export { parseLink } from "./public/home/link.js";
export { chipState, freshNote, pendingItem } from "./public/home/arrivals.js";
export { fromIme, isEnter } from "./public/home/keys.js";
export { isDirty } from "./public/home/edit-form.js";
export { watchOutside } from "./public/home/outside.js";
export { derive, groupsOf } from "./public/home/results.js";
export { createSimilar } from "./public/home/similar.js";
