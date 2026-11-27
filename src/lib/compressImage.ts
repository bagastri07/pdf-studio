import { sanitizeFilename, stripExtension } from './format';

export type ImageOutputFormat = 'auto' | 'image/jpeg' | 'image/webp' | 'image/png';
export type ResolvedImageMime = 'image/jpeg' | 'image/webp' | 'image/png';

export interface ImageCompressProgress {
  percent: number;
  stage: string;
}

export interface ImageCompressOptions {
  targetBytes: number;
  format?: ImageOutputFormat;
  allowResize?: boolean;
  outputName?: string;
  signal?: AbortSignal;
  onProgress?: (progress: ImageCompressProgress) => void;
}

export interface ImageCompressResult {
  blob: Blob;
  originalSize: number;
  finalSize: number;
  targetSize: number;
  targetMet: boolean;
  originalWidth: number;
  originalHeight: number;
  finalWidth: number;
  finalHeight: number;
  mimeType: ResolvedImageMime | string;
  quality?: number;
  method: 'original' | 'quality' | 'resize';
  filename: string;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

const SCALE_TIERS = [1, 0.85, 0.72, 0.6, 0.48, 0.36, 0.25, 0.16, 0.1];
const MIN_QUALITY = 0.16;
const FINAL_TIER_MIN_QUALITY = 0.08;
const MAX_QUALITY = 0.95;

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Proses kompresi gambar dibatalkan.', 'AbortError');
  }
}

export function extensionForMime(mime: string): string {
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/png') return '.png';
  return '.jpg';
}

export function labelForMime(mime: string): string {
  if (mime === 'image/webp') return 'WebP';
  if (mime === 'image/png') return 'PNG';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'JPG';
  return mime.replace('image/', '').toUpperCase();
}

let cachedWebpSupport: boolean | null = null;

function supportsWebpEncoding(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  if (typeof document === 'undefined') {
    cachedWebpSupport = false;
    return false;
  }
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const dataUrl = c.toDataURL('image/webp');
    cachedWebpSupport = dataUrl.startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

export function resolveOutputMime(sourceMime: string, requested: ImageOutputFormat): ResolvedImageMime {
  if (requested === 'image/jpeg' || requested === 'image/png') {
    return requested;
  }
  if (requested === 'image/webp') {
    return supportsWebpEncoding() ? 'image/webp' : 'image/jpeg';
  }

  // 'auto': preserve WebP, prefer WebP for PNG (keeps transparency + lossy control), otherwise JPEG
  if (sourceMime === 'image/webp' && supportsWebpEncoding()) {
    return 'image/webp';
  }
  if (sourceMime === 'image/png' && supportsWebpEncoding()) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

export function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Gagal membaca gambar "${file.name}". Pastikan format gambar didukung.`));
    };
    img.src = url;
  });
}

export async function inspectImageDimensions(file: File): Promise<ImageDimensions> {
  const img = await loadImageElement(file);
  return { width: img.naturalWidth, height: img.naturalHeight };
}

function drawImageToCanvas(
  img: HTMLImageElement,
  width: number,
  height: number,
  fillWhite: boolean,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal membuat konteks canvas 2D di browser.');
  }
  if (fillWhite) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mime: ResolvedImageMime,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Gagal mengonversi gambar dari canvas.'));
          return;
        }
        resolve(blob);
      },
      mime,
      mime === 'image/png' ? undefined : quality,
    );
  });
}

export async function compressImageToTarget(
  file: File,
  options: ImageCompressOptions,
): Promise<ImageCompressResult> {
  const { targetBytes, format = 'auto', allowResize = true, signal, onProgress } = options;

  if (!Number.isFinite(targetBytes) || targetBytes < 1024) {
    throw new Error('Target ukuran minimal 1 KB.');
  }

  checkAborted(signal);
  onProgress?.({ percent: 8, stage: `Membaca gambar ${file.name}...` });

  const img = await loadImageElement(file);
  const origW = img.naturalWidth;
  const origH = img.naturalHeight;
  const originalSize = file.size;

  const targetMime = resolveOutputMime(file.type, format);
  const targetExt = extensionForMime(targetMime);
  const formatMatchesSource =
    format === 'auto' ||
    file.type === targetMime ||
    (file.type === 'image/jpg' && targetMime === 'image/jpeg');

  // If already under target and user didn't request a format conversion, return original untouched
  if (originalSize <= targetBytes && formatMatchesSource) {
    const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')) : targetExt;
    const filename = sanitizeFilename(
      options.outputName || `${stripExtension(file.name)}-compressed`,
      'image-compressed',
      ext,
    );
    onProgress?.({ percent: 100, stage: 'Ukuran gambar sudah di bawah target.' });
    return {
      blob: new Blob([await file.arrayBuffer()], { type: file.type || targetMime }),
      originalSize,
      finalSize: originalSize,
      targetSize: targetBytes,
      targetMet: true,
      originalWidth: origW,
      originalHeight: origH,
      finalWidth: origW,
      finalHeight: origH,
      mimeType: file.type || targetMime,
      method: 'original',
      filename,
    };
  }

  const filename = sanitizeFilename(
    options.outputName || `${stripExtension(file.name)}-compressed`,
    'image-compressed',
    targetExt,
  );

  const fillWhite = targetMime === 'image/jpeg';
  const scales = allowResize ? SCALE_TIERS : [1];

  let smallest: {
    blob: Blob;
    width: number;
    height: number;
    quality?: number;
    method: 'quality' | 'resize';
  } | null = null;

  // Special lossless PNG path: binary search scale factor directly
  if (targetMime === 'image/png') {
    onProgress?.({ percent: 25, stage: 'Mengompres PNG lossless...' });
    let lastTooBigScale = 1;
    let firstFittingScale: number | null = null;
    let bestBlob: Blob | null = null;
    let bestDims = { width: origW, height: origH };

    for (let i = 0; i < scales.length; i++) {
      checkAborted(signal);
      const scale = scales[i];
      const w = Math.max(1, Math.round(origW * scale));
      const h = Math.max(1, Math.round(origH * scale));
      const canvas = drawImageToCanvas(img, w, h, false);
      try {
        const blob = await encodeCanvas(canvas, 'image/png');
        if (!smallest || blob.size < smallest.blob.size) {
          smallest = { blob, width: w, height: h, method: scale < 1 ? 'resize' : 'quality' };
        }
        if (blob.size <= targetBytes) {
          firstFittingScale = scale;
          bestBlob = blob;
          bestDims = { width: w, height: h };
          break;
        }
        lastTooBigScale = scale;
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
      onProgress?.({
        percent: 25 + Math.round(((i + 1) / scales.length) * 45),
        stage: `Menyesuaikan resolusi PNG (${w}×${h})...`,
      });
    }

    if (firstFittingScale !== null && bestBlob) {
      // Refine scale between firstFittingScale and lastTooBigScale if we downscaled
      if (firstFittingScale < 1 && allowResize) {
        let low = firstFittingScale;
        let high = lastTooBigScale;
        for (let iter = 0; iter < 5; iter++) {
          checkAborted(signal);
          const mid = (low + high) / 2;
          const w = Math.max(1, Math.round(origW * mid));
          const h = Math.max(1, Math.round(origH * mid));
          onProgress?.({
            percent: 72 + Math.round(((iter + 1) / 5) * 24),
            stage: `Memaksimalkan ketajaman PNG (${w}×${h})...`,
          });
          const canvas = drawImageToCanvas(img, w, h, false);
          try {
            const candidate = await encodeCanvas(canvas, 'image/png');
            if (candidate.size <= targetBytes) {
              bestBlob = candidate;
              bestDims = { width: w, height: h };
              low = mid;
              if (candidate.size >= targetBytes * 0.97) break;
            } else {
              high = mid;
            }
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      }

      onProgress?.({ percent: 100, stage: 'Target ukuran tercapai!' });
      return {
        blob: bestBlob,
        originalSize,
        finalSize: bestBlob.size,
        targetSize: targetBytes,
        targetMet: true,
        originalWidth: origW,
        originalHeight: origH,
        finalWidth: bestDims.width,
        finalHeight: bestDims.height,
        mimeType: 'image/png',
        method: bestDims.width < origW || bestDims.height < origH ? 'resize' : 'quality',
        filename,
      };
    }

    const fallback = smallest!;
    onProgress?.({ percent: 100, stage: 'Selesai dengan ukuran terkecil yang dapat dicapai.' });
    return {
      blob: fallback.blob,
      originalSize,
      finalSize: fallback.blob.size,
      targetSize: targetBytes,
      targetMet: fallback.blob.size <= targetBytes,
      originalWidth: origW,
      originalHeight: origH,
      finalWidth: fallback.width,
      finalHeight: fallback.height,
      mimeType: 'image/png',
      method: fallback.method,
      filename,
    };
  }

  // Lossy path (JPEG / WebP): scale tiers + binary search over quality
  for (let s = 0; s < scales.length; s++) {
    checkAborted(signal);
    const scale = scales[s];
    const w = Math.max(1, Math.round(origW * scale));
    const h = Math.max(1, Math.round(origH * scale));
    const method: 'quality' | 'resize' = scale < 1 ? 'resize' : 'quality';

    const basePercent = 15 + Math.round((s / scales.length) * 65);
    onProgress?.({
      percent: basePercent,
      stage: `Menguji resolusi ${w}×${h} (${labelForMime(targetMime)})...`,
    });

    const canvas = drawImageToCanvas(img, w, h, fillWhite);
    try {
      const minQ = s === scales.length - 1 ? FINAL_TIER_MIN_QUALITY : MIN_QUALITY;
      const minBlob = await encodeCanvas(canvas, targetMime, minQ);

      if (!smallest || minBlob.size < smallest.blob.size) {
        smallest = { blob: minBlob, width: w, height: h, quality: minQ, method };
      }

      if (minBlob.size > targetBytes) {
        // Too large even at minQ -> move down to smaller resolution tier
        continue;
      }

      // Check high quality first
      const maxBlob = await encodeCanvas(canvas, targetMime, MAX_QUALITY);
      if (maxBlob.size <= targetBytes) {
        onProgress?.({ percent: 100, stage: 'Target ukuran tercapai dengan kualitas maksimal!' });
        return {
          blob: maxBlob,
          originalSize,
          finalSize: maxBlob.size,
          targetSize: targetBytes,
          targetMet: true,
          originalWidth: origW,
          originalHeight: origH,
          finalWidth: w,
          finalHeight: h,
          mimeType: targetMime,
          quality: MAX_QUALITY,
          method,
          filename,
        };
      }

      // Binary search between minQ and MAX_QUALITY
      let low = minQ;
      let high = MAX_QUALITY;
      let bestBlob = minBlob;
      let bestQuality = minQ;
      const iterations = 7;

      for (let iter = 0; iter < iterations; iter++) {
        checkAborted(signal);
        const mid = Number(((low + high) / 2).toFixed(3));
        onProgress?.({
          percent: Math.min(97, basePercent + Math.round(((iter + 1) / iterations) * 20)),
          stage: `Menyesuaikan kualitas (${Math.round(mid * 100)}%, ${w}×${h})...`,
        });

        const candidate = await encodeCanvas(canvas, targetMime, mid);
        if (candidate.size <= targetBytes) {
          bestBlob = candidate;
          bestQuality = mid;
          low = mid;
          if (candidate.size >= targetBytes * 0.985) {
            break;
          }
        } else {
          high = mid;
        }
      }

      onProgress?.({ percent: 100, stage: 'Target ukuran tercapai!' });
      return {
        blob: bestBlob,
        originalSize,
        finalSize: bestBlob.size,
        targetSize: targetBytes,
        targetMet: true,
        originalWidth: origW,
        originalHeight: origH,
        finalWidth: w,
        finalHeight: h,
        mimeType: targetMime,
        quality: bestQuality,
        method,
        filename,
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  // Could not reach target even at smallest tier
  const fallback = smallest!;
  onProgress?.({ percent: 100, stage: 'Selesai dengan ukuran terkecil yang dapat dicapai.' });
  return {
    blob: fallback.blob,
    originalSize,
    finalSize: fallback.blob.size,
    targetSize: targetBytes,
    targetMet: fallback.blob.size <= targetBytes,
    originalWidth: origW,
    originalHeight: origH,
    finalWidth: fallback.width,
    finalHeight: fallback.height,
    mimeType: targetMime,
    quality: fallback.quality,
    method: fallback.method,
    filename,
  };
}
