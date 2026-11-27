import {
  compressCover,
  coverPrompt,
  type ImageGenerator,
  type ImageGeneratorConfiguration,
} from "../../covers/index.ts";

/**
 * 设置页的「测试生成」：用一个固定的示例项目画一张封面，看这套生图配置能不能用。
 * 一张图要半分钟左右，所以在后台跑，页面先显示「正在生成」并自动刷新；
 * 结果只放在内存里给本人看一眼，不存成任何收藏的封面。每人同时只跑一个。
 */
export type CoverTestState =
  | { status: "running"; startedAt: number }
  | { status: "done"; seconds: number; image: Uint8Array }
  | { status: "failed"; seconds: number; message: string };

export interface CoverTestRunner {
  /** template 是这个人现在用的封面提示词，测试图和重新生成按同一份画 */
  start(
    userId: string,
    configuration: ImageGeneratorConfiguration,
    template: string
  ): void;
  get(userId: string): CoverTestState | null;
  /** 配置改了，上一次的结果就不算数了 */
  clear(userId: string): void;
}

// 使用虚构项目测试配置，不读取或复用任何人的收藏。
const sampleProject = {
  name: "ExampleTool",
  introduction:
    "A command-line tool that turns project notes into a searchable local library.",
};

export function createCoverTestRunner(
  generatorFor: (configuration: ImageGeneratorConfiguration) => ImageGenerator
): CoverTestRunner {
  const states = new Map<string, CoverTestState>();
  return {
    start(userId, configuration, template) {
      if (states.get(userId)?.status === "running") return;
      const startedAt = Date.now();
      states.set(userId, { status: "running", startedAt });
      const seconds = () => Math.round((Date.now() - startedAt) / 1_000);
      void generatorFor(configuration)
        .generate(coverPrompt(sampleProject, template))
        .then(compressCover)
        .then(
          (image) =>
            states.set(userId, { status: "done", seconds: seconds(), image }),
          (error: unknown) =>
            states.set(userId, {
              status: "failed",
              seconds: seconds(),
              message: error instanceof Error ? error.message : "测试生成失败",
            })
        );
    },
    get: (userId) => states.get(userId) ?? null,
    clear(userId) {
      if (states.get(userId)?.status !== "running") states.delete(userId);
    },
  };
}
