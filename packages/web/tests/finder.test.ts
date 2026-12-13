import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import {
  computeLayout,
  createSearcher,
  dayLabel,
  highlight,
  parseTerms,
  parseTimeCue,
  prepareLibrary,
  previewTags,
  rangeFromMonths,
  readTiers,
  tierFor,
} from "../finder.ts";

// 首页「找」的规则：浏览器里怎么拆词、怎么认时间、墙上一排放几个。
// 页面上的样子靠截图和人工验收，这里只钉住会悄悄变坏的计算。

const today = new Date(2026, 11, 9);

const categories = [
  { id: "media", name: "内容与媒体", parent: null, color: "orange" },
  { id: "dev", name: "开发与编程", parent: null, color: "blue" },
  { id: "cli", name: "命令行", parent: "dev", color: "cyan" },
];

const item = (id: number, fields: Record<string, unknown>) => ({
  id,
  owner: "example",
  name: `tool-${id}`,
  url: `https://github.com/example/tool-${id}`,
  face: null,
  desc: "",
  topics: [],
  lang: null,
  license: null,
  stars: 1,
  pushed: "2026-01-01T00:00:00Z",
  archivedOnGitHub: false,
  one: "",
  sum: "",
  caps: [],
  scenes: [],
  cat: "dev",
  utags: [],
  ttags: [],
  at: "2026-06-01T00:00:00Z",
  atKind: "star",
  source: "stars",
  status: "active",
  cover: null,
  ...fields,
});

function library() {
  return prepareLibrary(
    {
      categories: categories.map((category) => ({ ...category })),
      items: [
        item(1, {
          name: "auto-subs",
          one: "给视频自动加字幕",
          cat: "media",
          utags: ["字幕", "视频"],
        }),
        item(2, {
          name: "clip-kit",
          one: "本地剪辑视频",
          cat: "media",
          sum: "按时间线拼接片段，导出成 MP4。",
        }),
        item(3, {
          name: "yt-dlp",
          one: "下载网络音视频的命令行工具",
          cat: "cli",
          lang: "Python",
        }),
        item(4, {
          name: "ripgrep",
          one: "飞快地搜索文件内容",
          cat: "cli",
          lang: "Rust",
        }),
        item(5, { name: "notes", one: "写笔记", cat: "dev" }),
      ],
    },
    today
  );
}

function search(text: string) {
  const db = library();
  const result = createSearcher(db.items)(text);
  assert.ok(result, `「${text}」里应该有可比的词`);
  const byName = new Map(
    db.items.map((entry: { id: number; name: string }) => [
      entry.id,
      entry.name,
    ])
  );
  const named = (group: string) =>
    [...result]
      .filter(([, hit]) => hit.group === group)
      .map(([id]) => byName.get(id));
  return { strong: named("strong"), weak: named("weak"), result };
}

test("「视频 字幕」：两个词都对上的是完全对上，只沾一个的放进沾一点边", () => {
  const { strong, weak } = search("视频 字幕");
  assert.deepEqual(strong, ["auto-subs"]);
  assert.ok(weak.includes("clip-kit"), "只说到视频的放在沾一点边");
  assert.ok(!weak.includes("notes") && !strong.includes("notes"));
});

test("一句大白话里的虚词拿掉再比：「那个给视频加字幕的」", () => {
  assert.deepEqual(
    parseTerms("那个给视频加字幕的").map((term) => term.text),
    ["视频加字幕"],
    "「那个」「的」和打头的「给」都不带信息"
  );
  assert.deepEqual(search("那个给视频加字幕的").strong, ["auto-subs"]);
});

test("ytdlp 不带连字符也找得到 yt-dlp", () => {
  assert.deepEqual(search("ytdlp").strong, ["yt-dlp"]);
  assert.deepEqual(search("YT-DLP").strong, ["yt-dlp"], "大小写不论");
});

test("按主要语言找：Rust 找到用 Rust 写的", () => {
  const { strong, result } = search("rust");
  assert.deepEqual(strong, ["ripgrep"]);
  assert.equal(
    result.get(4)?.snippet?.label,
    "语言",
    "名字和用途里没有的，另起一行写对上了哪里"
  );
});

test("高亮只给对上的字加荧光笔，别的字照样转义", () => {
  assert.equal(
    highlight("<b>给视频加字幕</b>", ["字幕"]),
    "&lt;b&gt;给视频加<mark>字幕</mark>&lt;/b&gt;"
  );
});

test("时间说法：上个月、去年冬天、2024年12月，认出来后从搜索词里拿掉", () => {
  const lastMonth = parseTimeCue("上个月 点的 字幕", today);
  assert.equal(lastMonth.range?.label, "2026 年 11 月");
  assert.equal(lastMonth.rest, "点的 字幕");

  const winter = parseTimeCue("去年冬天收的", today);
  assert.deepEqual(
    [
      winter.range?.from,
      winter.range?.to.getMonth(),
      winter.range?.to.getDate(),
    ],
    [new Date(2025, 11, 1), 1, 28],
    "去年冬天＝去年 12 月到今年 2 月底"
  );

  const month = parseTimeCue("2024年12月 视频", today);
  assert.equal(month.range?.label, "2024 年 12 月");
  assert.equal(month.rest, "视频");

  assert.equal(
    parseTimeCue("视频 字幕", today).range,
    null,
    "没说时间就不加条件"
  );
  const future = parseTimeCue("今年 12 月", new Date(2026, 11, 1));
  assert.ok(
    (future.range?.to.getTime() ?? 0) <=
      new Date(2026, 11, 1, 23, 59, 59, 999).getTime(),
    "范围不伸到明天以后"
  );
});

test("时间说法后面跟个「的」：只按时间筛，「的」不当搜索词、不划荧光笔", () => {
  const searchFor = createSearcher(library().items);
  for (const text of ["上个月的", "去年冬天的", "去年12月的", "3月份的"]) {
    const { range, rest } = parseTimeCue(text, today);
    assert.ok(range, `「${text}」应该认出时间`);
    assert.deepEqual(parseTerms(rest), [], `「${text}」剩下的不该有搜索词`);
    assert.equal(searchFor(rest), null, `「${text}」不该按文字筛`);
  }
  assert.deepEqual(parseTerms("的"), [], "单打一个虚字不搜");
  assert.deepEqual(
    parseTerms("图"),
    [{ type: "cjk", text: "图" }],
    "单打一个实字照样能搜"
  );
});

test("预览栏的标签并成一组：用途在前、技术在后，大小写不同的重名只留一个", () => {
  assert.deepEqual(
    previewTags({
      utags: ["剪视频", "FFmpeg", "转格式"],
      ttags: ["ffmpeg", "Python", "转格式"],
    }),
    ["剪视频", "FFmpeg", "转格式", "Python"]
  );
  assert.deepEqual(previewTags({ utags: [], ttags: ["Rust"] }), ["Rust"]);
  assert.deepEqual(previewTags({}), []);
});

test("时间轴上拖出来的范围：从哪个月到哪个月，反着拖也一样", () => {
  const a = rangeFromMonths(2026 * 12 + 2, 2026 * 12 + 4);
  const b = rangeFromMonths(2026 * 12 + 4, 2026 * 12 + 2);
  assert.equal(a.label, "2026 年 3 – 5 月");
  assert.equal(b.label, a.label);
});

/** 墙的尺寸全来自设计令牌：直接读生成好的 tokens.css，令牌一改这里跟着算 */
function tokens(): (name: string) => number {
  const css = readFileSync(
    new URL("../public/tokens.css", import.meta.url),
    "utf8"
  );
  return (name) => {
    const value = new RegExp(`--${name}:\\s*([\\d.]+)px`, "u").exec(css)?.[1];
    assert.ok(value, `tokens.css 里没有 --${name}`);
    return Number(value);
  };
}

function perRow(width: number, count: number) {
  const px = tokens();
  const tiers = readTiers((name: string) => px(`components-wall-${name}`));
  const pad = px(
    width >= 1280
      ? "components-paper-page-pad-wide"
      : "components-paper-page-pad-mid"
  );
  const items = Array.from({ length: count }, (_, id) => ({ id }));
  const { boxes } = computeLayout({
    width,
    pad,
    mobile: false,
    groups: [{ key: "all", items, tier: tierFor(count, false) }],
    tiers,
  });
  const first = boxes.get(0);
  assert.ok(first);
  const row = [...boxes.values()].filter((box) => box.y === first.y);
  return { columns: row.length, width: first.w };
}

test("封面墙：1440 宽一排 4 个、1920 宽一排 5 个，每块不小于约 300", () => {
  const wide = perRow(1440, 300);
  assert.equal(wide.columns, 4);
  assert.ok(wide.width >= 296, `1440 宽一块 ${wide.width}`);
  const wider = perRow(1920, 300);
  assert.equal(wider.columns, 5);
  assert.ok(wider.width >= 296, `1920 宽一块 ${wider.width}`);
});

test("候选越少块越大：几十个时一排 3 个，十来个时一排 2 个，只剩一个时横着放", () => {
  assert.equal(tierFor(300, false), "s");
  assert.equal(tierFor(30, false), "m");
  assert.equal(tierFor(8, false), "l");
  assert.equal(tierFor(1, false), "x");
  assert.ok(perRow(1440, 30).columns < perRow(1440, 300).columns);
  assert.ok(perRow(1440, 8).width >= perRow(1440, 30).width);
});

test("手机上「刚带回来的」下面接按月排的墙时，月份字和上一行之间空得开", () => {
  const px = tokens();
  const tiers = readTiers((name: string) => px(`components-wall-${name}`));
  const date = new Date(2026, 11, 1);
  const { boxes, labels } = computeLayout({
    width: 390,
    pad: 16,
    mobile: true,
    groups: [
      {
        key: "new",
        items: [{ id: -1 }],
        tier: "r",
        heading: "刚带回来的 1 个",
      },
      {
        key: "main",
        items: [{ id: 1, month: 1, date }],
        tier: "s",
        monthLabels: true,
      },
    ],
    tiers,
  });
  const last = boxes.get(-1);
  assert.ok(last && labels[0]);
  assert.ok(labels[0].y - (last.y + last.h) >= 16);
});

test("首页的样式和脚本用到的设计令牌都存在（改了令牌名，这里会拦下）", () => {
  const read = (path: string) =>
    readFileSync(new URL(`../public/${path}`, import.meta.url), "utf8");
  const list = (folder: string, extension: string) =>
    readdirSync(new URL(`../public/${folder}/`, import.meta.url))
      .filter((name) => name.endsWith(extension))
      .map((name) => `${folder}/${name}`);
  const defined = new Set(
    [...read("tokens.css").matchAll(/(--[a-z0-9-]+):/gu)].map((m) => m[1])
  );
  const sources = new Map<string, string>([
    ["paper.css", read("paper.css")],
    ["sync.css", read("sync.css")],
    ["login.css", read("login.css")],
    ["constellation.css", read("constellation.css")],
  ]);
  // 首页的样式和脚本一个不落都查：拆出新文件也自动算进来
  for (const file of [...list("styles/home", ".css"), ...list("home", ".js")])
    sources.set(file, read(file));
  // 各文件自己声明的变量（页面留白、分类色调这类）和墙的脚本按块设的也算有
  for (const text of sources.values()) {
    for (const match of text.matchAll(
      /(--[a-z0-9-]+)\s*:|setProperty\("(--[a-z0-9-]+)"/gu
    )) {
      defined.add(match[1] ?? match[2]);
    }
  }
  const missing: string[] = [];
  for (const [file, text] of sources) {
    const used = [
      // 带默认值的 var(--x, …) 不算：没有也有兜底
      ...[...text.matchAll(/var\((--[a-z0-9-]+)\)/gu)].map((m) => m[1]),
      ...[...text.matchAll(/"(--[a-z0-9]+(?:-[a-z0-9]+)+)"/gu)].map(
        (m) => m[1]
      ),
      ...[...text.matchAll(/px\("([a-z0-9-]+)"\)/gu)].map(
        (m) => `--components-wall-${m[1]}`
      ),
    ];
    for (const name of used) {
      if (name && !defined.has(name)) missing.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("时间点按看的人本地时间写成哪一天：晚上点的星不会写成第二天", () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    // 美西 12 月 9 日晚上，世界时已经是 10 日
    assert.equal(dayLabel("2026-12-10T04:09:00.000Z"), "2026.12.09");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
