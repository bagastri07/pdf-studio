import { PDFDocument } from 'pdf-lib';
import {
  canvasToJpegBytes,
  loadPdfJsDocument,
  releaseCanvases,
  renderPageToCanvas,
  type RenderedPageCanvas,
} from './pdfWorker';
import { sanitizePdfFilename, stripExtension } from './format';

export interface CompressProgress {
  percent: number;
  stage: string;
}

export interface CompressOptions {
  targetBytes: number;
  grayscale?: boolean;
  outputName?: string;
  signal?: AbortSignal;
  onProgress?: (progress: CompressProgress) => void;
}

export interface CompressResult {
  blob: Blob;
  originalSize: number;
  finalSize: number;
  targetSize: number;
  targetMet: boolean;
  method: 'original' | 'lossless' | 'raster';
  dpi?: number;
  quality?: number;
  pageCount: number;
  filename: string;
}

const DPI_TIERS = [150, 120, 96, 72, 56, 42];
const MIN_QUALITY = 0.18;
const MAX_QUALITY = 0.9;
const CACHE_PAGE_LIMIT = 24;

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Proses kompresi dibatalkan.', 'AbortError');
  }
}

async function optimizeLossless(originalBytes: Uint8Array): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const srcDoc = await PDFDocument.load(originalBytes, { ignoreEncryption: false });
  const pageCount = srcDoc.getPageCount();
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
  for (const page of copied) {
    outDoc.addPage(page);
  }
  const bytes = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
  return { bytes, pageCount };
}

async function buildPdfFromCanvases(
  renderedPages: RenderedPageCanvas[],
  quality: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  for (const item of renderedPages) {
    checkAborted(signal);
    const jpegBytes = await canvasToJpegBytes(item.canvas, quality);
    const jpgImage = await outDoc.embedJpg(jpegBytes);
    const page = outDoc.addPage([item.widthPt, item.heightPt]);
    page.drawImage(jpgImage, {
      x: 0,
      y: 0,
      width: item.widthPt,
      height: item.heightPt,
    });
  }
  return outDoc.save({ useObjectStreams: true, addDefaultPage: false });
}

async function buildPdfStreaming(
  pdfDoc: Awaited<ReturnType<typeof loadPdfJsDocument>>,
  pageCount: number,
  dpi: number,
  quality: number,
  grayscale: boolean,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  for (let p = 1; p <= pageCount; p++) {
    checkAborted(signal);
    const rendered = await renderPageToCanvas(pdfDoc, p, dpi, grayscale);
    try {
      const jpegBytes = await canvasToJpegBytes(rendered.canvas, quality);
      const jpgImage = await outDoc.embedJpg(jpegBytes);
      const page = outDoc.addPage([rendered.widthPt, rendered.heightPt]);
      page.drawImage(jpgImage, {
        x: 0,
        y: 0,
        width: rendered.widthPt,
        height: rendered.heightPt,
      });
    } finally {
      rendered.canvas.width = 0;
      rendered.canvas.height = 0;
    }
  }
  return outDoc.save({ useObjectStreams: true, addDefaultPage: false });
}

function selectInitialTierIndex(targetBytes: number, pageCount: number): number {
  const bytesPerPage = targetBytes / Math.max(1, pageCount);
  if (bytesPerPage >= 180 * 1024) return 0; // 150 DPI
  if (bytesPerPage >= 95 * 1024) return 1;  // 120 DPI
  if (bytesPerPage >= 50 * 1024) return 2;  // 96 DPI
  if (bytesPerPage >= 25 * 1024) return 3;  // 72 DPI
  return 4; // 56 DPI
}

export async function compressPdfToTarget(
  file: File,
  options: CompressOptions,
): Promise<CompressResult> {
  const { targetBytes, grayscale = false, signal, onProgress } = options;
  if (!Number.isFinite(targetBytes) || targetBytes < 1024) {
    throw new Error('Target ukuran minimal 1 KB.');
  }

  checkAborted(signal);
  const filename = sanitizePdfFilename(
    options.outputName || `${stripExtension(file.name)}-compressed.pdf`,
    'compressed.pdf',
  );

  onProgress?.({ percent: 5, stage: 'Membaca dokumen PDF...' });
  const originalBytes = new Uint8Array(await file.arrayBuffer());
  const originalSize = originalBytes.byteLength;

  checkAborted(signal);
  onProgress?.({ percent: 15, stage: 'Mencoba optimasi lossless (tanpa menurunkan kualitas)...' });

  let losslessBytes: Uint8Array | null = null;
  let pageCount = 0;

  try {
    const lossless = await optimizeLossless(originalBytes);
    losslessBytes = lossless.bytes;
    pageCount = lossless.pageCount;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('encrypted')) {
      throw new Error('PDF ini terenkripsi / dilindungi kata sandi dan tidak dapat diproses.');
    }
    // Fall back to pdfjs page inspection if pdf-lib had trouble with exotic PDF structures
  }

  // Already below target without rasterization
  if (losslessBytes && losslessBytes.byteLength <= targetBytes && losslessBytes.byteLength <= originalSize) {
    onProgress?.({ percent: 100, stage: 'Selesai dengan optimasi lossless!' });
    return {
      blob: new Blob([new Uint8Array(losslessBytes)], { type: 'application/pdf' }),
      originalSize,
      finalSize: losslessBytes.byteLength,
      targetSize: targetBytes,
      targetMet: true,
      method: 'lossless',
      pageCount,
      filename,
    };
  }

  if (originalSize <= targetBytes) {
    onProgress?.({ percent: 100, stage: 'Ukuran PDF sudah sesuai target.' });
    return {
      blob: new Blob([originalBytes], { type: 'application/pdf' }),
      originalSize,
      finalSize: originalSize,
      targetSize: targetBytes,
      targetMet: true,
      method: 'original',
      pageCount: pageCount || 1,
      filename,
    };
  }

  checkAborted(signal);
  onProgress?.({ percent: 22, stage: 'Memuat halaman PDF untuk kompresi adaptif...' });
  const pdfJsDoc = await loadPdfJsDocument(originalBytes);
  pageCount = pdfJsDoc.numPages;

  let smallestBytes: Uint8Array =
    losslessBytes && losslessBytes.byteLength < originalSize ? losslessBytes : originalBytes;
  let smallestMeta: { method: 'original' | 'lossless' | 'raster'; dpi?: number; quality?: number } =
    losslessBytes && losslessBytes.byteLength < originalSize
      ? { method: 'lossless' }
      : { method: 'original' };

  const startTierIdx = selectInitialTierIndex(targetBytes, pageCount);
  const tiersToTry = DPI_TIERS.slice(startTierIdx);
  const useCanvasCache = pageCount <= CACHE_PAGE_LIMIT;

  try {
    for (let t = 0; t < tiersToTry.length; t++) {
      checkAborted(signal);
      const dpi = tiersToTry[t];
      const basePercent = 25 + Math.round((t / tiersToTry.length) * 65);
      onProgress?.({
        percent: basePercent,
        stage: `Merender ${pageCount} halaman pada ${dpi} DPI...`,
      });

      let cachedCanvases: RenderedPageCanvas[] | null = null;
      const encodeAtQuality = async (q: number): Promise<Uint8Array> => {
        if (cachedCanvases) {
          return buildPdfFromCanvases(cachedCanvases, q, signal);
        }
        return buildPdfStreaming(pdfJsDoc, pageCount, dpi, q, grayscale, signal);
      };

      try {
        if (useCanvasCache) {
          cachedCanvases = [];
          for (let p = 1; p <= pageCount; p++) {
            checkAborted(signal);
            const rendered = await renderPageToCanvas(pdfJsDoc, p, dpi, grayscale);
            cachedCanvases.push(rendered);
          }
        }

        // First probe minimum quality for this tier
        onProgress?.({
          percent: Math.min(92, basePercent + 8),
          stage: `Mengecek batas ukuran pada ${dpi} DPI...`,
        });
        const minQualityForTier = t === tiersToTry.length - 1 ? 0.12 : MIN_QUALITY;
        const minCandidate = await encodeAtQuality(minQualityForTier);

        if (minCandidate.byteLength < smallestBytes.byteLength) {
          smallestBytes = minCandidate;
          smallestMeta = { method: 'raster', dpi, quality: minQualityForTier };
        }

        if (minCandidate.byteLength > targetBytes) {
          // Even at minimum quality this DPI tier exceeds target; step down to lower DPI
          continue;
        }

        // This tier CAN achieve target! Check max quality first.
        const maxCandidate = await encodeAtQuality(MAX_QUALITY);
        if (maxCandidate.byteLength <= targetBytes) {
          onProgress?.({ percent: 100, stage: 'Target ukuran tercapai dengan kualitas optimal!' });
          return {
            blob: new Blob([new Uint8Array(maxCandidate)], { type: 'application/pdf' }),
            originalSize,
            finalSize: maxCandidate.byteLength,
            targetSize: targetBytes,
            targetMet: true,
            method: 'raster',
            dpi,
            quality: MAX_QUALITY,
            pageCount,
            filename,
          };
        }

        // Binary search between minQualityForTier and MAX_QUALITY for the best visual quality <= targetBytes
        let low = minQualityForTier;
        let high = MAX_QUALITY;
        let bestValidBytes = minCandidate;
        let bestValidQuality = minQualityForTier;
        const iterations = useCanvasCache ? 6 : 4;

        for (let iter = 0; iter < iterations; iter++) {
          checkAborted(signal);
          const mid = Number(((low + high) / 2).toFixed(3));
          onProgress?.({
            percent: Math.min(97, basePercent + 10 + Math.round(((iter + 1) / iterations) * 18)),
            stage: `Menyesuaikan kualitas (${Math.round(mid * 100)}%, ${dpi} DPI)...`,
          });

          const candidate = await encodeAtQuality(mid);
          if (candidate.byteLength <= targetBytes) {
            bestValidBytes = candidate;
            bestValidQuality = mid;
            low = mid;
            // Close enough (within 2% of target) — stop early
            if (candidate.byteLength >= targetBytes * 0.98) {
              break;
            }
          } else {
            high = mid;
          }
        }

        onProgress?.({ percent: 100, stage: 'Target ukuran tercapai!' });
        return {
          blob: new Blob([new Uint8Array(bestValidBytes)], { type: 'application/pdf' }),
          originalSize,
          finalSize: bestValidBytes.byteLength,
          targetSize: targetBytes,
          targetMet: true,
          method: 'raster',
          dpi,
          quality: bestValidQuality,
          pageCount,
          filename,
        };
      } finally {
        if (cachedCanvases) {
          releaseCanvases(cachedCanvases);
        }
      }
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  onProgress?.({ percent: 100, stage: 'Selesai dengan ukuran terkecil yang dapat dicapai.' });
  return {
    blob: new Blob([new Uint8Array(smallestBytes)], { type: 'application/pdf' }),
    originalSize,
    finalSize: smallestBytes.byteLength,
    targetSize: targetBytes,
    targetMet: smallestBytes.byteLength <= targetBytes,
    method: smallestMeta.method,
    dpi: smallestMeta.dpi,
    quality: smallestMeta.quality,
    pageCount,
    filename,
  };
}
