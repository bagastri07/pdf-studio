import { PDFDocument } from 'pdf-lib';
import { parsePageRanges, sanitizePdfFilename } from './format';

export interface MergePdfInputItem {
  id: string;
  file: File;
  pageCount: number;
  pageRange: string;
}

export interface MergePdfOptions {
  outputName?: string;
  onProgress?: (percent: number, stage: string) => void;
}

export interface MergePdfResult {
  blob: Blob;
  totalPages: number;
  totalFiles: number;
  size: number;
  filename: string;
}

export async function inspectPdfPageCount(file: File): Promise<number> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: false });
    return doc.getPageCount();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('encrypted')) {
      throw new Error(`"${file.name}" dilindungi kata sandi dan tidak dapat digabungkan.`);
    }
    throw new Error(`"${file.name}" bukan file PDF yang valid atau file rusak.`);
  }
}

export async function mergePdfFiles(
  items: MergePdfInputItem[],
  options: MergePdfOptions = {},
): Promise<MergePdfResult> {
  if (items.length < 2) {
    throw new Error('Tambahkan minimal 2 file PDF untuk digabungkan.');
  }

  const mergedDoc = await PDFDocument.create();
  let totalPages = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const pct = Math.round(((i + 0.5) / items.length) * 85);
    options.onProgress?.(pct, `Menggabungkan file ${i + 1} dari ${items.length}: ${item.file.name}`);

    const bytes = new Uint8Array(await item.file.arrayBuffer());
    const srcDoc = await PDFDocument.load(bytes, { ignoreEncryption: false });
    const indices = parsePageRanges(item.pageRange, srcDoc.getPageCount());

    if (indices.length === 0) continue;

    const copiedPages = await mergedDoc.copyPages(srcDoc, indices);
    for (const page of copiedPages) {
      mergedDoc.addPage(page);
      totalPages++;
    }
  }

  if (totalPages === 0) {
    throw new Error('Tidak ada halaman yang dipilih untuk digabungkan.');
  }

  options.onProgress?.(95, 'Menyimpan file PDF gabungan...');
  const mergedBytes = await mergedDoc.save({ useObjectStreams: true });
  const filename = sanitizePdfFilename(options.outputName || 'merged-document.pdf', 'merged-document.pdf');
  options.onProgress?.(100, 'PDF berhasil digabungkan!');

  return {
    blob: new Blob([new Uint8Array(mergedBytes)], { type: 'application/pdf' }),
    totalPages,
    totalFiles: items.length,
    size: mergedBytes.byteLength,
    filename,
  };
}
