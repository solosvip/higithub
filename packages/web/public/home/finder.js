// 输入框：整页的主角。负责打字（包括中文输入法）、右边的数字、时间小块、清空按钮，
// 以及往下滚之后缩成一条贴在顶上。它只把「用户打了什么」报出去，不管怎么搜。

import { icon } from "./icons.js";
import { escapeHtml } from "./search.js";
import { fromIme } from "./keys.js";

const EXAMPLES = [
  "给视频加字幕的",
  "上个月的 Claude 技能",
  "去年 12 月",
  "自托管 邮件",
  "公众号排版",
  "能把网页变成 PPT 的",
  "github.com/作者/项目",
];
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

export function createFinder({ onInput, onClearTime, onClearAll, onKey }) {
  const root = document.getElementById("finder");
  const input = document.getElementById("q");
  const ghostEg = document.getElementById("ghost-eg");
  const timeChip = document.getElementById("time-chip");
  const clear = document.getElementById("clear");
  const count = document.getElementById("count");
  const countN = document.getElementById("count-n");
  const countUnit = document.getElementById("count-unit");

  // 中文输入法还在拼字时不搜，等字上屏再搜
  let composing = false;
  const emit = () => {
    root.classList.toggle("has-text", input.value.length > 0);
    onInput(input.value);
  };
  input.addEventListener("compositionstart", () => {
    composing = true;
    root.classList.add("has-text");
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    emit();
  });
  input.addEventListener("input", () => {
    if (composing) return root.classList.add("has-text");
    emit();
  });
  input.addEventListener("keydown", (event) => {
    if (fromIme(event) || composing) return;
    onKey(event);
  });
  timeChip.addEventListener("click", () => {
    onClearTime();
    // 这个小块点完就消失了，把光标还给输入框（手机上不抢，免得弹出键盘）
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches)
      input.focus({ preventScroll: true });
  });
  clear.addEventListener("click", () => {
    onClearAll();
    input.focus();
  });
  document.getElementById("finder-home").addEventListener("click", () => {
    window.scrollTo({
      top: 0,
      behavior: reduceMotion.matches ? "auto" : "smooth",
    });
  });

  // 滚过顶栏之后，输入框缩成一条贴在顶上
  new IntersectionObserver(
    ([entry]) =>
      root.classList.toggle(
        "is-stuck",
        !entry.isIntersecting && entry.boundingClientRect.top < 0
      ),
    {
      threshold: 0,
    }
  ).observe(document.getElementById("finder-sentinel"));

  // 空着的时候，轮流提示几种说法
  let example = 0;
  const showExample = () => {
    ghostEg.innerHTML = `比如 <em>${escapeHtml(EXAMPLES[example])}</em>`;
  };
  showExample();
  if (!reduceMotion.matches) {
    window.setInterval(() => {
      if (input.value || document.hidden) return;
      ghostEg.classList.add("is-swapping");
      window.setTimeout(() => {
        example = (example + 1) % EXAMPLES.length;
        showExample();
        ghostEg.classList.remove("is-swapping");
      }, 320);
    }, 3600);
  }

  // 数字不是一下跳过去，是数过去
  let shown = 0;
  let frame = 0;
  function tick(target) {
    window.cancelAnimationFrame(frame);
    if (reduceMotion.matches || shown === target) {
      shown = target;
      countN.textContent = target;
      return;
    }
    const from = shown;
    const start = performance.now();
    const duration = Math.min(420, 160 + Math.abs(target - from) * 2);
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      shown = Math.round(from + (target - from) * eased);
      countN.textContent = shown;
      if (t < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
  }

  return {
    input,
    focus({ select = false } = {}) {
      input.focus({ preventScroll: true });
      if (select) input.select();
    },
    setValue(text) {
      input.value = text;
      root.classList.toggle("has-text", text.length > 0);
    },
    /** n：现在墙上主要那一组有多少个；unit：数字后面那几个字；narrowed：是不是筛过了 */
    setCount({ n, unit, narrowed }) {
      tick(n);
      countUnit.textContent = unit;
      count.classList.toggle("is-narrowed", narrowed);
    },
    setTime(range) {
      timeChip.hidden = !range;
      root.classList.toggle("has-time", Boolean(range));
      if (!range) return;
      const said =
        range.said && range.said !== range.label
          ? `<small>${escapeHtml(range.said)}</small>`
          : "";
      timeChip.innerHTML = `${icon("calendar")}<span>${escapeHtml(range.label)}</span>${said}${icon("close")}`;
      timeChip.setAttribute("aria-label", `时间：${range.label}，点一下去掉`);
    },
    setClearable(on) {
      clear.hidden = !on;
      // 右边多出「清空」后框变窄，浏览器不会自己跟过去：光标在末尾就继续露着末尾
      if (input.selectionStart === input.value.length)
        input.scrollLeft = input.scrollWidth;
    },
    isStuck: () => root.classList.contains("is-stuck"),
    height: () => root.offsetHeight,
  };
}
