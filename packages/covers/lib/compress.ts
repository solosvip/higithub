// 上传和下载来的图统一裁剪、压缩，顺带挡掉不合格的
import sharp from "sharp";

import { CoverError } from "./types.ts";

export const maxUploadBytes = 10 * 1024 * 1024;

/** 上传规则：给文件选择框和页面提示用，跟下面的检查是同一份 */
export const coverUpload = {
  accept: "image/jpeg,image/png,image/webp,image/gif,image/avif",
  hint: "JPG、PNG、WebP、GIF、AVIF，10MB 以内",
} as const;

const width = 1280;
const height = 640;
const quality = 80;

// 像素再多就不处理了，防止一张超大图把内存吃光
const maxInputPixels = 40_000_000;

// sharp 认出来的格式名；AVIF 和 HEIC 都报成 heif
const acceptedFormats = new Set(["jpeg", "png", "webp", "gif", "heif"]);

/** 把一张图压成统一的封面规格（2:1、1280×640、WebP）；不是支持的图片或太大时抛出 CoverError */
export async function compressCover(file: Uint8Array): Promise<Uint8Array> {
  if (file.byteLength > maxUploadBytes) {
    throw new CoverError(`图片太大了，支持 ${coverUpload.hint}`);
  }
  let format: string | undefined;
  try {
    format = (
      await sharp(file, { limitInputPixels: maxInputPixels }).metadata()
    ).format;
  } catch {
    throw new CoverError("这不是能识别的图片文件");
  }
  if (!format || !acceptedFormats.has(format)) {
    throw new CoverError(`这种格式不支持，支持 ${coverUpload.hint}`);
  }
  try {
    // 按照片里记的方向转正，再从中间裁成 2:1
    return await sharp(file, { limitInputPixels: maxInputPixels })
      .rotate()
      .resize(width, height, { fit: "cover", position: "centre" })
      .webp({ quality })
      .toBuffer();
  } catch {
    throw new CoverError("这张图片处理不了，换一张试试");
  }
}
