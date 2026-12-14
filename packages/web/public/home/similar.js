// 在拆词结果后面补「意思相近的」：停下来不打字了才去问服务器，问回来就说一声，墙重画一次。
// 没填向量接口（enabled 为假）时从头到尾不发请求。

import { api } from "./api.js";

/** 停多久算打完了：每问一次都是在花他向量接口的额度 */
const typingPause = 500;
/** 朋友的收藏头一次要先算一遍：隔多久再来问算到哪了 */
const askAgain = 2000;
const shortest = 2;

/**
 * @param where    "mine" 在自己的收藏里找，"friends" 在朋友公开的里找
 * @param onChange 问回来了（或者没问成）
 */
export function createSimilar({ enabled, where, onChange }) {
  const blank = { text: "", phase: "off", ids: [], left: 0 };
  let current = blank;
  let timer = 0;

  async function ask(asked) {
    let answer;
    try {
      answer = { phase: "done", ...(await api.similar(asked.text, where)) };
    } catch {
      answer = { phase: "failed", ids: [], left: 0 };
    }
    // 等回来的工夫他又改了说法，这一次的就不要了
    if (current !== asked) return;
    current = { text: asked.text, ...answer };
    if (current.left) timer = window.setTimeout(ask, askAgain, current);
    onChange();
  }

  return {
    /** 这句话现在问到哪了：off / asking / done / failed；换了一句就重新去问 */
    look(said) {
      const text = said.trim();
      const wanted = enabled && text.length >= shortest ? text : "";
      if (wanted !== current.text) {
        window.clearTimeout(timer);
        current = wanted ? { ...blank, text: wanted, phase: "asking" } : blank;
        if (wanted) timer = window.setTimeout(ask, typingPause, current);
      }
      return current;
    },
  };
}
