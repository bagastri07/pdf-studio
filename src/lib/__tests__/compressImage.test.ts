import { afterEach, describe, expect, it, vi } from 'vitest';
import { compressImageToTarget, extensionForMime, labelForMime } from '../compressImage';

function makeDummyImageFile(name: string, sizeBytes: number, type = 'image/jpeg'): File {
  const bytes = new Uint8Array(sizeBytes);
  bytes.fill(0x55);
  return new File([bytes], name, { type });
}

describe('compressImageToTarget', () => {
  const origImage = globalThis.Image;
  const origDocument = globalThis.document;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    globalThis.Image = origImage;
    globalThis.document = origDocument;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  });

  function setupMockCanvasAndImage(naturalWidth = 2000, naturalHeight = 1500) {
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();

    class MockImage {
      naturalWidth = naturalWidth;
      naturalHeight = naturalHeight;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const mockDocument = {
      createElement: (tag: string) => {
        if (tag !== 'canvas') throw new Error(`Unexpected tag: ${tag}`);
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            fillStyle: '',
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
            fillRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toDataURL: (mime: string) =>
            mime === 'image/webp' ? 'data:image/webp;base64,AA==' : 'data:image/png;base64,AA==',
          toBlob: (cb: (b: Blob | null) => void, mime: string, quality?: number) => {
            const pixels = Math.max(1, canvas.width * canvas.height);
            let simulatedSize: number;
            if (mime === 'image/png') {
              simulatedSize = Math.max(2000, Math.round(pixels * 0.25));
            } else {
              const q = quality ?? 0.9;
              simulatedSize = Math.max(1500, Math.round(pixels * 0.12 * q));
            }
            cb(new Blob([new Uint8Array(simulatedSize)], { type: mime }));
          },
        };
        return canvas;
      },
    };
    globalThis.document = mockDocument as unknown as Document;
  }

  it('returns helper labels and extensions cleanly', () => {
    expect(extensionForMime('image/jpeg')).toBe('.jpg');
    expect(extensionForMime('image/webp')).toBe('.webp');
    expect(extensionForMime('image/png')).toBe('.png');
    expect(labelForMime('image/jpeg')).toBe('JPG');
    expect(labelForMime('image/webp')).toBe('WebP');
  });

  it('returns original untouched when file is already under targetBytes', async () => {
    setupMockCanvasAndImage(1000, 800);
    const smallFile = makeDummyImageFile('photo.jpg', 40 * 1024, 'image/jpeg');

    const res = await compressImageToTarget(smallFile, {
      targetBytes: 100 * 1024,
      format: 'auto',
    });

    expect(res.targetMet).toBe(true);
    expect(res.method).toBe('original');
    expect(res.finalSize).toBe(40 * 1024);
    expect(res.finalWidth).toBe(1000);
    expect(res.finalHeight).toBe(800);
  });

  it('binary-searches JPEG quality at full resolution to fit targetBytes', async () => {
    setupMockCanvasAndImage(2000, 1500);
    // At 2000x1500, simulatedSize = 3,000,000 * 0.12 * q = 360,000 * q
    // At q=0.16 => ~57.6 KB, at q=0.95 => ~342 KB. Target 180 KB should fit at full res around q~0.5!
    const largeFile = makeDummyImageFile('banner.jpg', 500 * 1024, 'image/jpeg');
    const targetBytes = 180 * 1024;

    const res = await compressImageToTarget(largeFile, {
      targetBytes,
      format: 'image/jpeg',
      outputName: 'banner-kecil',
    });

    expect(res.targetMet).toBe(true);
    expect(res.method).toBe('quality');
    expect(res.filename).toBe('banner-kecil.jpg');
    expect(res.finalWidth).toBe(2000);
    expect(res.finalHeight).toBe(1500);
    expect(res.finalSize).toBeLessThanOrEqual(targetBytes);
    expect(res.finalSize).toBeGreaterThan(targetBytes * 0.9);
  });

  it('downscales resolution automatically when min quality still exceeds targetBytes', async () => {
    setupMockCanvasAndImage(2000, 1500);
    // Full res minQ=0.16 gives ~57.6 KB; target 25 KB forces resize!
    const largeFile = makeDummyImageFile('huge.jpg', 800 * 1024, 'image/jpeg');
    const targetBytes = 25 * 1024;

    const res = await compressImageToTarget(largeFile, {
      targetBytes,
      format: 'image/jpeg',
      allowResize: true,
    });

    expect(res.targetMet).toBe(true);
    expect(res.method).toBe('resize');
    expect(res.finalWidth).toBeLessThan(2000);
    expect(res.finalHeight).toBeLessThan(1500);
    expect(res.finalSize).toBeLessThanOrEqual(targetBytes);
  });

  it('keeps original dimensions and reports targetMet=false when allowResize is false', async () => {
    setupMockCanvasAndImage(2000, 1500);
    const largeFile = makeDummyImageFile('strict.jpg', 800 * 1024, 'image/jpeg');
    const targetBytes = 10 * 1024;

    const res = await compressImageToTarget(largeFile, {
      targetBytes,
      format: 'image/jpeg',
      allowResize: false,
    });

    expect(res.targetMet).toBe(false);
    expect(res.finalWidth).toBe(2000);
    expect(res.finalHeight).toBe(1500);
    expect(res.finalSize).toBeLessThan(largeFile.size);
  });

  it('scales PNG losslessly to fit targetBytes when PNG output is selected', async () => {
    setupMockCanvasAndImage(1000, 1000);
    // At 1000x1000, PNG simulatedSize = 250,000 B. Target 80 KB => downscales cleanly.
    const pngFile = makeDummyImageFile('logo.png', 300 * 1024, 'image/png');
    const targetBytes = 80 * 1024;

    const res = await compressImageToTarget(pngFile, {
      targetBytes,
      format: 'image/png',
      allowResize: true,
    });

    expect(res.targetMet).toBe(true);
    expect(res.mimeType).toBe('image/png');
    expect(res.filename).toBe('logo-compressed.png');
    expect(res.finalSize).toBeLessThanOrEqual(targetBytes);
    expect(res.finalWidth).toBeLessThan(1000);
  });

  it('rejects target size smaller than 1 KB', async () => {
    const file = makeDummyImageFile('a.jpg', 50 * 1024, 'image/jpeg');
    await expect(compressImageToTarget(file, { targetBytes: 512 })).rejects.toThrow(/minimal 1 KB/i);
  });
});
