// 「用大白话找」：把一句话拆成几个词，给每条收藏打分，分成「对得上」和「沾一点边」两组，
// 并记下是哪里对上的（用来高亮和写「对上了哪里」）。
// 全部在浏览器里算，不调用任何接口。对外：createSearcher(items) → search(text)、parseTerms、highlight。
// items 要先经过 data.js 的 prepareItem / indexItem。

import { FIELDS, norm, compact } from "./data.js";

// 句子里不带信息的词，先拿掉再比。只收两个字以上的词，单个字容易误伤（「用」会伤到「用户」）。
const STOP_WORDS = [
  "帮我把",
  "可以把",
  "用来把",
  "看到的",
  "看过的",
  "找一下",
  "有没有",
  "是不是",
  "的那个",
  "相关的",
  "之类的",
  "好用的",
  "那个",
  "这个",
  "一个",
  "有个",
  "哪个",
  "那种",
  "这种",
  "一种",
  "那些",
  "这些",
  "一些",
  "什么",
  "怎么",
  "怎样",
  "可以",
  "能够",
  "能把",
  "用来",
  "用于",
  "帮我",
  "帮忙",
  "好像",
  "来着",
  "之类",
  "类似",
  "之前",
  "以前",
  "曾经",
  "记得",
  "收藏",
  "收过",
  "收的",
  "收了",
  "点的",
  "点了",
  "点过",
  "存的",
  "存了",
  "加的",
  "星标",
  "加星",
  "项目",
  "工具",
  "软件",
  "东西",
  "开源",
  "仓库",
  "那款",
  "这款",
  "一款",
  "某个",
  "叫做",
  "名字",
  "忘了",
  "我想",
  "想找",
  "找找",
  "一下",
  "相关",
  "啥的",
  "比较",
  "变成",
  "转成",
  "转为",
  "做成",
  "弄成",
];
// 词尾、词头可以放心去掉的虚字
const TAIL = new Set("的了吗呢吧啊呀嘛");
const HEAD = new Set("的了把给让将被");

const SPLIT = /[\s,，。、;；:：!！?？"'“”‘’()（）\[\]【】<>《》\/\\|~`]+/;
const RUNS = /[一-鿿]+|[a-z0-9][a-z0-9.+#_-]*/g;
const isCjk = (text) => /[一-鿿]/.test(text);
const BY_WEIGHT = [...FIELDS].sort((a, b) => b.weight - a.weight);

function trimEdges(text) {
  let start = 0;
  let end = text.length;
  while (end - start > 1 && HEAD.has(text[start])) start += 1;
  while (end - start > 1 && TAIL.has(text[end - 1])) end -= 1;
  return text.slice(start, end);
}

/** 一句话 → 要比的词 */
export function parseTerms(text) {
  const terms = [];
  for (const chunk of norm(text).split(SPLIT)) {
    for (const run of chunk.match(RUNS) ?? []) {
      if (!isCjk(run)) {
        const word = run.replace(/[._-]+$/, "");
        if (word) terms.push({ type: "latin", text: word });
        continue;
      }
      let rest = run;
      for (const word of STOP_WORDS) rest = rest.split(word).join(" ");
      for (const piece of rest.split(" ")) {
        const clean = trimEdges(piece);
        if (clean.length >= 2) terms.push({ type: "cjk", text: clean });
      }
    }
  }
  // 整句话只有一个字（比如「图」）时也让它能搜；虚字不算（「上个月的」拿掉时间后只剩「的」）
  if (!terms.length) {
    const only = norm(text).replace(new RegExp(SPLIT.source, "g"), "");
    if (only.length === 1 && isCjk(only) && !TAIL.has(only) && !HEAD.has(only))
      terms.push({ type: "cjk", text: only });
  }
  return terms;
}

/** 在一条收藏里找一个词，返回权重最高的那个字段 */
function bestField(item, needle) {
  let best = null;
  for (const field of FIELDS) {
    const index = item.search[field.key].indexOf(needle);
    if (index < 0) continue;
    let weight = field.weight;
    if (field.key === "name") {
      const before = item.search.name[index - 1];
      if (index === 0 || !/[a-z0-9]/.test(before ?? "")) weight += 3;
      if (item.search.name === needle) weight += 6;
    }
    if (!best || weight > best.weight) best = { field, index, weight };
  }
  return best;
}

/** 从左到右，每次取能找到的最长一段（至少两个字），返回 [起点, 长度] */
function greedySpans(text, has) {
  const spans = [];
  let i = 0;
  while (i < text.length - 1) {
    let found = 0;
    for (let length = text.length - i; length >= 2; length -= 1) {
      if (has(text.substr(i, length))) {
        found = length;
        break;
      }
    }
    if (found) {
      spans.push([i, found]);
      i += found;
    } else {
      i += 1;
    }
  }
  return spans;
}

export function createSearcher(items) {
  const corpus = items.map((item) => item.search.all).join("\n");
  const corpusBy = Object.fromEntries(
    FIELDS.map((field) => [
      field.key,
      items.map((item) => item.search[field.key]).join("\n"),
    ])
  );

  /** 一段文字在整个收藏库里最「显眼」能出现在哪：出现在名字、用途里的词比只出现在摘要里的词要紧 */
  function importance(piece) {
    for (const field of BY_WEIGHT)
      if (corpusBy[field.key].includes(piece)) return field.weight;
    return 0;
  }

  /** 一个中文词里每个字有多要紧；整库都对不上的字是 0，不参与评判 */
  function weighChars(text) {
    const weights = new Array(text.length).fill(0);
    for (let i = 0; i < text.length - 1; i += 1) {
      for (
        let length = 2;
        length <= Math.min(8, text.length - i);
        length += 1
      ) {
        const piece = text.substr(i, length);
        if (!corpus.includes(piece)) break;
        const value = importance(piece);
        for (let k = i; k < i + length; k += 1)
          weights[k] = Math.max(weights[k], value);
      }
    }
    return weights;
  }

  function matchLatin(item, term) {
    const hit = bestField(item, term.text);
    if (hit)
      return { cov: 1, weight: hit.weight, pieces: [term.text], hits: [hit] };
    const squeezed = compact(term.text);
    if (squeezed.length >= 3 && item.search.nameCompact.includes(squeezed)) {
      return { cov: 1, weight: 8, pieces: [], hits: [] };
    }
    return { cov: 0, weight: 0, pieces: [], hits: [] };
  }

  function matchCjk(item, term) {
    const whole = bestField(item, term.text);
    if (whole)
      return {
        cov: 1,
        weight: whole.weight + 2,
        pieces: [term.text],
        hits: [whole],
      };
    if (term.text.length < 3)
      return { cov: 0, weight: 0, pieces: [], hits: [] };
    const spans = greedySpans(term.text, (part) =>
      item.search.all.includes(part)
    );
    if (!spans.length) return { cov: 0, weight: 0, pieces: [], hits: [] };
    const pieces = spans.map(([start, length]) =>
      term.text.substr(start, length)
    );
    const hits = pieces.map((piece) => bestField(item, piece));
    let gained = 0;
    for (const [start, length] of spans)
      for (let k = start; k < start + length; k += 1) gained += term.chars[k];
    const covered = pieces.reduce((sum, piece) => sum + piece.length, 0);
    const weight =
      hits.reduce(
        (sum, hit, index) => sum + hit.weight * pieces[index].length,
        0
      ) / covered;
    return { cov: Math.min(1, gained / term.total), weight, pieces, hits };
  }

  /**
   * 返回 null 表示这句话里没有可比的词（不按文字筛）。
   * 否则返回 Map：收藏 id → { group: "strong" | "weak", score, pieces, snippet }
   */
  return function search(text) {
    const terms = parseTerms(text);
    if (!terms.length) return null;
    for (const term of terms) {
      if (term.type !== "cjk") continue;
      term.chars = corpus.includes(term.text)
        ? new Array(term.text.length).fill(1)
        : weighChars(term.text);
      term.total = term.chars.reduce((sum, value) => sum + value, 0);
    }
    const live = terms.filter(
      (term) => term.type === "latin" || term.total > 0
    );
    const results = new Map();
    if (!live.length) return results;

    for (const item of items) {
      let score = 0;
      let covSum = 0;
      let covMin = 1;
      const pieces = new Set();
      let deepest = null;
      for (const term of live) {
        const match =
          term.type === "latin" ? matchLatin(item, term) : matchCjk(item, term);
        score += match.cov * match.weight;
        covSum += match.cov;
        covMin = Math.min(covMin, match.cov);
        match.pieces.forEach((piece) => pieces.add(piece));
        match.hits.forEach((hit, index) => {
          // 只有不在「名字」和「一句话用途」里的命中才需要另外写出来
          if (hit.field.key === "name" || hit.field.key === "one") return;
          if (!deepest || hit.weight > deepest.weight)
            deepest = { ...hit, piece: match.pieces[index] };
        });
      }
      if (covSum === 0) continue;
      const group =
        covMin >= 0.6 ? "strong" : covSum / live.length >= 0.3 ? "weak" : null;
      if (!group) continue;
      const list = [...pieces].sort((a, b) => b.length - a.length);
      const seen = list.filter(
        (piece) =>
          item.search.name.includes(piece) || item.search.one.includes(piece)
      );
      results.set(item.id, {
        group,
        score,
        pieces: list,
        // 名字和用途里已经看得到全部命中，就不用再写「对上了哪里」
        snippet:
          deepest && seen.length < list.length
            ? makeSnippet(item, deepest)
            : null,
      });
    }
    return results;
  };
}

/** 「对上了哪里」：字段名 + 命中位置前后的一小段原文 */
function makeSnippet(item, hit) {
  const source = item.text[hit.field.key];
  if (!source) return null;
  let text;
  if (hit.field.key === "tags" || hit.field.key === "aliases") {
    const tags =
      hit.field.key === "tags"
        ? [...(item.utags ?? []), ...(item.ttags ?? [])]
        : (item.aliases ?? []);
    text =
      tags.filter((tag) => norm(tag).includes(hit.piece)).join(" · ") || source;
  } else if (hit.field.key === "caps" || hit.field.key === "scenes") {
    const list = hit.field.key === "caps" ? item.caps : item.scenes;
    text = list.find((line) => norm(line).includes(hit.piece)) ?? source;
  } else {
    const start = Math.max(0, hit.index - 12);
    const end = Math.min(source.length, hit.index + 60);
    text =
      (start > 0 ? "…" : "") +
      source.slice(start, end) +
      (end < source.length ? "…" : "");
  }
  return { label: hit.field.label, text };
}

export const escapeHtml = (text) =>
  String(text ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ]
  );

/** 把命中的词在原文里标出来，返回可以直接放进页面的 HTML */
export function highlight(text, pieces) {
  const source = String(text ?? "");
  if (!pieces?.length || !source) return escapeHtml(source);
  const lower = norm(source);
  const marks = [];
  for (const piece of pieces) {
    let from = 0;
    for (;;) {
      const index = lower.indexOf(piece, from);
      if (index < 0) break;
      marks.push([index, index + piece.length]);
      from = index + piece.length;
    }
  }
  if (!marks.length) return escapeHtml(source);
  marks.sort((a, b) => a[0] - b[0]);
  let html = "";
  let cursor = 0;
  for (const [start, end] of marks) {
    if (start < cursor) continue;
    html +=
      escapeHtml(source.slice(cursor, start)) +
      "<mark>" +
      escapeHtml(source.slice(start, end)) +
      "</mark>";
    cursor = end;
  }
  return html + escapeHtml(source.slice(cursor));
}
