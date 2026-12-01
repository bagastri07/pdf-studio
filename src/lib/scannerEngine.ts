import { PDFDocument, PageSizes } from 'pdf-lib';
import { sanitizePdfFilename } from './format';
import type { PdfMargin, PdfPageSize } from './imageToPdf';

export interface Point {
  x: number; // Normalized 0..1
  y: number; // Normalized 0..1
}

/** Ordered clockwise: [topLeft, topRight, bottomRight, bottomLeft] */
export type QuadCorners = [Point, Point, Point, Point];

export type ScanFilter = 'magic' | 'bw' | 'lighten' | 'grayscale' | 'original';

export interface ScanAdjustments {
  filter: ScanFilter;
  brightness: number; // -40 .. 40
  contrast: number; // -40 .. 40
  rotation: 0 | 90 | 180 | 270;
}

export const DEFAULT_SCAN_ADJUSTMENTS: ScanAdjustments = {
  filter: 'magic',
  brightness: 0,
  contrast: 0,
  rotation: 0,
};

export const FULL_FRAME_CORNERS: QuadCorners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export const DEFAULT_INSET_CORNERS: QuadCorners = [
  { x: 0.06, y: 0.06 },
  { x: 0.94, y: 0.06 },
  { x: 0.94, y: 0.94 },
  { x: 0.06, y: 0.94 },
];

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function quadArea(corners: QuadCorners): number {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

export function isConvexQuad(corners: QuadCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const c = corners[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const currentSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = currentSign;
    else if (sign !== currentSign) return false;
  }
  return true;
}

/**
 * Computes a 3x3 projective homography matrix H (returned as 9-element array)
 * mapping destination rectangle (0,0)-(outW,0)-(outW,outH)-(0,outH)
 * to source pixel coordinates [tl, tr, br, bl].
 */
export function computeHomography(
  outW: number,
  outH: number,
  srcPts: [Point, Point, Point, Point],
): number[] {
  const dstPts: [Point, Point, Point, Point] = [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ];

  // Build 8x9 augmented matrix for Ah = b
  const m: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    m.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    m.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(m[col][col]);
    for (let row = col + 1; row < n; row++) {
      const absVal = Math.abs(m[row][col]);
      if (absVal > maxAbs) {
        maxAbs = absVal;
        pivotRow = row;
      }
    }

    if (maxAbs < 1e-10) {
      // Degenerate quad fallback to identity-like scaling
      return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    }

    if (pivotRow !== col) {
      const tmp = m[col];
      m[col] = m[pivotRow];
      m[pivotRow] = tmp;
    }

    const pivot = m[col][col];
    for (let j = col; j <= n; j++) {
      m[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = m[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        m[row][j] -= factor * m[col][j];
      }
    }
  }

  return [m[0][8], m[1][8], m[2][8], m[3][8], m[4][8], m[5][8], m[6][8], m[7][8], 1];
}

export function computeWarpedDimensions(
  srcWidth: number,
  srcHeight: number,
  corners: QuadCorners,
  maxDim = 1800,
): { width: number; height: number } {
  const tl = { x: corners[0].x * srcWidth, y: corners[0].y * srcHeight };
  const tr = { x: corners[1].x * srcWidth, y: corners[1].y * srcHeight };
  const br = { x: corners[2].x * srcWidth, y: corners[2].y * srcHeight };
  const bl = { x: corners[3].x * srcWidth, y: corners[3].y * srcHeight };

  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  let width = Math.max(32, Math.round(Math.max(topW, botW)));
  let height = Math.max(32, Math.round(Math.max(leftH, rightH)));

  const longest = Math.max(width, height);
  if (longest > maxDim) {
    const scale = maxDim / longest;
    width = Math.max(32, Math.round(width * scale));
    height = Math.max(32, Math.round(height * scale));
  }

  return { width, height };
}

export interface RawImageBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Warps a source RGBA pixel buffer using projective homography + bilinear interpolation.
 */
export function warpPerspectiveBuffer(
  src: RawImageBuffer,
  corners: QuadCorners,
  outWidth: number,
  outHeight: number,
): RawImageBuffer {
  const srcPts: [Point, Point, Point, Point] = [
    { x: corners[0].x * (src.width - 1), y: corners[0].y * (src.height - 1) },
    { x: corners[1].x * (src.width - 1), y: corners[1].y * (src.height - 1) },
    { x: corners[2].x * (src.width - 1), y: corners[2].y * (src.height - 1) },
    { x: corners[3].x * (src.width - 1), y: corners[3].y * (src.height - 1) },
  ];

  const h = computeHomography(Math.max(1, outWidth - 1), Math.max(1, outHeight - 1), srcPts);
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = h;

  const outData = new Uint8ClampedArray(outWidth * outHeight * 4);
  const sData = src.data;
  const sw = src.width;
  const sh = src.height;
  const maxX = sw - 1;
  const maxY = sh - 1;

  for (let v = 0; v < outHeight; v++) {
    const rowOffset = v * outWidth * 4;
    const h1v = h1 * v + h2;
    const h4v = h4 * v + h5;
    const h7v = h7 * v + h8;

    for (let u = 0; u < outWidth; u++) {
      const denom = h6 * u + h7v;
      const sx = (h0 * u + h1v) / denom;
      const sy = (h3 * u + h4v) / denom;
      const dstIdx = rowOffset + u * 4;

      if (sx < 0 || sy < 0 || sx > maxX || sy > maxY) {
        outData[dstIdx] = 255;
        outData[dstIdx + 1] = 255;
        outData[dstIdx + 2] = 255;
        outData[dstIdx + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const y1 = y0 < maxY ? y0 + 1 : maxY;
      const dx = sx - x0;
      const dy = sy - y0;
      const w00 = (1 - dx) * (1 - dy);
      const w10 = dx * (1 - dy);
      const w01 = (1 - dx) * dy;
      const w11 = dx * dy;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;

      outData[dstIdx] =
        sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11;
      outData[dstIdx + 1] =
        sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11;
      outData[dstIdx + 2] =
        sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11;
      outData[dstIdx + 3] = 255;
    }
  }

  return { data: outData, width: outWidth, height: outHeight };
}

/**
 * Automatic document corner detection from a downsampled RGBA pixel buffer.
 * Detects bright paper regions against darker backgrounds or strong rectangular boundaries.
 */
export function detectDocumentCornersFromBuffer(buf: RawImageBuffer): QuadCorners {
  const { width: w, height: h, data } = buf;
  if (w < 24 || h < 24) return [...DEFAULT_INSET_CORNERS] as QuadCorners;

  const total = w * h;
  const gray = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  // Light 3x3 box blur to suppress camera grain
  const blurred = new Float32Array(total);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      blurred[i] =
        (gray[i - w - 1] +
          gray[i - w] +
          gray[i - w + 1] +
          gray[i - 1] +
          gray[i] +
          gray[i + 1] +
          gray[i + w - 1] +
          gray[i + w] +
          gray[i + w + 1]) /
        9;
    }
  }

  // Estimate border background brightness vs center brightness
  let borderSum = 0;
  let borderCount = 0;
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.04));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < band || x >= w - band || y < band || y >= h - band) {
        borderSum += gray[y * w + x];
        borderCount++;
      }
    }
  }
  const borderAvg = borderSum / Math.max(1, borderCount);

  let centerSum = 0;
  let centerCount = 0;
  const cx0 = Math.round(w * 0.28);
  const cx1 = Math.round(w * 0.72);
  const cy0 = Math.round(h * 0.28);
  const cy1 = Math.round(h * 0.72);
  for (let y = cy0; y < cy1; y++) {
    for (let x = cx0; x < cx1; x++) {
      centerSum += gray[y * w + x];
      centerCount++;
    }
  }
  const centerAvg = centerSum / Math.max(1, centerCount);

  const candidatePoints: Array<{ x: number; y: number }> = [];

  // Strategy A: Paper is clearly brighter than the table/background around edges
  if (centerAvg - borderAvg > 22) {
    const threshold = borderAvg + (centerAvg - borderAvg) * 0.45;
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      mask[i] = blurred[i] >= threshold ? 1 : 0;
    }
    // Collect boundary pixels of the bright paper region
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const idx = y * w + x;
        if (mask[idx] === 1) {
          if (
            mask[idx - 1] === 0 ||
            mask[idx + 1] === 0 ||
            mask[idx - w] === 0 ||
            mask[idx + w] === 0
          ) {
            candidatePoints.push({ x, y });
          }
        }
      }
    }
  }

  // Strategy B: Fallback to strong Sobel edge pixels if brightness separation wasn't clear
  if (candidatePoints.length < 40) {
    candidatePoints.length = 0;
    const mags = new Float32Array(total);
    let maxMag = 0;
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        const gx =
          -blurred[i - w - 1] +
          blurred[i - w + 1] -
          2 * blurred[i - 1] +
          2 * blurred[i + 1] -
          blurred[i + w - 1] +
          blurred[i + w + 1];
        const gy =
          -blurred[i - w - 1] -
          2 * blurred[i - w] -
          blurred[i - w + 1] +
          blurred[i + w - 1] +
          2 * blurred[i + w] +
          blurred[i + w + 1];
        const mag = Math.hypot(gx, gy);
        mags[i] = mag;
        if (mag > maxMag) maxMag = mag;
      }
    }
    const edgeThresh = Math.max(45, maxMag * 0.28);
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        if (mags[y * w + x] >= edgeThresh) {
          candidatePoints.push({ x, y });
        }
      }
    }
  }

  if (candidatePoints.length < 20) {
    return [...DEFAULT_INSET_CORNERS] as QuadCorners;
  }

  // Extract extreme corners via sum/diff projections
  let tl = candidatePoints[0];
  let tr = candidatePoints[0];
  let br = candidatePoints[0];
  let bl = candidatePoints[0];

  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;

  for (const pt of candidatePoints) {
    const sum = pt.x + pt.y;
    const diff = pt.x - pt.y;
    if (sum < minSum) {
      minSum = sum;
      tl = pt;
    }
    if (sum > maxSum) {
      maxSum = sum;
      br = pt;
    }
    if (diff > maxDiff) {
      maxDiff = diff;
      tr = pt;
    }
    if (diff < minDiff) {
      minDiff = diff;
      bl = pt;
    }
  }

  const normalized: QuadCorners = [
    { x: clamp(tl.x / (w - 1), 0, 1), y: clamp(tl.y / (h - 1), 0, 1) },
    { x: clamp(tr.x / (w - 1), 0, 1), y: clamp(tr.y / (h - 1), 0, 1) },
    { x: clamp(br.x / (w - 1), 0, 1), y: clamp(br.y / (h - 1), 0, 1) },
    { x: clamp(bl.x / (w - 1), 0, 1), y: clamp(bl.y / (h - 1), 0, 1) },
  ];

  const area = quadArea(normalized);
  if (!isConvexQuad(normalized) || area < 0.14 || area > 0.97) {
    return [...DEFAULT_INSET_CORNERS] as QuadCorners;
  }

  return normalized;
}

function buildIntegralImage(values: Float32Array, w: number, h: number): Float64Array {
  const stride = w + 1;
  const sat = new Float64Array(stride * (h + 1));
  for (let y = 1; y <= h; y++) {
    let rowSum = 0;
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    const srcOff = (y - 1) * w;
    for (let x = 1; x <= w; x++) {
      rowSum += values[srcOff + x - 1];
      sat[rowOff + x] = sat[prevOff + x] + rowSum;
    }
  }
  return sat;
}

function queryLocalMean(
  sat: Float64Array,
  w: number,
  h: number,
  x: number,
  y: number,
  radius: number,
): number {
  const stride = w + 1;
  const x0 = Math.max(0, x - radius);
  const y0 = Math.max(0, y - radius);
  const x1 = Math.min(w - 1, x + radius);
  const y1 = Math.min(h - 1, y + radius);

  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  const sum =
    sat[(y1 + 1) * stride + (x1 + 1)] -
    sat[y0 * stride + (x1 + 1)] -
    sat[(y1 + 1) * stride + x0] +
    sat[y0 * stride + x0];

  return sum / area;
}

/**
 * Applies CamScanner-style document enhancement filters in-place on an RGBA pixel buffer.
 */
export function applyScanFilterToBuffer(
  buf: RawImageBuffer,
  adjustments: Pick<ScanAdjustments, 'filter' | 'brightness' | 'contrast'>,
): RawImageBuffer {
  const { width: w, height: h, data } = buf;
  const { filter, brightness, contrast } = adjustments;
  const total = w * h;

  if (filter === 'bw') {
    const lum = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      lum[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    const sat = buildIntegralImage(lum, w, h);
    const radius = Math.max(8, Math.round(Math.min(w, h) / 26));
    // Sensitivity adjusted by user brightness/contrast
    const threshFactor = clamp(0.88 - brightness * 0.0022 + contrast * 0.0018, 0.72, 0.96);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const mean = queryLocalMean(sat, w, h, x, y, radius);
        const cutoff = mean * threshFactor;
        const val = lum[idx];
        // Soft 14-level transition ramp around cutoff keeps text edges anti-aliased and legible
        let out: number;
        if (val <= cutoff - 10) {
          out = 18;
        } else if (val >= cutoff + 6) {
          out = 255;
        } else {
          const t = (val - (cutoff - 10)) / 16;
          out = Math.round(18 + t * (255 - 18));
        }
        const p = idx * 4;
        data[p] = out;
        data[p + 1] = out;
        data[p + 2] = out;
        data[p + 3] = 255;
      }
    }
    return buf;
  }

  if (filter === 'magic' || filter === 'grayscale' || filter === 'lighten') {
    const lum = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      lum[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    const sat = buildIntegralImage(lum, w, h);
    const radius = Math.max(14, Math.round(Math.min(w, h) / 14));

    const brightShift = brightness * 1.4;
    const contrastScale = 1 + contrast * 0.015;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p = idx * 4;
        const localMean = queryLocalMean(sat, w, h, x, y, radius);

        if (filter === 'magic') {
          // Normalize uneven lighting so paper becomes clean white while ink/stamps stay vivid
          const bgEst = Math.max(localMean * 1.05, 90);
          const gain = 255 / bgEst;
          let r = data[p] * gain;
          let g = data[p + 1] * gain;
          let b = data[p + 2] * gain;

          // Subtle contrast & saturation boost
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          const satBoost = 1.18;
          r = l + (r - l) * satBoost;
          g = l + (g - l) * satBoost;
          b = l + (b - l) * satBoost;

          // S-like document contrast & clean white clipping
          const c = 1.22 * contrastScale;
          r = (r - 128) * c + 132 + brightShift;
          g = (g - 128) * c + 132 + brightShift;
          b = (b - 128) * c + 132 + brightShift;

          // Whiten near-white paper grain cleanly
          if (r > 230 && g > 230 && b > 230) {
            r = 255;
            g = 255;
            b = 255;
          }

          data[p] = clamp(Math.round(r), 0, 255);
          data[p + 1] = clamp(Math.round(g), 0, 255);
          data[p + 2] = clamp(Math.round(b), 0, 255);
        } else if (filter === 'grayscale') {
          const bgEst = Math.max(localMean * 1.06, 95);
          let v = (lum[idx] / bgEst) * 255;
          const c = 1.32 * contrastScale;
          v = (v - 128) * c + 134 + brightShift;
          if (v > 232) v = 255;
          const out = clamp(Math.round(v), 0, 255);
          data[p] = out;
          data[p + 1] = out;
          data[p + 2] = out;
        } else {
          // lighten: gentle brightening and clean contrast
          const bgEst = Math.max(localMean * 1.12, 115);
          const gain = clamp(255 / bgEst, 1.0, 1.65);
          const c = 1.08 * contrastScale;
          const r = (data[p] * gain - 128) * c + 132 + brightShift;
          const g = (data[p + 1] * gain - 128) * c + 132 + brightShift;
          const b = (data[p + 2] * gain - 128) * c + 132 + brightShift;
          data[p] = clamp(Math.round(r), 0, 255);
          data[p + 1] = clamp(Math.round(g), 0, 255);
          data[p + 2] = clamp(Math.round(b), 0, 255);
        }
        data[p + 3] = 255;
      }
    }
    return buf;
  }

  // 'original' with optional brightness/contrast adjustments
  if (brightness !== 0 || contrast !== 0) {
    const brightShift = brightness * 1.5;
    const c = 1 + contrast * 0.015;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      data[p] = clamp(Math.round((data[p] - 128) * c + 128 + brightShift), 0, 255);
      data[p + 1] = clamp(Math.round((data[p + 1] - 128) * c + 128 + brightShift), 0, 255);
      data[p + 2] = clamp(Math.round((data[p + 2] - 128) * c + 128 + brightShift), 0, 255);
    }
  }

  return buf;
}

export function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar sumber scan.'));
    img.src = url;
  });
}

/**
 * Runs auto-corner detection directly on an HTMLImageElement using a fast downsampled canvas.
 */
export function detectCornersFromImage(img: HTMLImageElement): QuadCorners {
  const maxDim = 320;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(24, Math.round(img.naturalWidth * scale));
  const h = Math.max(24, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [...DEFAULT_INSET_CORNERS] as QuadCorners;

  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  canvas.width = 0;
  canvas.height = 0;

  return detectDocumentCornersFromBuffer({
    data: imgData.data,
    width: w,
    height: h,
  });
}

export interface RenderedScanOutput {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Renders a perspective-warped, rotated, and enhanced document scan to a JPEG Blob.
 */
export async function renderScannedPageToBlob(
  sourceUrl: string,
  corners: QuadCorners,
  adjustments: ScanAdjustments,
  options: { maxDim?: number; quality?: number } = {},
): Promise<RenderedScanOutput> {
  const { maxDim = 1800, quality = 0.9 } = options;
  const img = await loadImageFromUrl(sourceUrl);

  // Draw source at capped working resolution so large 12MP phone photos stay fast in JS
  const srcMax = Math.max(maxDim, 2000);
  const srcScale = Math.min(1, srcMax / Math.max(img.naturalWidth, img.naturalHeight));
  const srcW = Math.max(1, Math.round(img.naturalWidth * srcScale));
  const srcH = Math.max(1, Math.round(img.naturalHeight * srcScale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('Gagal membuat konteks canvas untuk pemrosesan scan.');
  srcCtx.drawImage(img, 0, 0, srcW, srcH);
  const srcImageData = srcCtx.getImageData(0, 0, srcW, srcH);
  srcCanvas.width = 0;
  srcCanvas.height = 0;

  const { width: warpW, height: warpH } = computeWarpedDimensions(srcW, srcH, corners, maxDim);
  const warped = warpPerspectiveBuffer(
    { data: srcImageData.data, width: srcW, height: srcH },
    corners,
    warpW,
    warpH,
  );

  applyScanFilterToBuffer(warped, adjustments);

  const workCanvas = document.createElement('canvas');
  workCanvas.width = warpW;
  workCanvas.height = warpH;
  const workCtx = workCanvas.getContext('2d');
  if (!workCtx) throw new Error('Gagal membuat canvas hasil scan.');
  const outImageData = workCtx.createImageData(warpW, warpH);
  outImageData.data.set(warped.data);
  workCtx.putImageData(outImageData, 0, 0);

  let finalCanvas = workCanvas;
  let finalW = warpW;
  let finalH = warpH;

  if (adjustments.rotation !== 0) {
    const swapped = adjustments.rotation === 90 || adjustments.rotation === 270;
    finalW = swapped ? warpH : warpW;
    finalH = swapped ? warpW : warpH;
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width = finalW;
    rotCanvas.height = finalH;
    const rotCtx = rotCanvas.getContext('2d');
    if (!rotCtx) {
      workCanvas.width = 0;
      workCanvas.height = 0;
      throw new Error('Gagal merotasi hasil scan.');
    }
    rotCtx.translate(finalW / 2, finalH / 2);
    rotCtx.rotate((adjustments.rotation * Math.PI) / 180);
    rotCtx.drawImage(workCanvas, -warpW / 2, -warpH / 2);
    workCanvas.width = 0;
    workCanvas.height = 0;
    finalCanvas = rotCanvas;
  }

  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      finalCanvas.toBlob(
        (b) => {
          if (!b) reject(new Error('Gagal menyimpan gambar hasil scan.'));
          else resolve(b);
        },
        'image/jpeg',
        clamp(quality, 0.5, 0.96),
      );
    });
    return { blob, width: finalW, height: finalH };
  } finally {
    finalCanvas.width = 0;
    finalCanvas.height = 0;
  }
}

export interface ScanPagePdfInput {
  sourceUrl: string;
  corners: QuadCorners;
  adjustments: ScanAdjustments;
}

export interface ExportScanPdfOptions {
  pageSize: PdfPageSize;
  margin: PdfMargin;
  quality: number;
  outputName?: string;
  onProgress?: (percent: number, stage: string) => void;
}

export interface ExportScanPdfResult {
  blob: Blob;
  pageCount: number;
  size: number;
  filename: string;
}

const SCAN_MARGIN_PT: Record<PdfMargin, number> = {
  none: 0,
  small: 18,
  normal: 36,
};

export async function exportScannedPagesToPdf(
  pages: ScanPagePdfInput[],
  options: ExportScanPdfOptions,
): Promise<ExportScanPdfResult> {
  if (pages.length === 0) {
    throw new Error('Scan atau tambahkan minimal 1 halaman dokumen terlebih dahulu.');
  }

  const pdfDoc = await PDFDocument.create();
  const margin = SCAN_MARGIN_PT[options.margin];

  for (let i = 0; i < pages.length; i++) {
    const item = pages[i];
    const pct = Math.round(((i + 0.4) / pages.length) * 86);
    options.onProgress?.(pct, `Memproses halaman scan ${i + 1} dari ${pages.length}...`);

    const rendered = await renderScannedPageToBlob(item.sourceUrl, item.corners, item.adjustments, {
      maxDim: 1800,
      quality: options.quality,
    });

    const jpgBytes = new Uint8Array(await rendered.blob.arrayBuffer());
    const embedded = await pdfDoc.embedJpg(jpgBytes);

    let pageW: number;
    let pageH: number;

    if (options.pageSize === 'fit') {
      pageW = rendered.width * 0.5 + margin * 2;
      pageH = rendered.height * 0.5 + margin * 2;
    } else {
      const [baseW, baseH] = options.pageSize === 'a4' ? PageSizes.A4 : PageSizes.Letter;
      const isLandscape = rendered.width > rendered.height;
      pageW = isLandscape ? baseH : baseW;
      pageH = isLandscape ? baseW : baseH;
    }

    const page = pdfDoc.addPage([pageW, pageH]);
    const availW = Math.max(1, pageW - margin * 2);
    const availH = Math.max(1, pageH - margin * 2);
    const scale = Math.min(availW / rendered.width, availH / rendered.height);
    const drawW = rendered.width * scale;
    const drawH = rendered.height * scale;

    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  options.onProgress?.(94, 'Menyusun dokumen PDF hasil scan...');
  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  const filename = sanitizePdfFilename(options.outputName || 'hasil-scan.pdf', 'hasil-scan.pdf');
  options.onProgress?.(100, 'PDF hasil scan berhasil dibuat!');

  return {
    blob: new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }),
    pageCount: pages.length,
    size: pdfBytes.byteLength,
    filename,
  };
}
