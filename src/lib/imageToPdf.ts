import { PDFDocument, PageSizes } from 'pdf-lib';
import { sanitizePdfFilename } from './format';

export type PdfPageSize = 'fit' | 'a4' | 'letter';
export type PdfOrientation = 'auto' | 'portrait' | 'landscape';
export type PdfMargin = 'none' | 'small' | 'normal';

export interface ImageInputItem {
  id: string;
  file: File;
  rotation: 0 | 90 | 180 | 270;
}

export interface ImageToPdfOptions {
  pageSize: PdfPageSize;
  orientation: PdfOrientation;
  margin: PdfMargin;
  quality: number; // 0.5 - 1.0
  outputName?: string;
  onProgress?: (percent: number, stage: string) => void;
}

export interface ImageToPdfResult {
  blob: Blob;
  pageCount: number;
  size: number;
  filename: string;
}

const MARGIN_PT: Record<PdfMargin, number> = {
  none: 0,
  small: 20,
  normal: 40,
};

function loadHtmlImage(file: File): Promise<HTMLImageElement> {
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

async function normalizeImageForPdf(
  file: File,
  rotation: 0 | 90 | 180 | 270,
  quality: number,
): Promise<{ bytes: Uint8Array; format: 'jpg' | 'png'; width: number; height: number }> {
  const isPng = file.type === 'image/png';
  const isJpeg = file.type === 'image/jpeg' || file.type === 'image/jpg';

  // Fast path: direct embed when unrotated and no re-compression needed
  if (rotation === 0 && ((isPng && quality >= 0.99) || (isJpeg && quality >= 0.99))) {
    const img = await loadHtmlImage(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    return {
      bytes,
      format: isPng ? 'png' : 'jpg',
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
  }

  const img = await loadHtmlImage(file);
  const swapped = rotation === 90 || rotation === 270;
  const outWidth = swapped ? img.naturalHeight : img.naturalWidth;
  const outHeight = swapped ? img.naturalWidth : img.naturalHeight;

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal membuat konteks canvas untuk memproses gambar.');
  }

  const preservePng = isPng && quality >= 0.99;
  if (!preservePng) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outWidth, outHeight);
  }

  ctx.save();
  ctx.translate(outWidth / 2, outHeight / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.restore();

  const mime = preservePng ? 'image/png' : 'image/jpeg';
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) reject(new Error(`Gagal memproses gambar "${file.name}".`));
        else resolve(b);
      },
      mime,
      preservePng ? undefined : Math.min(0.98, Math.max(0.4, quality)),
    );
  });

  canvas.width = 0;
  canvas.height = 0;

  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    format: preservePng ? 'png' : 'jpg',
    width: outWidth,
    height: outHeight,
  };
}

function resolvePageDimensions(
  imgWidth: number,
  imgHeight: number,
  pageSize: PdfPageSize,
  orientation: PdfOrientation,
  margin: number,
): [number, number] {
  if (pageSize === 'fit') {
    // Convert px to pt assuming 96 DPI -> 72 pt/in (0.75) while keeping crisp proportion
    const ptW = imgWidth * 0.75 + margin * 2;
    const ptH = imgHeight * 0.75 + margin * 2;
    return [ptW, ptH];
  }

  const [baseW, baseH] = pageSize === 'a4' ? PageSizes.A4 : PageSizes.Letter;
  const isImageLandscape = imgWidth > imgHeight;
  const wantLandscape =
    orientation === 'landscape' || (orientation === 'auto' && isImageLandscape);

  return wantLandscape ? [baseH, baseW] : [baseW, baseH];
}

export async function convertImagesToPdf(
  items: ImageInputItem[],
  options: ImageToPdfOptions,
): Promise<ImageToPdfResult> {
  if (items.length === 0) {
    throw new Error('Tambahkan minimal satu gambar terlebih dahulu.');
  }

  const pdfDoc = await PDFDocument.create();
  const margin = MARGIN_PT[options.margin];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const pct = Math.round(((i + 0.5) / items.length) * 85);
    options.onProgress?.(pct, `Memproses gambar ${i + 1} dari ${items.length}: ${item.file.name}`);

    const normalized = await normalizeImageForPdf(item.file, item.rotation, options.quality);
    const embedded =
      normalized.format === 'png'
        ? await pdfDoc.embedPng(normalized.bytes)
        : await pdfDoc.embedJpg(normalized.bytes);

    const [pageW, pageH] = resolvePageDimensions(
      normalized.width,
      normalized.height,
      options.pageSize,
      options.orientation,
      margin,
    );

    const page = pdfDoc.addPage([pageW, pageH]);
    const availW = Math.max(1, pageW - margin * 2);
    const availH = Math.max(1, pageH - margin * 2);

    const scale = Math.min(availW / normalized.width, availH / normalized.height);
    const drawW = normalized.width * scale;
    const drawH = normalized.height * scale;
    const x = (pageW - drawW) / 2;
    const y = (pageH - drawH) / 2;

    page.drawImage(embedded, {
      x,
      y,
      width: drawW,
      height: drawH,
    });
  }

  options.onProgress?.(95, 'Menyusun dokumen PDF...');
  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  const filename = sanitizePdfFilename(options.outputName || 'images-to-pdf.pdf', 'images-to-pdf.pdf');
  options.onProgress?.(100, 'PDF berhasil dibuat!');

  return {
    blob: new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }),
    pageCount: items.length,
    size: pdfBytes.byteLength,
    filename,
  };
}
