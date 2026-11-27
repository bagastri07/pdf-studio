import type { PDFDocumentProxy } from 'pdfjs-dist';

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function getPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((pdfjsLib) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

export async function loadPdfJsDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjsLib = await getPdfJs();
  // Pass a copy because pdfjs may transfer the underlying ArrayBuffer to the worker
  const copy = new Uint8Array(bytes);
  const task = pdfjsLib.getDocument({ data: copy });
  return task.promise;
}

export interface RenderedPageCanvas {
  canvas: HTMLCanvasElement;
  widthPt: number;
  heightPt: number;
}

export async function renderPageToCanvas(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  dpi: number,
  grayscale: boolean,
): Promise<RenderedPageCanvas> {
  const page = await pdfDoc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = dpi / 72;
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext('2d', { willReadFrequently: grayscale });
  if (!ctx) {
    throw new Error('Gagal membuat konteks canvas 2D di browser.');
  }

  // Paint white background so transparent PDF regions don't turn black in JPEG
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvas,
    canvasContext: ctx,
    viewport,
  }).promise;

  if (grayscale) {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      data[i] = lum;
      data[i + 1] = lum;
      data[i + 2] = lum;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  page.cleanup();

  return {
    canvas,
    widthPt: baseViewport.width,
    heightPt: baseViewport.height,
  };
}

export function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Gagal mengonversi halaman canvas ke JPEG.'));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      'image/jpeg',
      Math.min(0.98, Math.max(0.05, quality)),
    );
  });
}

export function releaseCanvases(items: RenderedPageCanvas[]): void {
  for (const item of items) {
    item.canvas.width = 0;
    item.canvas.height = 0;
  }
}
