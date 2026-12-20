/* 浏览器端图片预处理：文件初检 → EXIF 朝向修正与隐私剥离（Canvas 重绘）→ 双规格等比缩放压缩 */

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
export const DISPLAY_MAX_EDGE = 1600;
export const THUMB_MAX_EDGE = 400; // 规范区间 200–480px

export interface ProcessedImagePair {
  displayBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
  mimeType: 'image/webp' | 'image/jpeg';
  sizeBytes: number;
  exifStripped: true;
}

export function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('仅支持 JPEG、PNG 或 WebP 格式的图片。');
  }
  if (file.size <= 0) {
    throw new Error('所选图片文件为空。');
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error('单张原图不得超过 20 MB。');
  }
}

function fitWithinMaxEdge(
  srcWidth: number,
  srcHeight: number,
  maxEdge: number
): { width: number; height: number } {
  const longest = Math.max(srcWidth, srcHeight);
  if (longest <= maxEdge || longest <= 0) {
    return { width: Math.max(1, Math.round(srcWidth)), height: Math.max(1, Math.round(srcHeight)) };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`浏览器导出 ${mimeType} 失败。`));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

async function encodeWithFallback(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<{ blob: Blob; mimeType: 'image/webp' | 'image/jpeg' }> {
  try {
    const webp = await canvasToBlob(canvas, 'image/webp', quality);
    if (webp.type === 'image/webp' && webp.size > 0) {
      return { blob: webp, mimeType: 'image/webp' };
    }
  } catch {
    // 某些旧版浏览器不支持导出 webp，回退 jpeg
  }
  const jpeg = await canvasToBlob(canvas, 'image/jpeg', quality);
  return { blob: jpeg, mimeType: 'image/jpeg' };
}

function drawToCanvas(
  source: CanvasImageSource,
  targetWidth: number,
  targetHeight: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建离屏 Canvas 2D 上下文。');
  }
  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  return canvas;
}

/**
 * 加载位图并修正 EXIF 朝向；优先 createImageBitmap({ imageOrientation: 'from-image' })
 * Canvas 重绘天然剥离全部 EXIF / GPS 拍摄定位等隐私元数据
 */
export async function processImageForUpload(file: File): Promise<ProcessedImagePair> {
  validateImageFile(file);

  let source: CanvasImageSource;
  let srcWidth = 0;
  let srcHeight = 0;
  let cleanup: () => void = () => {};

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      source = bitmap;
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
      cleanup = () => bitmap.close();
    } catch {
      const bitmap = await createImageBitmap(file);
      source = bitmap;
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
      cleanup = () => bitmap.close();
    }
  } else {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    cleanup = () => URL.revokeObjectURL(objectUrl);
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('无法解码所选图片文件。'));
      img.src = objectUrl;
    });
    source = img;
    srcWidth = img.naturalWidth || img.width;
    srcHeight = img.naturalHeight || img.height;
  }

  try {
    if (srcWidth <= 0 || srcHeight <= 0) {
      throw new Error('图片尺寸无效，无法处理。');
    }

    const displaySize = fitWithinMaxEdge(srcWidth, srcHeight, DISPLAY_MAX_EDGE);
    const thumbSize = fitWithinMaxEdge(srcWidth, srcHeight, THUMB_MAX_EDGE);

    const displayCanvas = drawToCanvas(source, displaySize.width, displaySize.height);
    const thumbCanvas = drawToCanvas(source, thumbSize.width, thumbSize.height);

    const displayOut = await encodeWithFallback(displayCanvas, 0.84);
    const thumbOut =
      displayOut.mimeType === 'image/webp'
        ? { blob: await canvasToBlob(thumbCanvas, 'image/webp', 0.8), mimeType: 'image/webp' as const }
        : { blob: await canvasToBlob(thumbCanvas, 'image/jpeg', 0.8), mimeType: 'image/jpeg' as const };

    return {
      displayBlob: displayOut.blob,
      thumbBlob: thumbOut.blob,
      width: displaySize.width,
      height: displaySize.height,
      mimeType: displayOut.mimeType,
      sizeBytes: displayOut.blob.size,
      exifStripped: true,
    };
  } finally {
    cleanup();
  }
}
