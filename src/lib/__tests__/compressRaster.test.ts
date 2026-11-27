import { describe, expect, it, vi } from 'vitest';
import { PDFDocument, PageSizes } from 'pdf-lib';

// Minimal valid 1x1 JPEG bytes (generated standard JFIF)
const TINY_JPG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function tinyJpgWithPadding(paddingBytes: number): Uint8Array {
  const raw = Uint8Array.from(atob(TINY_JPG_BASE64), (c) => c.charCodeAt(0));
  // Append JPEG comment / trailing bytes? Better: insert a valid COM marker (0xFF 0xFE) before SOS/EOI,
  // or keep exact JPEG + test size scaling via multiple pages / metadata.
  // Actually pdf-lib embeds raw JPEG bytes directly without re-encoding, so adding a valid COM segment works cleanly!
  const out = new Uint8Array(raw.length + paddingBytes);
  // Copy SOI (2 bytes)
  out[0] = raw[0];
  out[1] = raw[1];
  let offset = 2;
  let remaining = paddingBytes;
  while (remaining > 0) {
    // Each COM segment can hold up to 65531 payload bytes (length field includes 2 length bytes)
    const segTotal = Math.min(remaining, 65000);
    if (segTotal < 4) {
      // Pad with 0xFF fill bytes before marker
      for (let i = 0; i < segTotal; i++) out[offset++] = 0xff;
      remaining -= segTotal;
      continue;
    }
    const lenField = segTotal - 2;
    out[offset++] = 0xff;
    out[offset++] = 0xfe;
    out[offset++] = (lenField >> 8) & 0xff;
    out[offset++] = lenField & 0xff;
    for (let i = 0; i < lenField - 2; i++) out[offset++] = 0x41;
    remaining -= segTotal;
  }
  out.set(raw.slice(2), offset);
  return out;
}

vi.mock('../pdfWorker', () => ({
  loadPdfJsDocument: vi.fn(async () => ({
    numPages: 2,
    destroy: vi.fn(async () => {}),
  })),
  renderPageToCanvas: vi.fn(async (_doc: unknown, _page: number, dpi: number) => ({
    canvas: { width: dpi, height: dpi } as unknown as HTMLCanvasElement,
    widthPt: PageSizes.A4[0],
    heightPt: PageSizes.A4[1],
  })),
  canvasToJpegBytes: vi.fn(async (canvas: { width: number }, quality: number) => {
    // Simulate realistic JPEG size proportional to DPI^2 * quality
    const dpi = canvas.width;
    const simulatedPayload = Math.max(500, Math.round((dpi * dpi * quality) / 2));
    return tinyJpgWithPadding(simulatedPayload);
  }),
  releaseCanvases: vi.fn(),
}));

import { compressPdfToTarget } from '../compressPdf';

async function makeHeavyPdfFile(): Promise<File> {
  const doc = await PDFDocument.create();
  const bigJpg = tinyJpgWithPadding(120 * 1024);
  const embedded = await doc.embedJpg(bigJpg);
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage(PageSizes.A4);
    page.drawImage(embedded, { x: 0, y: 0, width: 200, height: 200 });
  }
  const bytes = await doc.save();
  return new File([new Uint8Array(bytes)], 'heavy.pdf', { type: 'application/pdf' });
}

describe('compressPdfToTarget adaptive raster binary search', () => {
  it('reduces a large PDF to fit within targetBytes using binary search', async () => {
    const heavyFile = await makeHeavyPdfFile();
    expect(heavyFile.size).toBeGreaterThan(100 * 1024);

    const targetBytes = 20 * 1024; // 20 KB
    const result = await compressPdfToTarget(heavyFile, { targetBytes });

    expect(result.targetMet).toBe(true);
    expect(result.method).toBe('raster');
    expect(result.finalSize).toBeLessThanOrEqual(targetBytes);
    expect(result.finalSize).toBeLessThan(heavyFile.size);
    expect(result.dpi).toBeDefined();
    expect(result.quality).toBeDefined();

    // Ensure output is a valid readable PDF with 2 pages
    const parsed = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(parsed.getPageCount()).toBe(2);
  });

  it('returns smallest achievable PDF with targetMet=false when target is unrealistically tiny', async () => {
    const heavyFile = await makeHeavyPdfFile();
    const tinyTarget = 1200; // 1.2 KB — impossible for 2 pages

    const result = await compressPdfToTarget(heavyFile, { targetBytes: tinyTarget });
    expect(result.targetMet).toBe(false);
    expect(result.finalSize).toBeLessThan(heavyFile.size);
  });
});
