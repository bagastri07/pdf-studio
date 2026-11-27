import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { convertImagesToPdf } from '../imageToPdf';

// Minimal valid 1x1 red PNG
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function makePngFile(name: string): File {
  const bytes = Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type: 'image/png' });
}

describe('convertImagesToPdf', () => {
  const origImage = globalThis.Image;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    globalThis.Image = origImage;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  });

  it('converts multiple PNG images into a valid multi-page A4 PDF', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();

    class MockImage {
      naturalWidth = 800;
      naturalHeight = 600;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const result = await convertImagesToPdf(
      [
        { id: '1', file: makePngFile('img1.png'), rotation: 0 },
        { id: '2', file: makePngFile('img2.png'), rotation: 0 },
      ],
      {
        pageSize: 'a4',
        orientation: 'auto',
        margin: 'small',
        quality: 1.0,
        outputName: 'foto-dokumen',
      },
    );

    expect(result.filename).toBe('foto-dokumen.pdf');
    expect(result.pageCount).toBe(2);
    expect(result.size).toBeGreaterThan(0);

    const doc = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(doc.getPageCount()).toBe(2);
    // 800x600 is landscape, orientation='auto' -> A4 landscape [841.89, 595.28]
    const firstSize = doc.getPage(0).getSize();
    expect(Math.round(firstSize.width)).toBe(Math.round(PageSizes.A4[1]));
    expect(Math.round(firstSize.height)).toBe(Math.round(PageSizes.A4[0]));
  });

  it('rejects empty image lists', async () => {
    await expect(
      convertImagesToPdf([], {
        pageSize: 'a4',
        orientation: 'auto',
        margin: 'small',
        quality: 0.9,
      }),
    ).rejects.toThrow(/minimal satu gambar/i);
  });
});
