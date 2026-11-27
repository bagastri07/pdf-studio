import { describe, expect, it } from 'vitest';
import { PDFDocument, PageSizes } from 'pdf-lib';
import {
  formatBytes,
  parsePageRanges,
  parseTargetBytes,
  sanitizePdfFilename,
} from '../format';
import { inspectPdfPageCount, mergePdfFiles } from '../mergePdf';
import { compressPdfToTarget } from '../compressPdf';

async function makeSamplePdfFile(name: string, pages: number): Promise<File> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage(PageSizes.A4);
    page.drawText(`${name} - Page ${i + 1}`, { x: 50, y: 750, size: 18 });
  }
  const bytes = await doc.save();
  return new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });
}

describe('format utilities', () => {
  it('formats byte sizes cleanly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.50 MB');
  });

  it('converts target size inputs to bytes', () => {
    expect(parseTargetBytes(500, 'KB')).toBe(512000);
    expect(parseTargetBytes(2, 'MB')).toBe(2097152);
    expect(parseTargetBytes(-10, 'KB')).toBe(0);
  });

  it('parses valid page ranges and rejects invalid ones', () => {
    expect(parsePageRanges('', 4)).toEqual([0, 1, 2, 3]);
    expect(parsePageRanges('1-2, 4', 5)).toEqual([0, 1, 3]);
    expect(() => parsePageRanges('0-2', 5)).toThrow();
    expect(() => parsePageRanges('4-2', 5)).toThrow();
    expect(() => parsePageRanges('1, 99', 5)).toThrow();
    expect(() => parsePageRanges('abc', 5)).toThrow();
  });

  it('sanitizes output PDF filenames', () => {
    expect(sanitizePdfFilename('laporan akhir', 'out.pdf')).toBe('laporan akhir.pdf');
    expect(sanitizePdfFilename('doc:1/2.PDF', 'out.pdf')).toBe('doc-1-2.PDF');
    expect(sanitizePdfFilename('   ', 'fallback.pdf')).toBe('fallback.pdf');
  });
});

describe('mergePdfFiles', () => {
  it('inspects page count and merges PDFs with optional page ranges', async () => {
    const fileA = await makeSamplePdfFile('a.pdf', 3);
    const fileB = await makeSamplePdfFile('b.pdf', 2);

    expect(await inspectPdfPageCount(fileA)).toBe(3);
    expect(await inspectPdfPageCount(fileB)).toBe(2);

    const merged = await mergePdfFiles(
      [
        { id: '1', file: fileA, pageCount: 3, pageRange: '1, 3' },
        { id: '2', file: fileB, pageCount: 2, pageRange: '' },
      ],
      { outputName: 'gabungan' },
    );

    expect(merged.filename).toBe('gabungan.pdf');
    expect(merged.totalFiles).toBe(2);
    expect(merged.totalPages).toBe(4);

    const loadedMerged = await PDFDocument.load(await merged.blob.arrayBuffer());
    expect(loadedMerged.getPageCount()).toBe(4);
  });

  it('rejects merging fewer than 2 files', async () => {
    const fileA = await makeSamplePdfFile('single.pdf', 1);
    await expect(
      mergePdfFiles([{ id: '1', file: fileA, pageCount: 1, pageRange: '' }]),
    ).rejects.toThrow(/minimal 2/i);
  });
});

describe('compressPdfToTarget', () => {
  it('succeeds losslessly when PDF fits target size', async () => {
    const sample = await makeSamplePdfFile('sample.pdf', 2);
    const result = await compressPdfToTarget(sample, {
      targetBytes: 500 * 1024,
      outputName: 'hasil-kompres',
    });

    expect(result.targetMet).toBe(true);
    expect(result.finalSize).toBeLessThanOrEqual(500 * 1024);
    expect(result.filename).toBe('hasil-kompres.pdf');
    expect(result.pageCount).toBe(2);
    expect(['lossless', 'original']).toContain(result.method);
  });
});
