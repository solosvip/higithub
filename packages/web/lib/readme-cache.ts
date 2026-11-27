import type { RepositoryReader } from "../../github/index.ts";

/**
 * README 只在内存里短时间记一份：同一个项目一小时内只向 GitHub 取一次，不写进数据库。
 * 取失败的不记，下次照样去取。
 */
export interface ReadmeCache {
  read(
    repository: { owner: string; name: string },
    accessToken: string
  ): Promise<string | null>;
}

const lifetime = 60 * 60 * 1000;
// 最多记这么多个项目，再多就丢掉最早记下的
const capacity = 200;

export function createReadmeCache(reader: RepositoryReader): ReadmeCache {
  const entries = new Map<string, { expiresAt: number; html: string | null }>();
  return {
    async read(repository, accessToken) {
      const key = `${repository.owner}/${repository.name}`.toLowerCase();
      const cached = entries.get(key);
      if (cached && cached.expiresAt > Date.now()) return cached.html;
      const html = await reader.readRenderedReadme(repository, accessToken);
      entries.delete(key);
      entries.set(key, { expiresAt: Date.now() + lifetime, html });
      for (const oldest of entries.keys()) {
        if (entries.size <= capacity) break;
        entries.delete(oldest);
      }
      return html;
    },
  };
}
