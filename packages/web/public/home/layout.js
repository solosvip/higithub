// 排版引擎：给定墙的宽度和要显示的几组项目，算出每一块的位置和大小。
// 纯计算，不碰页面（尺寸由调用方从设计令牌读好传进来）。所有坐标都是整数像素，封面严格 2:1。
// 大小跟着候选数量走：平时一排四个左右（看着不累），候选少了就更大、带更多说明。

/**
 * 每一档的尺寸来自设计令牌（DESIGN.md → components.wall.*），由调用方读好传进来：
 * readTiers(px) 里的 px(名字) 返回那个令牌的像素数。
 *   s 平时：封面 + 名字 + 一句话用途。1440 宽一排 4 个
 *   m 候选少了：更大，多一行「分类 · 语言 · 日期」或「对上了哪里」。1440 宽一排 3 个
 *   l 只剩十来个：同样的宽度，再多三行摘要
 *   手机：s 两列、r 一行一个（左边小封面）、l 一列
 */
export function readTiers(px) {
  return {
    top: px("top"),
    headingSpace: px("heading-space"),
    groupGap: px("group-gap"),
    labelOffset: px("label-offset"),
    xCoverMax: px("x-cover-max"),
    xWidthMax: px("x-width-max"),
    twoColumnMin: px("two-column-min"),
    desktop: {
      s: {
        min: px("s-min"),
        gapX: px("s-gap-x"),
        gapY: px("s-gap-y"),
        text: px("s-text"),
        text2: px("s-text2"),
        wide: px("s-wide"),
      },
      m: {
        min: px("m-min"),
        gapX: px("m-gap-x"),
        gapY: px("m-gap-y"),
        text: px("m-text"),
      },
      l: {
        min: px("l-min"),
        gapX: px("l-gap-x"),
        gapY: px("l-gap-y"),
        text: px("l-text"),
      },
    },
    mobile: {
      s: {
        cols: 2,
        gapX: px("phone-gap-x"),
        gapY: px("phone-gap-y"),
        text: px("phone-text"),
      },
      r: {
        gapY: px("row-gap-y"),
        cover: px("row-cover"),
        height: px("row-height"),
      },
      l: {
        cols: 1,
        gapX: 0,
        gapY: px("phone-large-gap-y"),
        text: px("l-text"),
      },
    },
  };
}

/** 候选有多少个 → 用哪一档 */
export function tierFor(count, mobile) {
  if (mobile) return count > 24 ? "s" : count > 6 ? "r" : "l";
  if (count === 1) return "x";
  return count > 48 ? "s" : count > 12 ? "m" : "l";
}

const even = (n) => n - (n % 2);

/**
 * 传入：width 墙的总宽度；pad 左右留白；
 *   groups 每组 { key, items, tier, heading, collapsible, collapsed, action, note, monthLabels }。
 * 返回：{ boxes（收藏 id → { x, y, w, h, cover, tier }）, labels, headings, height, order }
 */
export function computeLayout({ width, pad, mobile, groups, tiers }) {
  const TIERS = tiers.desktop;
  const MOBILE = tiers.mobile;
  const inner = width - pad * 2;
  const boxes = new Map();
  const labels = [];
  const headings = [];
  const order = [];
  let y = tiers.top;

  for (const [index, group] of groups.entries()) {
    if (group.heading) {
      headings.push({
        key: group.key,
        y: y + 6,
        text: group.heading,
        collapsed: Boolean(group.collapsed),
        collapsible: Boolean(group.collapsible),
        action: group.action ?? "",
        note: group.note ?? "",
      });
      y += tiers.headingSpace;
      if (group.collapsed) continue;
    }
    const { items } = group;
    if (!items.length) continue;
    // 宽屏上旁边开着预览栏时墙会变窄：这一档排不下两列，就换小一档
    let tier = group.tier;
    if (!mobile) {
      const fits = (name) =>
        Math.floor(
          (inner + TIERS[name].gapX) / (TIERS[name].min + TIERS[name].gapX)
        ) >= 2;
      if (tier === "l" && !fits("l")) tier = "m";
      if (tier === "m" && !fits("m")) tier = "s";
    }

    if (tier === "x") {
      // 只剩一个：横着放，封面在左，文字在右
      const cover = even(Math.min(tiers.xCoverMax, Math.floor(inner * 0.46)));
      const item = items[0];
      boxes.set(item.id, {
        x: pad,
        y,
        w: Math.min(inner, tiers.xWidthMax),
        h: cover / 2,
        cover: cover / 2,
        coverW: cover,
        tier,
      });
      order.push(item.id);
      y += cover / 2 + tiers.groupGap;
      continue;
    }

    if (tier === "r") {
      const spec = MOBILE.r;
      for (const item of items) {
        boxes.set(item.id, {
          x: pad,
          y,
          w: inner,
          h: spec.height,
          cover: spec.height,
          coverW: spec.cover,
          tier,
        });
        order.push(item.id);
        y += spec.height + spec.gapY;
      }
      // 下面接着按月排的墙时空够一个组距，月份字才不会贴着上一行
      y += groups[index + 1]?.monthLabels ? tiers.groupGap - spec.gapY : 8;
      continue;
    }

    const spec = mobile ? MOBILE[tier] : TIERS[tier];
    let cols = mobile
      ? spec.cols
      : Math.max(1, Math.floor((inner + spec.gapX) / (spec.min + spec.gapX)));
    // 墙很窄（比如旁边开着预览栏）时也至少排两列，不让一块撑满整行
    if (!mobile && cols < 2 && inner >= tiers.twoColumnMin) cols = 2;
    const tileW = even(Math.floor((inner - (cols - 1) * spec.gapX) / cols));
    // 块宽取偶数后剩下的几个像素摊进列间距里，这样墙的左右两边都和输入框、时间轴严格对齐
    const spare = inner - (tileW * cols + (cols - 1) * spec.gapX);
    const columns = [];
    for (let col = 0, x = pad; col < cols; col += 1) {
      columns.push(x);
      const extra =
        cols > 1
          ? Math.floor(spare / (cols - 1)) + (col < spare % (cols - 1) ? 1 : 0)
          : 0;
      x += tileW + spec.gapX + extra;
    }
    const cover = tileW / 2;
    // 一句话用途留几行：手机两列和窄块留两行，其余一行
    const lines = mobile
      ? tier === "s"
        ? 2
        : 1
      : spec.text2 && tileW < spec.wide
        ? 2
        : 1;
    const tileH = cover + (lines === 2 && spec.text2 ? spec.text2 : spec.text);
    let lastMonth = null;
    let lastYear = null;
    items.forEach((item, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = columns[col];
      const top = y + row * (tileH + spec.gapY);
      boxes.set(item.id, {
        x,
        y: top,
        w: tileW,
        h: tileH,
        cover,
        coverW: tileW,
        tier,
        lines,
      });
      order.push(item.id);
      if (group.monthLabels && item.month !== lastMonth) {
        const year = item.date.getFullYear();
        labels.push({
          id: item.month,
          x,
          y: top - tiers.labelOffset,
          text:
            year !== lastYear
              ? `${year} 年 ${item.date.getMonth() + 1} 月`
              : `${item.date.getMonth() + 1} 月`,
          strong: year !== lastYear,
        });
        lastMonth = item.month;
        lastYear = year;
      }
    });
    const rows = Math.ceil(items.length / cols);
    y += rows * tileH + (rows - 1) * spec.gapY + tiers.groupGap;
  }

  return { boxes, labels, headings, order, height: y + tiers.groupGap };
}
