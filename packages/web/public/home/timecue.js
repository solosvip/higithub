// 从一句话里认出「大概什么时候」：上个月、去年冬天、最近三个月、2024 年 12 月……
// 认出来的那几个字会从搜索词里拿掉，变成一个时间范围。只认一处时间说法。
// 对外：parseTimeCue(text, today) → { range, rest }，rangeFromMonths()、rangeLabel()

const DAY = 86400000;
const NUM = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  十一: 11,
  十二: 12,
  半: 0.5,
  几: 3,
};
const N = "(\\d+|十[一二]?|[一二两三四五六七八九半几])";

const num = (raw) => (raw in NUM ? NUM[raw] : Number(raw));
const startOfDay = (date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());
const endOfDay = (date) =>
  new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    23,
    59,
    59,
    999
  );
const monthRange = (year, month) => ({
  from: new Date(year, month, 1),
  to: endOfDay(new Date(year, month + 1, 0)),
});
const yearRange = (year) => ({
  from: new Date(year, 0, 1),
  to: endOfDay(new Date(year, 11, 31)),
});
const daysBack = (today, days) => ({
  from: startOfDay(new Date(today.getTime() - days * DAY)),
  to: endOfDay(today),
});
const yearOf = (word, today) =>
  today.getFullYear() - { 今年: 0, 去年: 1, 前年: 2 }[word];

const SEASON = { 春: [2, 4], 夏: [5, 7], 秋: [8, 10], 冬: [11, 13] };
function seasonRange(year, season) {
  const [a, b] = SEASON[season];
  return { from: new Date(year, a, 1), to: endOfDay(new Date(year, b + 1, 0)) };
}

/** 每条规则：正则 + 怎么算出范围。排在前面的优先。 */
const rules = [
  [
    new RegExp(`(\\d{4})\\s*年\\s*(\\d{1,2})\\s*月份?`),
    (m) => monthRange(Number(m[1]), Number(m[2]) - 1),
  ],
  [
    new RegExp(`(今年|去年|前年)\\s*${N}\\s*月份?`),
    (m, today) => monthRange(yearOf(m[1], today), num(m[2]) - 1),
  ],
  [
    /(今年|去年|前年)\s*([春夏秋冬])[天季]/,
    (m, today) => seasonRange(yearOf(m[1], today), m[2]),
  ],
  [
    /(今年|去年|前年)\s*上半年/,
    (m, today) => ({
      from: new Date(yearOf(m[1], today), 0, 1),
      to: endOfDay(new Date(yearOf(m[1], today), 5, 30)),
    }),
  ],
  [
    /(今年|去年|前年)\s*下半年/,
    (m, today) => ({
      from: new Date(yearOf(m[1], today), 6, 1),
      to: endOfDay(new Date(yearOf(m[1], today), 11, 31)),
    }),
  ],
  [
    /(今年|去年|前年)\s*年初/,
    (m, today) => ({
      from: new Date(yearOf(m[1], today), 0, 1),
      to: endOfDay(new Date(yearOf(m[1], today), 2, 31)),
    }),
  ],
  [
    /(今年|去年|前年)\s*年底/,
    (m, today) => ({
      from: new Date(yearOf(m[1], today), 9, 1),
      to: endOfDay(new Date(yearOf(m[1], today), 11, 31)),
    }),
  ],
  [/(\d{4})\s*年/, (m) => yearRange(Number(m[1]))],
  [/今年|去年|前年/, (m, today) => yearRange(yearOf(m[0], today))],
  [
    /上上个?月/,
    (m, today) => monthRange(today.getFullYear(), today.getMonth() - 2),
  ],
  [
    /上个?月/,
    (m, today) => monthRange(today.getFullYear(), today.getMonth() - 1),
  ],
  [
    /这个?月|本月/,
    (m, today) => monthRange(today.getFullYear(), today.getMonth()),
  ],
  [/上上(周|星期|礼拜)/, (m, today) => weekRange(today, -2)],
  [/上(周|个?星期|个?礼拜)/, (m, today) => weekRange(today, -1)],
  [/(这|本)(周|个?星期|个?礼拜)/, (m, today) => weekRange(today, 0)],
  [/今天/, (m, today) => daysBack(today, 0)],
  [
    /昨天/,
    (m, today) => ({
      from: startOfDay(new Date(today.getTime() - DAY)),
      to: endOfDay(new Date(today.getTime() - DAY)),
    }),
  ],
  [
    /前天/,
    (m, today) => ({
      from: startOfDay(new Date(today.getTime() - 2 * DAY)),
      to: endOfDay(new Date(today.getTime() - 2 * DAY)),
    }),
  ],
  [
    new RegExp(`(?:最近|近|过去|这)\\s*${N}\\s*(天|周|个?星期|个?月|年)`),
    (m, today) => daysBack(today, Math.round(num(m[1]) * unitDays(m[2]))),
  ],
  [
    new RegExp(`${N}\\s*(天|周|个?星期|个?月|年)\\s*(?:之前|以前|前)`),
    (m, today) => around(today, num(m[1]) * unitDays(m[2])),
  ],
  [/前几天|这几天|最近几天|这两天|前两天/, (m, today) => daysBack(today, 7)],
  [
    /前段时间|前阵子|前一阵子?/,
    (m, today) => ({
      from: startOfDay(new Date(today.getTime() - 120 * DAY)),
      to: endOfDay(new Date(today.getTime() - 14 * DAY)),
    }),
  ],
  [
    /很久以前|很早以前|好久以前|最早/,
    (m, today) => ({
      from: new Date(2008, 0, 1),
      to: endOfDay(new Date(today.getTime() - 540 * DAY)),
    }),
  ],
  [/最近|近期|近来|不久前|刚刚|刚才/, (m, today) => daysBack(today, 30)],
  [
    new RegExp(`${N}\\s*月份?`),
    (m, today) => recentMonth(today, num(m[1]) - 1),
  ],
  [/([春夏秋冬])[天季]/, (m, today) => recentSeason(today, m[1])],
];

function unitDays(unit) {
  if (unit.includes("天")) return 1;
  if (unit.includes("周") || unit.includes("星期")) return 7;
  if (unit.includes("月")) return 30.4;
  return 365;
}

function weekRange(today, offset) {
  const day = (today.getDay() + 6) % 7; // 周一是一周的开始
  const monday = startOfDay(
    new Date(today.getTime() - day * DAY + offset * 7 * DAY)
  );
  return { from: monday, to: endOfDay(new Date(monday.getTime() + 6 * DAY)) };
}

/** 「三个月前」：以那一天为中心，前后各放宽三分之一 */
function around(today, days) {
  const slack = Math.max(4, days / 3);
  return {
    from: startOfDay(new Date(today.getTime() - (days + slack) * DAY)),
    to: endOfDay(new Date(today.getTime() - Math.max(0, days - slack) * DAY)),
  };
}

/** 只说「11 月」：取最近的、不在未来的那个 11 月 */
function recentMonth(today, month) {
  if (!Number.isInteger(month) || month < 0 || month > 11) return null;
  const year =
    month <= today.getMonth() ? today.getFullYear() : today.getFullYear() - 1;
  return monthRange(year, month);
}

function recentSeason(today, season) {
  const range = seasonRange(today.getFullYear(), season);
  return range.from > today
    ? seasonRange(today.getFullYear() - 1, season)
    : range;
}

const pad2 = (n) => String(n).padStart(2, "0");

/** 把一个范围说成人话 */
export function rangeLabel(range) {
  const { from, to } = range;
  const sameMonth =
    from.getFullYear() === to.getFullYear() &&
    from.getMonth() === to.getMonth();
  const fullMonths =
    from.getDate() === 1 &&
    to.getDate() === new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate();
  if (fullMonths && sameMonth)
    return `${from.getFullYear()} 年 ${from.getMonth() + 1} 月`;
  if (
    fullMonths &&
    from.getMonth() === 0 &&
    to.getMonth() === 11 &&
    from.getFullYear() === to.getFullYear()
  )
    return `${from.getFullYear()} 年`;
  if (fullMonths) {
    return from.getFullYear() === to.getFullYear()
      ? `${from.getFullYear()} 年 ${from.getMonth() + 1} – ${to.getMonth() + 1} 月`
      : `${from.getFullYear()}.${pad2(from.getMonth() + 1)} – ${to.getFullYear()}.${pad2(to.getMonth() + 1)}`;
  }
  if (from.toDateString() === to.toDateString())
    return `${from.getMonth() + 1} 月 ${from.getDate()} 日`;
  return `${from.getMonth() + 1} 月 ${from.getDate()} 日 – ${to.getMonth() + 1} 月 ${to.getDate()} 日`;
}

/** 时间轴上拖出来的范围：从第几个月到第几个月（月份序号 = 年×12+月） */
export function rangeFromMonths(a, b) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const range = {
    from: new Date(Math.floor(lo / 12), lo % 12, 1),
    to: endOfDay(new Date(Math.floor(hi / 12), (hi % 12) + 1, 0)),
  };
  return { ...range, label: rangeLabel(range), said: "", source: "brush" };
}

export function parseTimeCue(text, today) {
  for (const [pattern, toRange] of rules) {
    const match = pattern.exec(text);
    if (!match) continue;
    const range = toRange(match, today);
    if (!range || Number.isNaN(range.from.getTime())) continue;
    if (range.to > endOfDay(today)) range.to = endOfDay(today);
    if (range.from > range.to) continue;
    const rest = (
      text.slice(0, match.index) +
      " " +
      text.slice(match.index + match[0].length)
    )
      .replace(/\s+/g, " ")
      .trim();
    return {
      range: {
        ...range,
        label: rangeLabel(range),
        said: match[0].trim(),
        source: "typed",
      },
      rest,
    };
  }
  return { range: null, rest: text };
}
