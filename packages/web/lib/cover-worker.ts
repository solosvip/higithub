import type { ImageConfiguration } from "../../auth/index.ts";
import type { Catalog, Collection } from "../../catalog/index.ts";
import {
  CoverError,
  ImageGenerationError,
  coverPrompt,
  type CoverStore,
  type CoverTask,
  type ImageGenerator,
  type ImageGeneratorConfiguration,
} from "../../covers/index.ts";
import {
  GitHubRepositoryError,
  type RepositoryReader,
} from "../../github/index.ts";

/** 封面任务的主人：用他的 GitHub 授权查封面和 README，用他的生图配置画封面 */
export interface CoverOwner {
  userId: string;
  catalog: Catalog;
  /** 登录过期时是 null，查不了封面和 README */
  accessToken: string | null;
  /** 没配生图接口时是 null，点了重新生成也画不了 */
  imageConfiguration: ImageConfiguration | null;
}

export interface CoverWorkerInput {
  covers: CoverStore;
  repositories: RepositoryReader;
  ownerOf: (userId: string) => CoverOwner | null;
  imageGeneratorFor: (
    configuration: ImageGeneratorConfiguration
  ) => ImageGenerator;
  /** 偶发失败后隔多久再试；第 n 次重试等 n 倍 */
  retryDelayMs: number;
  shouldStop: () => boolean;
}

// 同时最多开这么多条处理线；每个人真正同时画几张，按他设置里的数量另外限制
const maxParallel = 8;
// 偶发失败（限流、服务商故障、超时）最多重试 3 次，一张封面一共最多试 4 次
const maxAttempts = 4;

export interface CoverWorker {
  /** 有新任务排进来了：空着的处理线去领活，最多开 maxParallel 条 */
  kick(): void;
  /** 还有处理线在干活 */
  readonly running: boolean;
}

/**
 * 封面任务的后台：处理线一条一条领任务给收藏找封面，没有等着的任务就收工。
 * 自动找封面不花钱：先查项目自带的封面（每条收藏只查一次），没有就取 README 里的第一张图，
 * 再没有就取仓库里的第一张图，都没有就留着星图。只有用户点了「重新生成封面」才让 AI 画，提示词用他在设置里存的那份，
 * 填进项目名和项目介绍（README 简介 > GitHub 简介 > 中文用途）。出错就记下原因，收藏照旧显示原来的封面。
 * 中途网站关了，领走的任务留在「处理中」，下次启动时放回等待。
 */
export function createCoverWorker(
  input: CoverWorkerInput,
  /** 所有处理线都收工时调用 */
  onIdle: () => void
): CoverWorker {
  const limit = createPerOwnerLimit();
  let active = 0;
  const work = async () => {
    try {
      while (!input.shouldStop()) {
        const task = input.covers.claimNext();
        if (!task) return;
        await handleTask(input, task, limit);
      }
    } catch (error) {
      // 只有领任务时数据库出错才会到这里：这条线先停，下次有任务时再开
      console.error("封面后台出错", error);
    } finally {
      active -= 1;
      if (active === 0) onIdle();
    }
  };
  return {
    kick() {
      // 每开一条线它马上就领走一条任务，所以开到没有等着的任务为止；
      // 一次最多开 maxParallel 条：万一领任务时数据库出错、线一开就停，也不会在这里转个没完
      for (
        let opened = 0;
        opened < maxParallel &&
        active < maxParallel &&
        !input.shouldStop() &&
        input.covers.hasWaiting();
        opened += 1
      ) {
        active += 1;
        void work();
      }
    },
    get running() {
      return active > 0;
    },
  };
}

async function handleTask(
  input: CoverWorkerInput,
  task: CoverTask,
  limit: PerOwnerLimit
): Promise<void> {
  const { covers } = input;
  const owner = input.ownerOf(task.userId);
  const collection = owner?.catalog.getCollection(task.collectionId);
  if (!owner || !collection) {
    covers.markFailed(task.collectionId, "这条收藏已经不在了");
    return;
  }
  try {
    if (task.regenerate) {
      await drawWithAi(input, owner, collection, limit);
    } else {
      await findAuthorImage(input, owner, collection, task);
    }
  } catch (error) {
    covers.markFailed(
      task.collectionId,
      error instanceof Error ? error.message : "取封面失败"
    );
  }
}

/** 自动找封面：先作者设置的封面，再 README 第一张图，再仓库里第一张图，都没有就算了 */
async function findAuthorImage(
  input: CoverWorkerInput,
  owner: CoverOwner,
  collection: Collection,
  task: CoverTask
): Promise<void> {
  const { covers } = input;
  const accessToken = owner.accessToken;
  if (!accessToken) {
    covers.markFailed(
      collection.id,
      "收藏主人的 GitHub 登录过期了，没法查项目的封面和 README；重新登录后会自动补上"
    );
    return;
  }
  const repository = {
    owner: collection.repository.owner,
    name: collection.repository.name,
  };
  if (!task.projectChecked) {
    const cover = await input.repositories.readProjectCover(
      repository,
      accessToken
    );
    if (cover) {
      await covers.saveProject(collection.id, cover);
      covers.markFinished(collection.id, "saved");
      return;
    }
    covers.rememberProjectChecked(collection.id);
  }
  let unreadable: GitHubRepositoryError | null = null;
  const tiers = [
    {
      read: () => input.repositories.readReadmeImage(repository, accessToken),
      save: covers.saveReadmeImage,
    },
    {
      read: () =>
        input.repositories.readRepositoryImage(repository, accessToken),
      save: covers.saveRepositoryImage,
    },
  ];
  for (const tier of tiers) {
    try {
      const image = await tier.read();
      if (!image) continue;
      await tier.save(collection.id, image);
    } catch (error) {
      // 认得出是图片但处理不了（比如损坏了），当作这一档没有，接着找下一档
      if (error instanceof CoverError) continue;
      // 这一档的图读不到（比如 README 里的图床连不上），也先接着找下一档
      if (!(error instanceof GitHubRepositoryError)) throw error;
      unreadable ??= error;
      continue;
    }
    covers.markFinished(collection.id, "saved");
    return;
  }
  // 后面的档也没拿到图：按读不到的原因记失败，下次启动或重新登录时再试
  if (unreadable) throw unreadable;
  covers.markFinished(collection.id, "no_cover");
}

/** 用户点了「重新生成封面」：用他的生图接口画一张 */
async function drawWithAi(
  input: CoverWorkerInput,
  owner: CoverOwner,
  collection: Collection,
  limit: PerOwnerLimit
): Promise<void> {
  const { covers } = input;
  const configuration = owner.imageConfiguration;
  if (!configuration) {
    covers.markFailed(
      collection.id,
      "还没配置生图接口，在数据设置的「封面生成」里填好后再点「重新生成封面」"
    );
    return;
  }
  // 用他在设置里改过的提示词，没改过就是代码里的默认版
  const prompt = coverPrompt(
    {
      name: collection.repository.name,
      introduction: await introductionOf(input, owner, collection),
    },
    covers.promptTemplate(owner.userId)
  );
  const image = await limit(owner.userId, configuration.concurrency, () =>
    // 排队等的时候网站要关了，就不再开画；任务留在「处理中」，下次启动接着做
    input.shouldStop()
      ? Promise.resolve(null)
      : generateWithRetry(
          input.imageGeneratorFor(configuration),
          prompt,
          input.retryDelayMs
        )
  );
  if (!image) return;
  await covers.saveGenerated(collection.id, image);
  covers.markFinished(collection.id, "saved");
}

/**
 * 交给生图模型的项目介绍：README 简介 > GitHub 简介 > 中文用途。
 * 封面功能上线前收的老收藏没存 README 简介，现读一次 README 截出来；读不到就往后退。
 */
async function introductionOf(
  input: CoverWorkerInput,
  owner: CoverOwner,
  collection: Collection
): Promise<string> {
  const { repository, organization } = collection;
  let introduction = repository.readmeIntroduction;
  if (introduction === undefined && owner.accessToken) {
    introduction = await input.repositories
      .read(repository.canonicalUrl, owner.accessToken)
      .then((snapshot) => snapshot.readmeIntroduction ?? null)
      .catch(() => null);
  }
  return (
    introduction?.trim() ||
    repository.description?.trim() ||
    organization.oneLine
  );
}

async function generateWithRetry(
  generator: ImageGenerator,
  prompt: string,
  retryDelayMs: number
): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await generator.generate(prompt);
    } catch (error) {
      const retryable =
        error instanceof ImageGenerationError && error.retryable;
      if (!retryable || attempt >= maxAttempts) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelayMs * attempt)
      );
    }
  }
}

type PerOwnerLimit = <T>(
  owner: string,
  limit: number,
  job: () => Promise<T>
) => Promise<T>;

/** 每个人同时只跑这么多件事，多出来的排队等前面的做完 */
function createPerOwnerLimit(): PerOwnerLimit {
  const running = new Map<string, number>();
  const waiting = new Map<string, Array<() => void>>();
  return async (owner, limit, job) => {
    while ((running.get(owner) ?? 0) >= limit) {
      await new Promise<void>((resolve) => {
        waiting.set(owner, [...(waiting.get(owner) ?? []), resolve]);
      });
    }
    running.set(owner, (running.get(owner) ?? 0) + 1);
    try {
      return await job();
    } finally {
      running.set(owner, (running.get(owner) ?? 1) - 1);
      waiting.get(owner)?.shift()?.();
    }
  };
}
