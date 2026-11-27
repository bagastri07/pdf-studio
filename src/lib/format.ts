export type SizeUnit = 'KB' | 'MB';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 100 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 100 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}

export function parseTargetBytes(value: number, unit: SizeUnit): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const multiplier = unit === 'MB' ? 1024 * 1024 : 1024;
  return Math.round(value * multiplier);
}

/**
 * Parses a human page range string such as "1-3, 5, 7-9" into 0-based indices.
 * Returns all page indices when input is empty.
 */
export function parsePageRanges(input: string, maxPages: number): number[] {
  if (maxPages <= 0) return [];
  const trimmed = input.trim();
  if (!trimmed) {
    return Array.from({ length: maxPages }, (_, idx) => idx);
  }

  const indices: number[] = [];
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);

  if (parts.length === 0) {
    return Array.from({ length: maxPages }, (_, idx) => idx);
  }

  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      const page = Number(part);
      if (page < 1 || page > maxPages) {
        throw new Error(`Halaman ${page} di luar rentang (1–${maxPages}).`);
      }
      indices.push(page - 1);
      continue;
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (!rangeMatch) {
      throw new Error(`Format rentang halaman tidak valid: "${part}". Gunakan contoh: 1-3, 5.`);
    }

    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (start < 1 || end < 1 || start > maxPages || end > maxPages) {
      throw new Error(`Rentang ${start}-${end} di luar jumlah halaman (1–${maxPages}).`);
    }
    if (start > end) {
      throw new Error(`Rentang ${start}-${end} tidak valid (awal lebih besar dari akhir).`);
    }

    for (let p = start; p <= end; p++) {
      indices.push(p - 1);
    }
  }

  return indices;
}

export function sanitizeFilename(name: string, fallback: string, extension: string): string {
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ');
  const base = cleaned || fallback;
  return base.toLowerCase().endsWith(ext.toLowerCase()) ? base : `${stripExtension(base)}${ext}`;
}

export function sanitizePdfFilename(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ');
  const base = cleaned || fallback;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
