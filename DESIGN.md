---
version: alpha
name: Cal.com-design-analysis
description: A clean, calendar-software-first interface anchored on white canvas with black primary CTAs and custom Cal Sans display typography. The system reads as friendly modern SaaS — generous whitespace, soft-rounded cards (~12px), product UI fragments shown directly inside cards, and a dark navy footer that visually closes long-scroll pages. Brand voltage comes from the Cal Sans display headline (a custom geometric face) and from product UI artifacts shown in-card rather than from accent colors.

colors:
  primary: "#111111"
  primary-active: "#242424"
  primary-disabled: "#e5e7eb"
  ink: "#111111"
  body: "#374151"
  muted: "#6b7280"
  muted-soft: "#898989"
  hairline: "#e5e7eb"
  hairline-soft: "#f3f4f6"
  canvas: "#ffffff"
  surface-soft: "#f8f9fa"
  surface-card: "#f5f5f5"
  surface-strong: "#e5e7eb"
  surface-dark: "#101010"
  surface-dark-elevated: "#1a1a1a"
  on-primary: "#ffffff"
  on-dark: "#ffffff"
  on-dark-soft: "#a1a1aa"
  brand-accent: "#3b82f6"
  success: "#10b981"
  warning: "#f59e0b"
  error: "#ef4444"
  badge-orange: "#fb923c"
  badge-pink: "#ec4899"
  badge-violet: "#8b5cf6"
  badge-emerald: "#34d399"
  lang-javascript: "#f1e05a"
  lang-typescript: "#3178c6"
  lang-python: "#3572a5"
  lang-java: "#b07219"
  lang-go: "#00add8"
  lang-rust: "#dea584"
  lang-c: "#555555"
  lang-cpp: "#f34b7d"
  lang-csharp: "#178600"
  lang-ruby: "#701516"
  lang-php: "#4f5d95"
  lang-swift: "#f05138"
  lang-kotlin: "#a97bff"
  lang-shell: "#89e051"
  lang-html: "#e34c26"
  lang-css: "#663399"
  lang-vue: "#41b883"
  lang-markdown: "#083fa1"
  category-violet: "#7c3aed"
  category-blue: "#2563eb"
  category-pink: "#db2777"
  category-orange: "#c2410c"
  category-cyan: "#0e7490"
  category-emerald: "#047857"
  category-slate: "#475569"
  category-red: "#dc2626"
  category-amber: "#b45309"
  category-indigo: "#4f46e5"
  category-teal: "#0f766e"
  category-gray: "#6b7280"
  # 纸、墨、荧光笔：首页「找」和登录页的配色（见正文「纸、墨、荧光笔」一节）
  paper: "#f6f5f2"
  paper-raised: "#ffffff"
  paper-frost: "rgba(246, 245, 242, 0.84)"
  paper-glass: "rgba(255, 255, 255, 0.88)"
  ink-1: "#18160f"
  ink-2: "#4a473f"
  ink-3: "#66635b"
  ink-ghost: "#85827a"
  ink-faint: "#a8a59c"
  ink-pressed: "#34312a"
  on-ink: "#ffffff"
  on-ink-soft: "rgba(255, 255, 255, 0.76)"
  on-ink-key: "rgba(255, 255, 255, 0.82)"
  on-ink-fill: "rgba(255, 255, 255, 0.16)"
  on-ink-fill-strong: "rgba(255, 255, 255, 0.28)"
  fill-1: "rgba(24, 22, 15, 0.045)"
  fill-2: "rgba(24, 22, 15, 0.075)"
  fill-3: "rgba(24, 22, 15, 0.12)"
  line-1: "rgba(24, 22, 15, 0.08)"
  line-2: "rgba(24, 22, 15, 0.13)"
  line-3: "rgba(24, 22, 15, 0.26)"
  cover-edge: "rgba(24, 22, 15, 0.09)"
  cover-edge-strong: "rgba(24, 22, 15, 0.16)"
  cover-tint: "#ebe9e4"
  bar: "rgba(24, 22, 15, 0.22)"
  bar-quiet: "rgba(24, 22, 15, 0.11)"
  bar-hover: "rgba(24, 22, 15, 0.42)"
  star: "#efb11d"
  marker: "rgba(255, 213, 46, 0.52)"
  marker-soft: "rgba(255, 213, 46, 0.24)"
  marker-wash: "rgba(245, 190, 20, 0.22)"
  marker-wash-strong: "rgba(245, 190, 20, 0.34)"
  marker-line: "rgba(196, 142, 0, 0.5)"
  marker-ink: "#7a5200"
  danger-ink: "#c62828"
  # 危险按钮按下时更深一点；出错提示的淡红底
  danger-ink-strong: "#a81f1f"
  danger-wash: "rgba(198, 40, 40, 0.07)"
  # 「通了」「校验通过」「跑完了」的绿：只点在圆点和勾上
  ok-ink: "#15803d"
  # 手机上整屏编辑页后面压暗的那一层
  ink-shade: "rgba(24, 22, 15, 0.36)"
  mask: "#000000"
  mask-half: "rgba(0, 0, 0, 0.5)"
  mask-faint: "rgba(0, 0, 0, 0.4)"

typography:
  display-xl:
    fontFamily: "Cal Sans, Inter, sans-serif"
    fontSize: 64px
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: -2px
  display-lg:
    fontFamily: "Cal Sans, Inter, sans-serif"
    fontSize: 48px
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: -1.5px
  display-md:
    fontFamily: "Cal Sans, Inter, sans-serif"
    fontSize: 36px
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: -1px
  display-sm:
    fontFamily: "Cal Sans, Inter, sans-serif"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.5px
  title-lg:
    fontFamily: "Inter, sans-serif"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: -0.3px
  title-md:
    fontFamily: "Inter, sans-serif"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: 0
  title-sm:
    fontFamily: "Inter, sans-serif"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: 0
  body-md:
    fontFamily: "Inter, sans-serif"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0
  body-sm:
    fontFamily: "Inter, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0
  caption:
    fontFamily: "Inter, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0
  code:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0
  button:
    fontFamily: "Inter, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1
    letterSpacing: 0
  nav-link:
    fontFamily: "Inter, sans-serif"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0
  # 纸墨这一套的字体和字号阶梯
  paper-family:
    ui: '"Geist", -apple-system, BlinkMacSystemFont, "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Noto Sans CJK SC", sans-serif'
    mono: '"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace'
    serif: '"Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "STSong", serif'
  paper-size:
    xxs: 11px
    xs: 12px
    sm: 13px
    base: 14px
    md: 15px
    lg: 16px
    xl: 17px
    xxl: 18px
    title: 20px
    display-sm: 24px
    display-md: 28px
    display: 30px
    hero-min: 44px
    hero-max: 92px
    hero-fluid: 6.4vw

rounded:
  xs: 4px
  sm: 6px
  md: 8px
  lg: 12px
  xl: 16px
  pill: 9999px
  full: 9999px
  paper-xs: 2px
  paper-sm: 6px
  paper-md: 10px
  paper-lg: 14px
  paper-xl: 20px
  paper-cover: 12px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px
  section: 96px
  # 纸墨这一套的间距阶梯：uN = N × 4 像素（同 Tailwind 的步长），也用于控件高度和行高
  u0-25: 1px
  u0-375: 1.5px
  u0-5: 2px
  u0-625: 2.5px
  u0-75: 3px
  u0-875: 3.5px
  u1: 4px
  u1-125: 4.5px
  u1-25: 5px
  u1-375: 5.5px
  u1-5: 6px
  u1-75: 7px
  u2: 8px
  u2-25: 9px
  u2-5: 10px
  u2-75: 11px
  u3: 12px
  u3-25: 13px
  u3-5: 14px
  u3-75: 15px
  u4: 16px
  u4-25: 17px
  u4-5: 18px
  u4-75: 19px
  u5: 20px
  u5-25: 21px
  u5-5: 22px
  u6: 24px
  u6-5: 26px
  u7: 28px
  u7-5: 30px
  u8: 32px
  u8-5: 34px
  u9: 36px
  u9-5: 38px
  u10: 40px
  u10-5: 42px
  u11: 44px
  u12: 48px
  u13: 52px
  u14: 56px
  u15: 60px
  u16: 64px
  u18: 72px
  u19: 76px
  u22: 88px
  u23: 92px
  u24: 96px
  u25: 100px
  u28: 112px
  u30: 120px
  # 更大的尺寸（设置页的列宽、右栏和浮层宽度、文字栏宽）也按同一个 4 像素步长取
  u33: 132px
  u35: 140px
  u40: 160px
  u44: 176px
  u49: 196px
  u54: 216px
  u55: 220px
  u58: 232px
  u60: 240px
  u66: 264px
  u70: 280px
  u75: 300px
  u80: 320px
  u81: 324px
  u85: 340px
  u90: 360px
  u95: 380px
  u100: 400px
  u105: 420px
  u110: 440px
  u132: 528px
  u140: 560px
  u170: 680px
  u250: 1000px

shadows:
  none: "none"
  subtle: "0 1px 2px rgba(0, 0, 0, 0.05)"
  elevated: "0 4px 12px rgba(0, 0, 0, 0.08)"
  paper-raised: "0 1px 2px rgba(24, 22, 15, 0.07), 0 0 0 1px rgba(24, 22, 15, 0.08)"
  paper-raised-hover: "0 1px 2px rgba(24, 22, 15, 0.07), 0 0 0 1px rgba(24, 22, 15, 0.26)"
  paper-cover: "0 1px 2px rgba(24, 22, 15, 0.05), 0 8px 20px -12px rgba(24, 22, 15, 0.16)"
  paper-cover-up: "0 2px 4px rgba(24, 22, 15, 0.06), 0 24px 40px -18px rgba(24, 22, 15, 0.3)"
  paper-hero: "0 1px 2px rgba(24, 22, 15, 0.06), 0 16px 32px -16px rgba(24, 22, 15, 0.22)"
  paper-sky: "0 1px 2px rgba(24, 22, 15, 0.05), 0 14px 30px -16px rgba(24, 22, 15, 0.2)"
  paper-pop: "0 0 0 1px rgba(24, 22, 15, 0.08), 0 24px 56px -12px rgba(24, 22, 15, 0.22), 0 4px 12px rgba(24, 22, 15, 0.06)"
  paper-button: "inset 0 0 0 1px rgba(24, 22, 15, 0.13), 0 1px 2px rgba(24, 22, 15, 0.05)"
  paper-button-hover: "inset 0 0 0 1px rgba(24, 22, 15, 0.26), 0 1px 2px rgba(24, 22, 15, 0.05)"
  paper-knob: "0 1px 2px rgba(24, 22, 15, 0.2)"
  paper-arrow: "0 1px 3px rgba(24, 22, 15, 0.1), 0 0 0 1px rgba(24, 22, 15, 0.13)"
  paper-arrow-hover: "0 1px 3px rgba(24, 22, 15, 0.1), 0 0 0 1px rgba(24, 22, 15, 0.26)"
  paper-tip: "0 6px 14px -6px rgba(24, 22, 15, 0.35)"
  paper-hints: "0 0 0 1px rgba(24, 22, 15, 0.08), 0 14px 32px -10px rgba(24, 22, 15, 0.24), 0 2px 6px rgba(24, 22, 15, 0.05)"
  paper-toast: "0 16px 36px -10px rgba(24, 22, 15, 0.45)"
  paper-dock: "-1px 0 0 rgba(24, 22, 15, 0.08), -24px 0 48px -28px rgba(24, 22, 15, 0.16)"
  paper-cover-edge: "inset 0 0 0 1px rgba(24, 22, 15, 0.09)"
  paper-cover-edge-strong: "inset 0 0 0 1px rgba(24, 22, 15, 0.16)"
  paper-thumb-edge: "0 0 0 1px rgba(24, 22, 15, 0.09)"
  paper-ring: "0 0 0 1px rgba(24, 22, 15, 0.13)"
  paper-ring-hover: "0 0 0 1px rgba(24, 22, 15, 0.26), 0 0 0 4px rgba(24, 22, 15, 0.075)"
  paper-inset-line: "inset 0 0 0 1px rgba(24, 22, 15, 0.08)"
  paper-avatar-ring: "0 0 0 2px #ffffff, 0 1px 4px rgba(24, 22, 15, 0.28)"
  # 设置页：一页到底时就地展开的编辑块；选中的那一格（墨色一圈，四边一样）
  paper-inline: "0 1px 2px rgba(24, 22, 15, 0.07), 0 0 0 1px rgba(24, 22, 15, 0.08), 0 16px 36px -22px rgba(24, 22, 15, 0.22)"
  paper-selected: "inset 0 0 0 1.5px #18160f, 0 1px 2px rgba(24, 22, 15, 0.06)"

components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 12px 20px
    height: 40px
  button-primary-active:
    backgroundColor: "{colors.primary-active}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
  button-primary-disabled:
    backgroundColor: "{colors.primary-disabled}"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
  button-secondary:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 12px 20px
    height: 40px
  button-icon-circular:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    size: 36px
  button-quiet:
    backgroundColor: transparent
    textColor: "{colors.body}"
    typography: "{typography.nav-link}"
    rounded: "{rounded.sm}"
    padding: 6px 10px
    height: 36px
  icon-button-inline:
    backgroundColor: transparent
    textColor: "{colors.muted}"
    rounded: "{rounded.full}"
    size: 20px
  button-text-link:
    backgroundColor: transparent
    textColor: "{colors.ink}"
    typography: "{typography.button}"
  text-link:
    backgroundColor: transparent
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
  top-nav:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.nav-link}"
    height: 64px
  nav-pill-group:
    backgroundColor: "{colors.surface-soft}"
    textColor: "{colors.ink}"
    typography: "{typography.nav-link}"
    rounded: "{rounded.pill}"
    padding: 6px
  hero-band:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.display-xl}"
    padding: 96px
  hero-app-mockup-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
  feature-card:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink}"
    typography: "{typography.title-md}"
    rounded: "{rounded.lg}"
    padding: 32px
  feature-icon-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.title-sm}"
    rounded: "{rounded.lg}"
    padding: 24px
  product-mockup-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: 24px
  testimonial-card:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    padding: 24px
  pricing-tier-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.title-lg}"
    rounded: "{rounded.lg}"
    padding: 32px
  pricing-tier-card-featured:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-dark}"
    typography: "{typography.title-lg}"
    rounded: "{rounded.lg}"
    padding: 32px
  text-input:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    padding: 10px 14px
    height: 40px
  text-input-focused:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
  workspace-shell:
    backgroundColor: "{colors.canvas}"
    maxWidth: 100%
    padding: 24px
  category-sidebar:
    backgroundColor: "{colors.surface-soft}"
    textColor: "{colors.ink}"
    width: 240px
    rounded: "{rounded.lg}"
    padding: 16px
  sidebar-item:
    backgroundColor: transparent
    textColor: "{colors.muted}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    padding: 6px 8px
    height: 32px
    indentStep: 12px
  category-icon:
    size: 20px
    iconSize: 14px
    largeSize: 32px
    largeIconSize: 18px
    rounded: "{rounded.sm}"
    tintStrength: 12%
  category-swatch:
    size: 28px
    rounded: "{rounded.full}"
    selectedRing: 2px
  tree-toggle:
    backgroundColor: transparent
    textColor: "{colors.muted-soft}"
    rounded: "{rounded.xs}"
    size: 16px
    iconSize: 12px
  sidebar-item-active:
    backgroundColor: "{colors.surface-strong}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    tintStrength: 10%
  toolbar:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: 40px
    gap: 8px
  repository-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: 16px
    minWidth: 280px
  # 星图（兜底封面）：左上角分类图标的位置和大小，按封面宽高的百分比
  constellation:
    markLeft: 6%
    markTop: 10%
    markSize: 5%
    markStroke: 1.7
    nameWeight: 600
  card-cover:
    aspectRatio: "2 / 1"
    avatarSize: 18px
  recent-card:
    width: 248px
    nameSize: 20px
  collection-row:
    tagsWidth: 240px
  tag-filter:
    width: 360px
    maxHeight: 420px
    optionHeight: 28px
  mobile-tabbar:
    height: 60px
    labelSize: 11px
  condition-chip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-dark}"
    height: 28px
    paddingX: 12px
  library-results:
    busyOpacity: 0.6
  card-tag:
    backgroundColor: "{colors.hairline-soft}"
    hoverBackgroundColor: "{colors.surface-strong}"
    height: 22px
    fontSize: 12px
    paddingX: 8px
    touchTarget: 44px
    fadeStart: 85%
  sidebar-nav-item:
    backgroundColor: transparent
    textColor: "{colors.muted}"
    typography: "{typography.nav-link}"
    rounded: "{rounded.md}"
    padding: 8px 12px
    height: 36px
    iconSize: 18px
  content-header:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    height: 64px
    padding: 16px 24px
    gap: 16px
  control-button:
    backgroundColor: transparent
    textColor: "{colors.body}"
    typography: "{typography.nav-link}"
    rounded: "{rounded.sm}"
    padding: 8px 12px
    height: 36px
  filter-panel:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: 20px
  detail-panel:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: 32px
    tintStrength: 5%
  detail-hero:
    coverNameSize: 34px
  readme:
    collapsedHeight: 520px
    fadeHeight: 120px
  category-tab:
    backgroundColor: transparent
    textColor: "{colors.muted}"
    typography: "{typography.nav-link}"
    padding: 8px 14px
    rounded: "{rounded.md}"
  category-tab-active:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.nav-link}"
    rounded: "{rounded.md}"
  avatar-circle:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    size: 36px
  badge-pill:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: 4px 12px
  rating-stars:
    backgroundColor: transparent
    textColor: "{colors.badge-orange}"
    typography: "{typography.caption}"
  cta-band-light:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink}"
    typography: "{typography.display-sm}"
    rounded: "{rounded.lg}"
    padding: 48px
  footer:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-dark-soft}"
    typography: "{typography.body-sm}"
    padding: 64px
  # ---- 纸墨：首页「找」和登录页 ----
  paper-motion:
    fast: 120ms
    base: 220ms
    slow: 460ms
    easeOut: "cubic-bezier(0.22, 1, 0.36, 1)"
    easeInOut: "cubic-bezier(0.65, 0, 0.35, 1)"
    # 单项动效：淡出、退场、菜单、换内容、图片淡入、分区标签、转圈、登录页升起和天空漂移
    quick: 160ms
    menu: 180ms
    leave: 200ms
    swap: 280ms
    fade: 320ms
    label: 420ms
    spin: 800ms
    rise: 900ms
    riseDelay1: 110ms
    riseDelay2: 220ms
    riseDelay3: 320ms
    riseDelay4: 440ms
    drift: 90s
    # 设置页：进度条一格一格走、新收进来的标签闪一下
    flip: 260ms
    flash: 1.6s
    # 「减少动态效果」打开时所有动画、过渡压成这么短，等于立即完成
    instant: 0.001ms
  # 叠放层级：数大的盖住数小的
  paper-layer:
    below: 0
    bars: 1
    hover: 2
    selected: 3
    menu: 3
    tip: 5
    hints: 25
    finder: 30
    dock: 40
    shade: 60
    pop: 61
    toast: 70
    skip: 100
  paper-page:
    padWide: 48px
    padMid: 32px
    padNarrow: 16px
    dockWidth: 480px
    dockWidthMid: 420px
    topHeight: 60px
    topHeightNarrow: 52px
    contentMax: 1440px
  paper-icon:
    size: 16px
    sizeSm: 14px
    sizeLg: 18px
    sizeXl: 20px
    sizeXxl: 22px
    glass: 28px
  paper-control:
    heightSm: 30px
    height: 36px
    heightLg: 44px
    heightXl: 52px
    switchWidth: 40px
    switchHeight: 24px
    switchKnob: 18px
    switchTravel: 16px
    keyHeight: 20px
  finder:
    height: 96px
    stuckHeight: 60px
    fieldNarrow: 60px
    fieldStuckNarrow: 56px
    countMin: 132px
  timeline:
    plotHeight: 64px
    plotHeightNarrow: 48px
    barMax: 56px
    barMin: 3px
    axisHeight: 22px
    markSize: 5px
  wall:
    top: 46px
    # 键盘选中一块时，把它滚到输入框下面留这么多空、底部提示条上面留这么多空
    revealGap: 32px
    revealFoot: 84px
    headingSpace: 62px
    groupGap: 44px
    labelOffset: 24px
    sMin: 296px
    sGapX: 24px
    sGapY: 36px
    sText: 58px
    sText2: 80px
    sWide: 300px
    mMin: 400px
    mGapX: 28px
    mGapY: 40px
    mText: 94px
    lMin: 400px
    lGapX: 28px
    lGapY: 44px
    lText: 176px
    xCoverMax: 560px
    xWidthMax: 1160px
    twoColumnMin: 464px
    phoneGapX: 12px
    phoneGapY: 24px
    phoneText: 70px
    rowGapY: 18px
    rowCover: 136px
    rowHeight: 68px
    phoneLargeGapY: 32px
    stageMinHeight: 60vh
    emptyMax: 720px
  inspector:
    menuWidth: 264px
    menuWidthNarrow: 300px
    relatedCoverWidth: 112px
    relatedCoverHeight: 56px
    factLabelWidth: 64px
    contentMaxNarrow: 560px
    goMaxNarrow: 456px
    glowBlur: 44px
    glowToneBlur: 36px
    menuOffset: 150px
  paper-pop:
    width: 400px
    # 宽屏小浮层离按钮多远、离窗口右边至少多远
    offset: 10px
    edge: 16px
    toastMax: 520px
  login:
    skyWidth: 1560px
    skyWidthNarrow: 1100px
    skyPerspective: 1600px
    skyPerspectiveNarrow: 1200px
    skyDrift: 90s
    factWidth: 212px
    titleHeight: 1.12
    topSpaceNarrow: 200px
---

## HiGitHub 项目标注

本文件是 HiGitHub 的视觉设计规范。上方 YAML 令牌区是项目风格的唯一真源；下方 Cal.com 分析正文用于解释这些令牌的设计语言，不是要求照搬 Cal.com 的页面结构或业务内容。

### 规则优先级

出现冲突时按以下顺序处理：

1. 项目根 `AGENTS.md` 的界面、视觉、无障碍和机制化规则；
2. `README.md` 描述的使用流程，以及代码与行为测试定义的交互行为；
3. 本文件 YAML 令牌区；
4. 本文件其余参考分析正文。

不得用参考正文中的示例页面或营销组件覆盖 HiGitHub 已确认的产品流程。

### 采用边界

- 采用色彩、排版、间距、圆角、阴影、层级和组件质感。
- `pricing-tier-card`、`testimonial-card`、营销 Hero、CTA Band 和营销 Footer 仅作为视觉语言参考，第一版没有对应产品需求时不得实现。
- HiGitHub 需要的仓库卡片、链接输入、AI 预览、搜索筛选、导入进度、待处理列表和归档界面，必须先在 YAML 令牌区补充或复用组件令牌，再写组件代码。
- 不得为了贴近参考网站而改变 HiGitHub 的信息架构、中文内容或核心操作路径。

### 令牌与代码

- 色彩、字体、字号、间距、圆角和阴影只能在 YAML 令牌区定义。
- YAML 中的具体值属于令牌定义，不属于代码可直接复制的字面量。
- 代码令牌文件必须由本文件映射生成；页面和组件只能引用代码令牌或项目组件，不得出现一次性内联样式值。
- 新视觉值先进入 YAML 令牌区，再同步代码令牌文件，最后由组件使用。不得反向从页面特例补文档。
- 阴影统一使用 `{shadows.none}`、`{shadows.subtle}` 和 `{shadows.elevated}`；正文出现的阴影数值只用于解释，不是第二套真源。
- 实现界面时必须增加自动检查，阻止组件和页面提交字面量色值、尺寸、圆角与阴影；该检查进入项目现有提交门禁和 CI。

### 组件复用与状态

- 页面由项目组件库拼装。相同职责只能有一套基础组件，通过受控变体表达差异。
- 每个交互组件按适用场景覆盖默认、悬停、激活、键盘聚焦、禁用和加载状态；页面级流程覆盖空、错误和成功状态。
- 本文原有“不要增加 hover 样式”和“不要记录 hover”的说明不适用于 HiGitHub。项目必须提供克制但可识别的 hover，并使用令牌表达。
- 加载状态不得改变布局尺寸；错误状态必须说明发生了什么并给出可执行的恢复入口。
- 设计稿与实现冲突时回到令牌或基础组件解决，不得在单个页面写特例。

### 分类色彩体系

HiGitHub 在黑白基础上加一套分类色彩，用来给「这个项目属于哪一类」一个一眼能认的视觉线索。

- 每个分类有一个颜色和一个图标，颜色只能取 `{colors.category-*}` 色板里的一项。数据里存的是色板名字，改色值时全站同步。
- 图标只能取固定图标集里的一项：sparkles 闪光、code 代码、palette 调色板、play 播放、chart 图表、bolt 闪电、server 服务器、shield 盾牌、book 书本、puzzle 拼图、chat 对话、folder 文件夹、terminal 终端、globe 地球、image 图片、music 音乐。都是线稿图标，线宽与站内其他图标一致；新建分类不选图标时用 folder。增删色板或图标要同时改代码里的名单，自动测试会对照检查。
- 分类色只用在三处：分类图标块（浅色底 + 分类色图标，底色强度 `{components.category-icon.tintStrength}`）、选中分类的整块淡底色（`{components.sidebar-item-active.tintStrength}`）、星图封面的星点和连线。正文文字、主按钮仍是黑白。
- 色板中每个颜色与白色的对比度不得低于 4.5:1（白纸上的星图和分类图标要看得清），放在图标淡底上不得低于 3:1（图形标准）；生成令牌时两项都自动检查，不达标即报错。
- 强调或选中状态用整块淡底色、图标或字重表达，不得只给矩形的某一条边加彩色粗边。
- 图片封面盖在星图上面、铺满 2:1 的框，图片层垫一层 `{colors.paper-raised}`（带透明区域的图不透出星图）；图片打不开时自动藏起来，露出下面的星图。
- 星图（项目还没有图片封面时的兜底）：像印在白纸上的星图。底是 `{colors.paper-raised}`，晕开一团淡淡的分类色；按项目的 GitHub 编号算出 5～8 颗星和连线（多数带一条分叉），画在右边三分之二，同一个项目每次都一样、不同项目不重样；左上角用分类色描分类图标（位置和大小见 `{components.constellation}`），左下角墨色等宽字写项目名（`{colors.ink-1}`，名字越长字越小）、上面一行小字写作者（`{colors.ink-3}`）。首页墙、预览栏、朋友页、归档页、登录页背景都用同一份画法。

### 首页「找」：纸、墨、荧光笔

首页、设置页和登录页用这一套（令牌在 `colors.paper*`、`colors.ink*`、`colors.marker*`、`typography.paper-*`、`rounded.paper-*`、`shadows.paper-*`，以及 `components.finder`、`timeline`、`wall`、`inspector`、`login` 等）；其余页面暂时还是上面那套，按体验重构的后续任务逐页换过来。

- 纸：整页是一张暖白的纸（`{colors.paper}`），浮起来的东西用更白的纸（`{colors.paper-raised}`）加柔和投影，不用描边框出区域。不做整页深色，紫色不当主色。
- 墨：文字分三档墨色（`{colors.ink-1}` 正文和标题、`{colors.ink-2}` 说明、`{colors.ink-3}` 弱提示）；主按钮是墨色实底白字。
- 荧光笔：全站唯一的强调色是荧光黄（`{colors.marker}`）。只用在「对上了」和「有新东西」：搜索命中的字底下一道荧光笔、「对上了哪里」的淡黄条、时间小块、登录页标题的一笔、右上角「有几个新星标」的淡黄底和黄点、第一次同步的进度条。不拿它做操作按钮或大面积底色。
- 分类色只出现在分类图标、分类条的小图标和兜底封面上，不给文字和按钮上色。
- 严禁给矩形单侧加彩色粗边（边框、内阴影、伪元素都不行）；选中用整块淡底、加深的投影或四边一样的细圈表示。

首页自上而下：顶栏（品牌、「我的 / 朋友」、头像菜单）→ 一个大输入框（滚下去后贴顶变矮）→ 分类条（按在用数量从多到少排，鼠标停上去墙上先预看，点了才筛；有子分类时下面再出一行）→ 时间轴（每月一根柱子，点一根或拖一段就是时间条件，打字说的时间也画在这里）→ 封面墙。

- 封面墙：封面一律 2:1。候选多时一排放几块（1440 宽 4 块、1920 宽 5 块，每块不小于 `{components.wall.sMin}`），候选越少块越大、说明越多，只剩一个时横着放大。块的位置变化有过渡；系统开了「减少动态效果」时一律不动。
- 搜索结果分「对得上」和「沾一点边」两组，后一组默认收起；名字和一句话里看不到命中时，另起一行写「对上了哪里」。一个都没有时给出放宽的办法（去掉时间、换分类、全部清空）。
- 预览栏：宽屏停在右边（`{components.paper-page.dockWidth}` 宽），墙让出位置重排；窄于 900 像素从下面升起盖住整页。里面是大封面、分类和点星时间、名字、作者事实、一句话、对上了哪里、是什么、能做什么、什么时候用得上、怎么用上、别人会怎么叫它、标签、相近的项目；底部唯一的主按钮「打开 GitHub」，旁边复制链接和「⋯」（改简介和标签、上传 / 恢复 / 重新生成 / 换回封面、移到别的分类、让 AI 重新整理、归档）。不再显示 README 全文。
- 收起预览栏：右上角关闭、空格、Esc，或者点预览栏外面的空白处；再点一次正开着的那张封面也收起。点别的封面是换成它；点分类条、输入框、时间轴照常干它们自己的事，预览栏不关。「⋯」菜单开着时，点空白先收菜单。简介改了没保存时点空白不关，提示一句。
- 「怎么用上」是三行小字：是什么、部署、密钥，左边一列浅色的名目对齐；「别人会怎么叫它」是一行，用顿号隔开。v0.43.0 之前整理的没有这两块，整块不出现。
- 键盘：打字即找；↓ 进墙，方向键挪，空格开关预览栏，⌘↵（Windows 上 Ctrl+Enter）去 GitHub，Esc 一层层退回、最后清空。底部一条小提示跟着当前能做的事变。
- 手机（窄于 768 像素）：输入框和计数一行，时间小块另起一行；墙两列，候选少了一行一个、再少一列大图。
- 右上角同步提示（头像左边）：一次只说一件事，按要紧程度排——正在整理几分之几、有几个新星标、几个没整理成（警示色）、停下了还有几个、归档了几个、没看成 GitHub、已经是最新。顶栏窄于 700 像素时只留图标和数字。点开是浮层（手机上从底部升起），列出是哪些、要调用几次 AI；浮层里打头的按钮是实底或带边框的，和正文左边对齐。
- 第一次同步：还没有收藏时，墙的位置写「你在 GitHub 上点过 N 个星」、要调用几次 AI 和一个按钮，分类条、时间轴和计数都不出现。开始后分类条上面是一张进度纸卡（大号计数、进度条、一句话、「先停下」），带回多少墙上就有多少。
- 刚带回来的：墙最上面单独一组，标题旁一句现状、右边「收进墙里」；还没整理好的用星图和 GitHub 原简介占位、字用弱墨色，下面一行写「等着整理 / 正在整理 / 没整理成」。点「收进墙里」整组解散；没整理成的那一块样子不变，挪到按时间该在的位置。
- 贴链接：输入框认 GitHub 仓库网址，墙让位给一段说明——收藏过的墙上只留它、标「已经收藏过」，回车或点开才出预览栏；没收藏的给「现在收进来（调用 AI 接口 1 次）」；归档过的指去「已归档」；认不出的说原因。

登录页：左边一句「星标过的，都找得到。」和唯一的「用 GitHub 登录」按钮，右边一面慢慢漂的星图墙（减少动态效果时不漂）。站主关了「允许新朋友加入」时，说明改成「这里现在不接受新朋友加入。已经加入的朋友，照常用 GitHub 登录。」，按钮下写「还没加入过？请联系这个站的主人。」

### 设置页：一次一块

设置页和首页同一张纸、同一条顶栏（品牌、「我的 / 朋友」、头像），从首页点进来时顶栏一个像素不动，只有下面在换。

- 顶栏下面一行：左边返回箭头和「设置」，右边「N 件事等你定」（点了去「总览」）；没有时写「没有等你定的事」。
- 再下面一条导航小块：总览、分类、标签、重新整理、接口、同步记录、备份和导出、已归档、账号和朋友。小块和首页分类条同一种样子，带数量；有等你定的事时多一个小圆点。滚下去后导航贴顶，垫一层半透明的纸。窄屏横着滑，两头渐隐并有左右箭头。
- 一次只看一块：点导航换一块，地址记着在哪一块（`/settings#/tags`），刷新、返回都回到原处。原来的同步、归档、分类设置、数据设置几个地址都跳到对应那一块。
- 每块里是一张张浮起来的纸卡，改东西不跳页。分类和标签点一下，右边滑出一栏（和首页预览栏同一个位置、同一个手势，清单让出位置）；窄于 900 像素时这一栏从下面升起、盖住整页。栏顶是「上一个 / 下一个」和「改了就存」，没有保存按钮。点栏外面的空白处就收起；新分类、子分类、合并用的新名字填了还没提交时不关，提示一句。接口是在那一行下面就地展开表单，点「保存」才存。
- 会丢东西的操作怎么确认：删分类、删标签在栏里原地换成一句确认和「不删了 / 删除」两个按钮；有项目的分类停用前先选搬到哪个分类；删归档项目在垃圾桶旁边弹小浮层，手机上从底部升起。丢掉待收标签点了就生效。能撤销的（恢复归档、恢复默认提示词）做完给一条带「撤销」的提示。
- 标签：标签表是一片小块（名字 + 贴在几个项目上），按用得多少排；点一个在栏里改名、写「写给 AI 的说明」、看贴着它的几个项目（带小封面）、并入另一个或删除；宽屏上接着再点别的，可以把几个并成一个。待收标签单独一组放在表上面，每条写着哪些项目提过它，三个按钮「收进表 / 并入已有的 / 丢掉」。
- 已归档：和首页的墙同一种封面（没有图片时是同一张星图）。卡片写「已取消星标」或「… 点的星」，旁边「恢复」和垃圾桶。在 GitHub 上还是星标的点垃圾桶时，浮层说「<名字> 在 GitHub 上还是星标」，给「知道了」和「去 GitHub 取消星标 ↗」。删掉后提示「删掉了 <名字>。」，没有撤销。
- 重新整理：还没开始时是并排两张可选的卡（全部重新整理 / 只重挑标签），选中的白底加深色描边，每张写着几个项目、调用几次；下面列「不会动的」几条，再下面一个主按钮。点了先在原处换成一张荧光笔底色的确认卡，写清这一步调用几次，「开始」和「先不」。
- 重新整理跑起来以后，两张卡换成一张进度纸卡：左边在做什么、右边大号计数，一条进度条，下面一行「现在是哪个项目」和「停下」。只是数字往前走时就地改，不整块重画。样品跑完，卡里排出这些项目（小封面、名字、新的一句话），点一个去首页看；右上角「到此为止」和「继续剩下的 N 个」，凡是会花调用次数的按钮都在按钮上写明次数。没整理成的列在卡下面，一行一个，写原因和「再试一次」。
- 样品整理好了、因为出错停下了，都算「等你定的事」：导航小块多一个圆点，总览里有一条。用户自己点停下的不算。
- 还没做好的（向量接口）位置先摆好，标「即将提供」，按钮不能点。
- 头像菜单：两个开关（「我的收藏对朋友公开」，管理员多一个「允许新朋友加入」和已加入几位），下面「已归档」「设置」「退出登录」。首页的头像菜单是同一份。

### 收藏卡片（好朋友页）

- 自上而下：2:1 封面 → 分类图标、项目名（卡片上最醒目的文字）、作者、Stars → 中文用途（正文色、最多两行）→ 最多 3 个可点标签，同一行最右边是主要语言。不显示收藏日期，没有底部单独一行。
- 卡片标签用 `{components.card-tag}` 小一号胶囊；一行放不下时末尾渐隐。触屏上胶囊看起来不变，能点的区域撑到 `{components.card-tag.touchTarget}`。
- 好朋友页用这种卡片。首页不再用卡片，换成上面的封面墙；已归档挪进了设置页，用设置页自己的卡片。

### 手机端（窄于 768 像素，首页以外的页面）

- 侧栏收成一条细顶栏：左边品牌，右边搜索按钮和「+」收藏按钮（都至少 44 像素）；下面一排可横滑的彩色分类标签。
- 主要页面（收藏库、好朋友、同步、归档、设置）放到屏幕底部一排（`{components.mobile-tabbar.height}` 高，避开手机底部横条）；当前页的图标衬一块胶囊底、字加粗，不只靠颜色。页面底部留出同样的空位，最后的内容不被挡住。
- 底部一排里的同步、归档、设置都去设置页对应的那一块。退出登录在头像菜单和设置的「账号和朋友」里。

### 无障碍覆盖规则

- 正文文字与背景至少满足 WCAG AA 对比度；较弱文字令牌用于小字号前必须实际校验，不得仅凭视觉判断。
- 所有操作必须支持键盘访问，并提供清晰的 `focus-visible` 状态。
- 触屏可点击区域最小为 44×44px。本文出现的 36px 图标按钮和 40px 按钮、输入框只能作为可见尺寸，实际命中区域必须扩展到至少 44×44px。
- 颜色不得成为状态的唯一表达；错误、成功、选中和禁用状态同时使用文字、图标或结构变化说明。
- 动画必须尊重系统的减少动态效果设置，不得阻断核心操作。

### 实施门禁

界面实现完成前至少验证：

- 页面与组件没有绕过令牌的字面量样式值；
- 同类界面复用了同一基础组件；
- 适用的交互和流程状态完整；
- 键盘路径、焦点可见性、点击区域和文字对比度达标；
- 桌面端与移动端的核心流程均可完成；
- 实现结果没有照搬与 HiGitHub 无关的营销页面结构。

## Overview

Cal.com's marketing surface is a clean, friendly modern-SaaS interface — white canvas (`{colors.canvas}` — #ffffff) with black primary CTAs (`{colors.primary}` — #111111), custom **Cal Sans** display typography, and `{colors.surface-card}` (#f5f5f5) light-gray cards holding product UI fragments. The system reads as confidently engineered without trying to impress — every band has clear hierarchy, generous whitespace, and a single primary action.

Type voice splits cleanly into two roles: **Cal Sans** (the brand's custom geometric display face — used for h1, h2, h3, and hero headlines) and **Inter** (used for everything else — body, buttons, nav, captions). Cal Sans uses weight 600 with negative letter-spacing (-0.5px to -2px depending on size) — it feels modern, slightly condensed, distinctly Cal.com.

Component voltage comes from **product UI fragments shown directly inside cards** — calendar widgets, scheduling forms, automation diagrams, integration tiles. Cal.com doesn't paint marketing illustrations of the product; it shows the actual product chrome at small scale embedded in the marketing flow.

The footer flips to `{colors.surface-dark}` (#101010) — a deep near-black that visually closes every long-scroll page.

**Key Characteristics:**

- White canvas with black primary CTA (`{colors.primary}` — #111111). Buttons are `{rounded.md}` (8px) with confident weight-600 labels. Standard friendly-SaaS button.
- Custom `Cal Sans` display typeface for headlines (substituted with Inter weight 600 here). Negative letter-spacing on display sizes — geometric, precise, slightly condensed.
- Light-gray card surfaces (`{colors.surface-card}` — #f5f5f5) for feature cards, testimonials, and pricing tiers (non-featured). The featured pricing tier flips to `{colors.surface-dark}` (the only dark card on light pages).
- Product UI fragments embedded directly in cards — Cal.com shows real schedule pickers, calendar widgets, integration grids inside its marketing cards. Brand voltage from real product chrome at small scale.
- Nav-pill-group (`{components.nav-pill-group}`) — a small pill-radius wrapper around grouped nav segments (e.g., the sub-nav switcher between product views). The pill wrapper is one of the system's signature interactive components.
- Avatars are circular (`{rounded.full}`), 36px diameter, used in testimonial rows and team-listing surfaces.
- Footer is dark navy (`{colors.surface-dark}` — #101010) with light text (`{colors.on-dark-soft}` — #a1a1aa). The dark footer closes every page even though the body above is white.
- Spacing rhythm is `{spacing.section}` (96px) between major bands — tight enough to feel modern-SaaS but generous enough to breathe.
- Border radius is hierarchical: `{rounded.md}` (8px) for buttons + inputs, `{rounded.lg}` (12px) for content cards, `{rounded.xl}` (16px) for the hero app-mockup container, `{rounded.pill}` for nav-pill-group + badges, `{rounded.full}` for avatars + icon buttons.

## Colors

### Brand & Accent

- **Primary** (`{colors.primary}` — #111111): The dominant action color. All primary CTAs, h1/h2 display type. Press state shifts to `{colors.primary-active}` (#242424).
- **Brand Accent** (`{colors.brand-accent}` — #3b82f6): Used sparely on inline links and on a small badge / "Customer story" highlight. Cal.com is a near-monochrome brand — the blue appears rarely.
- **Badge Pastels** — A small pastel set for category badges and avatar fills: `{colors.badge-orange}` (#fb923c), `{colors.badge-pink}` (#ec4899), `{colors.badge-violet}` (#8b5cf6), `{colors.badge-emerald}` (#34d399). These appear on tag pills and small accent moments inside product UI fragments — never on hero CTAs.

### Surface

- **Canvas** (`{colors.canvas}` — #ffffff): The default page floor.
- **Surface Soft** (`{colors.surface-soft}` — #f8f9fa): Nav-pill-group background, very-soft section dividers.
- **Surface Card** (`{colors.surface-card}` — #f5f5f5): Feature cards, testimonial cards, badge pills, default avatar fills.
- **Surface Strong** (`{colors.surface-strong}` — #e5e7eb): Hairline border alternative; disabled button background.
- **Surface Dark** (`{colors.surface-dark}` — #101010): The footer background. Also used for the featured pricing tier card.
- **Surface Dark Elevated** (`{colors.surface-dark-elevated}` — #1a1a1a): Used for nested cards inside the dark footer or featured pricing card.
- **Hairline** (`{colors.hairline}` — #e5e7eb): The 1px border tone on light surfaces. Used on input borders, table dividers, content card outlines (sometimes).
- **Hairline Soft** (`{colors.hairline-soft}` — #f3f4f6): A barely-visible divider used between sections that share the white canvas.

### Text

- **Ink** (`{colors.ink}` — #111111): All headlines and primary text.
- **Body** (`{colors.body}` — #374151): Default running-text color.
- **Muted** (`{colors.muted}` — #6b7280): Secondary text — sub-headings, breadcrumbs, footer body.
- **Muted Soft** (`{colors.muted-soft}` — #898989): Tertiary text — captions, fine-print, copyright lines.
- **On Primary / On Dark** (`{colors.on-primary}` / `{colors.on-dark}` — #ffffff): Text on primary buttons and dark footer.
- **On Dark Soft** (`{colors.on-dark-soft}` — #a1a1aa): Footer body text — slightly muted white for the link rows.

### Semantic

- **Success** (`{colors.success}` — #10b981): Confirmation states, success badges in product UI.
- **Warning** (`{colors.warning}` — #f59e0b): Warning callouts.
- **Error** (`{colors.error}` — #ef4444): Validation errors.

## Typography

### Font Family

The system runs **Cal Sans** for display + brand wordmark and **Inter** for everything else. Cal Sans is Cal.com's custom geometric display typeface — slightly condensed, weight 600, negative letter-spacing. Inter handles body, buttons, navigation, captions, and tabular code blocks. The fallback stack walks `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` for both families.

The split is functional:

- Cal Sans (display, 600 weight, -0.5 to -2px tracking) — h1, h2, h3
- Inter (body + UI, 400-600 weight, 0 letter-spacing) — paragraphs, labels, buttons, nav

### Hierarchy

| Token                     | Size | Weight | Line Height | Letter Spacing | Use                                                                 |
| ------------------------- | ---- | ------ | ----------- | -------------- | ------------------------------------------------------------------- |
| `{typography.display-xl}` | 64px | 600    | 1.05        | -2px           | Homepage h1 ("The better way to schedule your meetings") — Cal Sans |
| `{typography.display-lg}` | 48px | 600    | 1.1         | -1.5px         | Section heads ("Your all-purpose scheduling app") — Cal Sans        |
| `{typography.display-md}` | 36px | 600    | 1.15        | -1px           | Sub-section heads, card titles — Cal Sans                           |
| `{typography.display-sm}` | 28px | 600    | 1.2         | -0.5px         | CTA-band heads, pricing tier prices — Cal Sans                      |
| `{typography.title-lg}`   | 22px | 600    | 1.3         | -0.3px         | Pricing plan names — Inter                                          |
| `{typography.title-md}`   | 18px | 600    | 1.4         | 0              | Feature card titles, intro paragraphs                               |
| `{typography.title-sm}`   | 16px | 600    | 1.4         | 0              | Small card titles, list labels                                      |
| `{typography.body-md}`    | 16px | 400    | 1.6         | 0              | Default running-text（中文正文按 1.6 取行距）                       |
| `{typography.body-sm}`    | 14px | 400    | 1.6         | 0              | Footer body, fine-print                                             |
| `{typography.caption}`    | 13px | 500    | 1.4         | 0              | Badge labels, captions                                              |
| `{typography.code}`       | 14px | 400    | 1.5         | 0              | Code snippets, API examples — JetBrains Mono                        |
| `{typography.button}`     | 14px | 600    | 1.0         | 0              | Standard button labels                                              |
| `{typography.nav-link}`   | 14px | 500    | 1.4         | 0              | Top-nav menu items                                                  |

### Principles

Cal Sans is the brand voice — every display headline uses it. Inter handles the supporting type. The boundary is strict: never put body copy in Cal Sans, never put a display headline in Inter. Cal Sans without negative letter-spacing reads as off-brand — the -0.5 to -2px tracking is part of the voice.

Display weight stays at 600 across all sizes — never 700, never 500. The middle weight is what makes Cal Sans feel modern and confident without becoming bombastic.

### Note on Font Substitutes

If Cal Sans is unavailable, **Inter** at weight 600 with -0.04em letter-spacing is a usable approximation. The geometric character of Cal Sans differs from Inter's humanist forms, but the substitution preserves the weight + tracking signature. **Manrope** at weight 700 is another close alternative.

## Layout

### Spacing System

- **Base unit:** 4px.
- **Tokens:** `{spacing.xxs}` 4px · `{spacing.xs}` 8px · `{spacing.sm}` 12px · `{spacing.md}` 16px · `{spacing.lg}` 24px · `{spacing.xl}` 32px · `{spacing.xxl}` 48px · `{spacing.section}` 96px.
- **Section padding:** `{spacing.section}` (96px) — the universal vertical rhythm between editorial bands.
- **Card internal padding:** `{spacing.xl}` (32px) for feature cards and pricing tier cards; `{spacing.lg}` (24px) for testimonial and product-mockup cards.
- **Gutters:** `{spacing.lg}` (24px) between cards in 3-up grids; `{spacing.md}` (16px) inside footer columns.

### Grid & Container

- **Max content width:** ~1200px centered on marketing pages.
- **Editorial body:** Single 12-column grid; hero band often uses 7/5 split (h1 left, app mockup card right).
- **Feature card grids:** 3-up at desktop, 2-up at tablet, 1-up at mobile.
- **Pricing grid:** 4-up at desktop, 2-up at tablet, 1-up at mobile.
- **Footer:** 4-column link list at desktop, wrapping to 2-up at tablet, 1-up at mobile.

### Whitespace Philosophy

Cal.com uses generous but not excessive whitespace — section padding sits at 96px (modern-SaaS standard), and card internal padding stays at 32px. The rhythm is calibrated for fast scanning: every band has a single h1 + h2 + supporting cards, never densely packed lists. The result reads as confident-not-shouting.

## Elevation & Depth

| Level              | Treatment                                            | Use                                                                                                                        |
| ------------------ | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Flat               | No shadow, no border                                 | Body sections, top nav, hero bands                                                                                         |
| Soft hairline      | 1px `{colors.hairline}` border                       | Inputs, table dividers, occasionally on cards                                                                              |
| Card surface       | `{colors.surface-card}` background — no shadow       | Feature cards, testimonials                                                                                                |
| Subtle drop shadow | Faint shadow at low alpha                            | Pricing tier cards, hover-elevated states (the system uses `0 1px 2px rgba(0,0,0,0.05)` and `0 4px 12px rgba(0,0,0,0.08)`) |
| Featured tier      | `{colors.surface-dark}` background, no shadow needed | The featured pricing tier inverts to dark surface — color contrast does the elevation work                                 |

The elevation philosophy is **soft and modern** — small drop shadows on elevated cards, color-block contrast for emphasis. No heavy shadows, no neumorphism, no glassmorphism.

### Decorative Depth

- Calendar widgets and product UI fragments embedded inside marketing cards carry their own internal shadows from the product UI itself — these are not system tokens, they're product chrome shown as content.
- Avatar circles in testimonial sections sometimes carry pastel fill colors (`{colors.badge-orange}`, `{colors.badge-pink}`, etc.) — adds a small chromatic flourish without breaking the monochrome brand voice.

## Shapes

### Border Radius Scale

| Token            | Value        | Use                                                                       |
| ---------------- | ------------ | ------------------------------------------------------------------------- |
| `{rounded.xs}`   | 4px          | Almost no use — reserved for badge accents                                |
| `{rounded.sm}`   | 6px          | Small inline buttons, dropdown items                                      |
| `{rounded.md}`   | 8px          | Standard CTA buttons, text inputs, category tabs                          |
| `{rounded.lg}`   | 12px         | Content cards (feature cards, testimonial cards, pricing tier cards)      |
| `{rounded.xl}`   | 16px         | Hero app-mockup card (a slightly larger radius for the marquee component) |
| `{rounded.pill}` | 9999px       | Nav-pill-group, badge pills                                               |
| `{rounded.full}` | 9999px / 50% | Avatars, icon buttons                                                     |

### Photography Geometry

Avatar photos use `{rounded.full}` (perfect circles) at 36px or 40px. Product UI fragments inside marketing cards retain their native chrome (which often has its own internal radii — e.g., calendar grid cells, button rows). Hero illustration zones use 16:9 or 4:3 ratios with `{rounded.xl}` corners.

## Components

### Top Navigation

**`top-nav`** — White nav bar pinned to the top of every page. 64px tall, `{colors.canvas}` background. Carries the Cal.com wordmark + logo at left (the lowercase "Cal.com" with the brand circle), primary horizontal menu (Product, Solutions, Resources, Pricing, Enterprise) center, right-side cluster with "Sign in" text-link, "Sign up free" `{components.button-primary}`, and a sometimes-visible language selector. Menu items in `{typography.nav-link}` (Inter 14px / 500).

**`nav-pill-group`** — A small pill-radius wrapper around 2-3 sub-nav segments (e.g., the product-mode switcher between "Personal" / "Teams" / "Enterprise"). Background `{colors.surface-soft}` with internal padding 6px, rounded `{rounded.pill}`. Active segment renders as a white-canvas pill with a subtle drop shadow inside the wrapper. The pill-in-pill treatment is one of Cal.com's signature interactive components.

### Buttons

**`button-primary`** — The signature primary CTA. Background `{colors.primary}` (#111111), text `{colors.on-primary}`, type `{typography.button}` (Inter 14px / 600), padding 12px × 20px, height 40px, rounded `{rounded.md}` (8px). Active state `button-primary-active` shifts to `{colors.primary-active}` (#242424).

**`button-secondary`** — White button with hairline outline. Background `{colors.canvas}`, text `{colors.ink}`, 1px hairline border, same padding + height + radius as primary.

**`button-icon-circular`** — 36 × 36px circular icon button. Background `{colors.canvas}`, hairline border, ink-color icon. Used for share, "view more", carousel arrows.

**`button-text-link`** — Inline text button, no background. Used for "Sign in" in the top nav and inline CTA links inside cards.

**`text-link`** — Inline body links in `{colors.ink}` (the brand keeps inline links monochrome). Underlined on hover.

### Cards & Containers

**`hero-band`** — White-canvas hero with a 7-5 grid: h1 + sub-headline + button row on the left, `{components.hero-app-mockup-card}` on the right. Vertical padding `{spacing.section}` (96px).

**`hero-app-mockup-card`** — A larger product-UI mockup card showing the actual Cal.com booking widget with calendar grid, time slots, and a primary "Confirm" button inside. Background `{colors.canvas}`, 1px hairline border, rounded `{rounded.xl}` (16px), subtle drop shadow. Used as the hero's right-side artifact.

**`feature-card`** — Used in 3-up feature grids ("With us, appointment scheduling is easy"). Background `{colors.surface-card}` (#f5f5f5), rounded `{rounded.lg}` (12px), internal padding `{spacing.xl}` (32px). Carries a small icon at top, an `{typography.title-md}` headline, and a body description in `{typography.body-md}`.

**`feature-icon-card`** — A simpler card variant used in 4-up feature grids on lower-density bands. Background `{colors.canvas}` with hairline border, rounded `{rounded.lg}`, padding `{spacing.lg}` (24px). Carries a small icon, `{typography.title-sm}` title, short description.

**`product-mockup-card`** — A card showing actual Cal.com product UI fragments (workflow editor, calendar grid, integration grid, automation flow). Background `{colors.canvas}`, rounded `{rounded.lg}`, padding `{spacing.lg}` (24px). The product UI inside has its own internal chrome — these cards display the product, they don't decorate around it.

**`testimonial-card`** — Used in customer-quote grids. Background `{colors.surface-card}`, rounded `{rounded.lg}`, padding `{spacing.lg}` (24px). Top row carries a `{components.avatar-circle}` + name + role; below sits the testimonial quote in `{typography.body-md}`.

**`pricing-tier-card`** — Standard tier card. Background `{colors.canvas}`, rounded `{rounded.lg}`, padding `{spacing.xl}` (32px). Carries the plan name in `{typography.title-lg}`, price in `{typography.display-sm}`, feature checklist in `{typography.body-md}`, and a `{components.button-primary}` at the bottom.

**`pricing-tier-card-featured`** — The featured tier (typically "Teams"). Background flips to `{colors.surface-dark}` (#101010), text inverts to `{colors.on-dark}`. The dark surface IS the featured-tier signal — no accent border, no badge, no scale shift.

### Inputs & Forms

**`text-input`** — Standard text input. Background `{colors.canvas}`, text `{colors.ink}`, type `{typography.body-md}`, rounded `{rounded.md}` (8px), padding 10px × 14px, height 40px. 1px hairline border in `{colors.hairline}`.

**`text-input-focused`** — Focus state. Border thickens or shifts to `{colors.ink}` for emphasis.

### Tags / Badges

**`badge-pill`** — Small pill label used for category tags ("Product", "Article", "New") and pastel-fill avatar substitutes. Background `{colors.surface-card}` or one of the badge pastels (`{colors.badge-orange}`, `{colors.badge-pink}`, etc.), text `{colors.ink}`, type `{typography.caption}` (13px / 500), rounded `{rounded.pill}`, padding 4px × 12px.

**`avatar-circle`** — 36px diameter, rounded `{rounded.full}`. Either holds a photo or a pastel fill with initials in `{typography.caption}`.

**`rating-stars`** — Inline star rating in `{colors.badge-orange}` (#fb923c). Used near testimonial avatars to display a 5-star satisfaction score.

### Tab / Filter

**`category-tab`** + **`category-tab-active`** — Used inside the nav-pill-group. Inactive: transparent background, `{colors.muted}` text. Active: `{colors.canvas}` background, `{colors.ink}` text, subtle drop shadow inside the pill-group wrapper. Padding 8px × 14px, rounded `{rounded.md}`.

### CTA / Footer

**`cta-band-light`** — A pre-footer "Smarter, simpler scheduling" CTA card. Background `{colors.surface-card}`, rounded `{rounded.lg}`, padding `{spacing.xxl}` (48px). Carries an h2 in `{typography.display-sm}`, a sub-line, and a `{components.button-primary}` centered.

**`footer`** — Dark navy footer that closes every page. Background `{colors.surface-dark}` (#101010), text `{colors.on-dark-soft}`. 4-column link list at desktop covering Product / Solutions / Company / Resources. Vertical padding 64px. The Cal.com wordmark sits at the top-left in `{colors.on-dark}`.

## Do's and Don'ts

### Do

- Reserve `{colors.primary}` (#111111) for primary CTAs and h1/h2 type. Cal.com's button is near-black, not blue.
- Use Cal Sans for every display headline. Pair with Inter body. Never blur the boundary.
- Apply negative letter-spacing on display sizes (-0.5 to -2px). Cal Sans without it reads as off-brand.
- Use `{components.feature-card}` (light gray) and `{components.product-mockup-card}` (white with chrome) deliberately — the gray cards signal "abstract feature claim", white cards signal "look at the actual product".
- Embed real product UI fragments inside marketing cards. Don't paint marketing illustrations of the product when you can show the product itself.
- Keep avatar circles at 36px, perfect circles, sometimes with pastel fills.
- Use `{components.nav-pill-group}` for grouped sub-nav segments. The pill-in-pill treatment is signature.

### Don't

- Don't use accent colors (`{colors.brand-accent}`, badge pastels) on primary CTAs. The system is monochrome at the action layer.
- Don't bold display weight beyond 600. Cal Sans at 700 reads as bombastic.
- Don't use rounded radius beyond `{rounded.xl}` (16px) on cards. Larger radii read as consumer-app, not professional booking software.
- Don't repeat the same surface mode in two consecutive bands. Cal.com's pacing alternates white → light-gray → white → product-mockup-card → white → dark-footer.

## Responsive Behavior

### Breakpoints

| Name    | Width       | Key Changes                                                                                                                    |
| ------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Mobile  | < 768px     | Hamburger nav; hero h1 64→32px; hero-app-mockup-card stacks below content; feature grids 1-up; pricing 1-up; footer 4 cols → 1 |
| Tablet  | 768–1024px  | Top nav stays horizontal but tightens; nav-pill-group wraps; feature cards 2-up; pricing 2-up                                  |
| Desktop | 1024–1440px | Full top-nav with all menu items; 3-up feature cards; 4-up pricing tiers                                                       |
| Wide    | > 1440px    | Same as desktop with more outer breathing room; max content width caps at 1200px                                               |

### Touch Targets

- `{components.button-primary}` at minimum 40 × 40px.
- `{components.button-icon-circular}` at exactly 36 × 36 — slightly under WCAG's 44 × 44 but the centered icon and full-circle silhouette compensate.
- `{components.text-input}` height is 40px.
- `{components.category-tab}` rendered inside nav-pill-group has 8 × 14 padding; effective tap area meets 44px+ with the surrounding pill.

### Collapsing Strategy

- Top nav collapses to hamburger at < 768px; menu opens as a full-screen sheet.
- Hero band's 7-5 grid collapses to single-column on mobile — h1 + sub-head + buttons first, then the app-mockup card below.
- Feature grids reduce columns rather than scaling cards down.
- Pricing tier cards collapse 4 → 2 → 1; featured-tier dark surface stays visually distinct at every breakpoint.
- Nav-pill-group wraps to multi-row on tablet if the segments don't fit horizontally.
- Avatar + testimonial card layouts stay grid-aligned at every breakpoint.

### Image Behavior

- Product UI fragments inside cards retain native aspect ratios; the cards themselves resize.
- Avatar photos crop to circles at every breakpoint.
- Hero app-mockup card scales proportionally on mobile — the calendar grid stays legible.

## Iteration Guide

1. Focus on ONE component at a time. Reference its YAML key directly (`{components.feature-card}`, `{components.pricing-tier-card-featured}`).
2. Variants of an existing component (`-active`, `-disabled`, `-focused`) live as separate entries in `components:`.
3. Use `{token.refs}` everywhere — never inline hex.
4. Display headlines stay Cal Sans 600 with negative letter-spacing. Body stays Inter 400. The trinity does not blur.
5. When in doubt about emphasis: bigger Cal Sans before bolder Cal Sans.

## Known Gaps

- The dembrandt frequency analyzer captured `Buttons: 0 variants` — Cal.com renders most CTAs as styled `<a>` link elements rather than `<button>` tags, which dembrandt's button selector doesn't capture. Button styles are documented from screenshot ground-truth + standard Cal Sans / Inter baselines.
- Cal Sans is licensed to Cal.com and not available as a public web font; substitutes are documented in the typography section.
- The badge pastel set (orange / pink / violet / emerald) is documented from observed avatar fill colors; exact hex values may shift seasonally.
- Animation and transition timings (calendar slot picker, schedule confirmation, integration grid hover-reveal) are not in scope.
- Form validation states beyond `{components.text-input-focused}` are not extracted — error / success states would need a sign-up or booking flow to confirm.
- The actual booking widget surface (cal.com/{username}) is the product, not a marketing surface; its spec is out of scope.
- Avatar photos in testimonial sections sometimes carry pastel circular fills with initials instead of photographs; both treatments coexist on the same page.
