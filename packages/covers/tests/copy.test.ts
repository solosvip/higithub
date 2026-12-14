import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

import { openCovers } from "../index.ts";

const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-covers-copy-"));
after(() => rm(directory, { force: true, recursive: true }));

const picture = (width: number, height: number) =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 204, g: 51, b: 102 },
    },
  })
    .png()
    .toBuffer();

test("我也收藏：朋友的封面照搬过来，他自己上传的不搬；一张都没有时说没搬到", async () => {
  const covers = openCovers(path.join(directory, "copy.sqlite"));
  const photo = await picture(1600, 800);
  await covers.saveReadmeImage(51, photo);
  await covers.saveGenerated(51, await picture(1280, 640));
  await covers.saveUpload(51, await picture(1000, 900));
  assert.equal(covers.copy(51, 52), true);
  assert.deepEqual(covers.storedSources(52), ["ai", "readme"]);

  covers.forget(51);
  assert.equal(covers.current([52]).get(52)?.source, "ai", "是自己的一份");

  await covers.saveUpload(53, photo);
  assert.equal(covers.copy(53, 54), false, "只有他上传的：一张都没搬");
  assert.deepEqual(covers.storedSources(54), []);
  covers.close();
});
