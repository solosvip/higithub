import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { isDirty, watchOutside } from "../finder.ts";

// 点抽屉外面的空白处收起。最怕两种错：想点的东西没点着、抽屉反而关了；
// 或者改到一半的字，随手一点就没了。页面都不会报错，所以在这里钉住。

type Spot = { x?: number; y?: number };
type Node = { name: string; closest: (selector: string) => unknown };

let handlers: Record<string, (event: unknown) => void>;
const realDocument = globalThis.document;
beforeEach(() => {
  handlers = {};
  Object.assign(globalThis, {
    document: {
      addEventListener(type: string, handler: (event: unknown) => void) {
        handlers[type] = handler;
      },
    },
  });
});
afterEach(() => Object.assign(globalThis, { document: realDocument }));

/** 假的页面元素：own 是它（或它外面一层）符合的选择器 */
const node = (name: string, own?: string): Node => ({
  name,
  closest: (selector) =>
    own && selector.split(", ").includes(own) ? {} : null,
});
const inDrawer = node("抽屉里的字");
const blank = node("封面之间的空白");

function setup(open = true) {
  const state = { open, closed: 0 };
  watchOutside(
    { contains: (target: unknown) => target === inDrawer } as never,
    { isOpen: () => state.open, onBlank: () => (state.closed += 1) }
  );
  const press = (target: Node, { x = 0, y = 0 }: Spot = {}) =>
    handlers.pointerdown?.({ target, clientX: x, clientY: y });
  const release = (target: Node, { x = 0, y = 0 }: Spot = {}) =>
    handlers.click?.({ target, clientX: x, clientY: y });
  return { state, press, release };
}

test("点抽屉外面的空白处：收起；点抽屉里面：不动", () => {
  const { state, press, release } = setup();
  press(inDrawer);
  release(inDrawer);
  assert.equal(state.closed, 0);
  press(blank);
  release(blank);
  assert.equal(state.closed, 1);
});

test("点外面有自己用处的东西：它干它的，抽屉不关", () => {
  for (const own of [
    "a",
    "button",
    "input",
    "label",
    "[role=option]",
    ".tl-plot",
    ".layer",
    ".toasts",
  ]) {
    const { state, press, release } = setup();
    press(node("外面的东西", own));
    release(node("外面的东西", own));
    assert.equal(state.closed, 0, `点 ${own} 时不该关`);
  }
});

test("拖着选字不算点外面：从抽屉里拖出来、在空白处拖一段，都不关", () => {
  const { state, press, release } = setup();
  press(inDrawer);
  release(blank, { x: 200 });
  assert.equal(state.closed, 0, "从抽屉里拖到外面");
  press(blank);
  release(blank, { x: 60, y: 10 });
  assert.equal(state.closed, 0, "在外面拖着选字");
});

test("打开抽屉的那一下不会顺手把它关掉；没开着时点空白什么都不发生", () => {
  const { state, press, release } = setup(false);
  press(blank);
  state.open = true;
  release(blank);
  assert.equal(state.closed, 0);
  state.open = false;
  press(blank);
  release(blank);
  assert.equal(state.closed, 0);
});

test("改简介的表单：改了、加减了标签、标签打了一半都算没保存，原样不算", () => {
  const item = { one: "做幻灯片", utags: ["PPT"], ttags: ["Python"] };
  const form = (
    one: string,
    utags: string[],
    { ttags = ["Python"], typing = "" } = {}
  ) =>
    ({
      elements: { one: { value: one } },
      querySelectorAll: (selector: string) =>
        selector.includes("edit-add")
          ? [{ value: "" }, { value: typing }]
          : (selector.includes("utags") ? utags : ttags).map((textContent) => ({
              textContent,
            })),
    }) as unknown as HTMLFormElement;
  assert.equal(isDirty(form("做幻灯片", ["PPT"]), item), false);
  assert.equal(isDirty(form("做幻灯片 ", ["PPT"]), item), false);
  assert.equal(isDirty(form("做网页幻灯片", ["PPT"]), item), true);
  assert.equal(isDirty(form("做幻灯片", []), item), true);
  assert.equal(
    isDirty(form("做幻灯片", ["PPT"], { ttags: ["Python", "Vue"] }), item),
    true
  );
  assert.equal(
    isDirty(form("做幻灯片", ["PPT"], { typing: "演" }), item),
    true
  );
  assert.equal(isDirty(form("", [], { ttags: [] }), {}), false);
});
