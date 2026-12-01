import { describe, expect, it } from 'vitest';
import {
  applyScanFilterToBuffer,
  computeHomography,
  computeWarpedDimensions,
  detectDocumentCornersFromBuffer,
  isConvexQuad,
  quadArea,
  warpPerspectiveBuffer,
  type QuadCorners,
  type RawImageBuffer,
} from '../scannerEngine';

function createBuffer(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number],
): RawImageBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

describe('scannerEngine geometry & homography', () => {
  it('validates convex vs non-convex (bow-tie) quads and computes area', () => {
    const convex: QuadCorners = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.15 },
      { x: 0.85, y: 0.9 },
      { x: 0.15, y: 0.85 },
    ];
    expect(isConvexQuad(convex)).toBe(true);
    expect(quadArea(convex)).toBeGreaterThan(0.5);

    const bowtie: QuadCorners = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.9, y: 0.1 },
      { x: 0.1, y: 0.9 },
    ];
    expect(isConvexQuad(bowtie)).toBe(false);
  });

  it('computes exact projective homography mapping destination corners to source trapezoid', () => {
    const srcPts: QuadCorners = [
      { x: 40, y: 30 },
      { x: 260, y: 50 },
      { x: 290, y: 370 },
      { x: 20, y: 350 },
    ];
    const outW = 200;
    const outH = 300;
    const h = computeHomography(outW, outH, srcPts);

    const dstCorners = [
      { x: 0, y: 0 },
      { x: outW, y: 0 },
      { x: outW, y: outH },
      { x: 0, y: outH },
    ];

    for (let i = 0; i < 4; i++) {
      const { x: u, y: v } = dstCorners[i];
      const denom = h[6] * u + h[7] * v + h[8];
      const mappedX = (h[0] * u + h[1] * v + h[2]) / denom;
      const mappedY = (h[3] * u + h[4] * v + h[5]) / denom;
      expect(mappedX).toBeCloseTo(srcPts[i].x, 4);
      expect(mappedY).toBeCloseTo(srcPts[i].y, 4);
    }
  });

  it('clamps warped output dimensions cleanly to maxDim while preserving ratio', () => {
    const corners: QuadCorners = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const dims = computeWarpedDimensions(4000, 3000, corners, 1600);
    expect(dims.width).toBe(1600);
    expect(dims.height).toBe(1200);
  });
});

describe('scannerEngine auto-detection, warp, and filters', () => {
  it('auto-detects corners of a bright document placed on a dark desk background', () => {
    const w = 160;
    const h = 120;
    // White rectangle from x=32..128 (0.2..0.8), y=24..96 (0.2..0.8) on dark wood desk
    const buf = createBuffer(w, h, (x, y) => {
      const insidePaper = x >= 32 && x <= 128 && y >= 24 && y <= 96;
      return insidePaper ? [235, 232, 226] : [35, 32, 30];
    });

    const detected = detectDocumentCornersFromBuffer(buf);
    expect(isConvexQuad(detected)).toBe(true);
    expect(detected[0].x).toBeGreaterThan(0.14);
    expect(detected[0].x).toBeLessThan(0.26);
    expect(detected[0].y).toBeGreaterThan(0.14);
    expect(detected[0].y).toBeLessThan(0.26);
    expect(detected[2].x).toBeGreaterThan(0.74);
    expect(detected[2].x).toBeLessThan(0.86);
    expect(detected[2].y).toBeGreaterThan(0.74);
    expect(detected[2].y).toBeLessThan(0.86);
  });

  it('warps a sub-region paper accurately without dark background bleed', () => {
    const buf = createBuffer(100, 100, (x, y) => {
      const inside = x >= 20 && x <= 80 && y >= 20 && y <= 80;
      return inside ? [240, 240, 240] : [10, 10, 10];
    });

    const corners: QuadCorners = [
      { x: 0.22, y: 0.22 },
      { x: 0.78, y: 0.22 },
      { x: 0.78, y: 0.78 },
      { x: 0.22, y: 0.78 },
    ];

    const warped = warpPerspectiveBuffer(buf, corners, 40, 40);
    // Center pixel should be paper white (240)
    const midIdx = (20 * 40 + 20) * 4;
    expect(warped.data[midIdx]).toBeGreaterThan(235);
    expect(warped.data[midIdx + 1]).toBeGreaterThan(235);
    expect(warped.data[midIdx + 2]).toBeGreaterThan(235);
  });

  it('enhances shadowed documents with B&W and Magic Color filters while keeping dark ink readable', () => {
    const makeShadowedDoc = () =>
      createBuffer(80, 80, (x, y) => {
        // Horizontal shadow gradient across the paper (left dim 135, right bright 225)
        const paperBase = Math.round(135 + (x / 80) * 90);
        // Dark ink line in the middle
        const isInk = x >= 35 && x <= 42 && y >= 20 && y <= 60;
        if (isInk) return [30, 35, 45];
        return [paperBase, paperBase - 4, paperBase - 10];
      });

    // B&W filter should turn shadowed paper white and keep ink very dark
    const bwBuf = applyScanFilterToBuffer(makeShadowedDoc(), {
      filter: 'bw',
      brightness: 0,
      contrast: 0,
    });
    const leftPaperIdx = (40 * 80 + 10) * 4;
    const inkIdx = (40 * 80 + 38) * 4;
    expect(bwBuf.data[leftPaperIdx]).toBeGreaterThan(235);
    expect(bwBuf.data[inkIdx]).toBeLessThan(60);

    // Magic Color filter should whiten the dim shadowed paper and keep ink dark
    const magicBuf = applyScanFilterToBuffer(makeShadowedDoc(), {
      filter: 'magic',
      brightness: 0,
      contrast: 0,
    });
    expect(magicBuf.data[leftPaperIdx]).toBeGreaterThan(220);
    expect(magicBuf.data[inkIdx]).toBeLessThan(110);

    // Grayscale filter should produce equal R=G=B channels
    const grayBuf = applyScanFilterToBuffer(makeShadowedDoc(), {
      filter: 'grayscale',
      brightness: 0,
      contrast: 0,
    });
    expect(grayBuf.data[inkIdx]).toBe(grayBuf.data[inkIdx + 1]);
    expect(grayBuf.data[inkIdx + 1]).toBe(grayBuf.data[inkIdx + 2]);
  });
});
