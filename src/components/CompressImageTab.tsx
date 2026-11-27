import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileImage,
  ImageDown,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  compressImageToTarget,
  inspectImageDimensions,
  labelForMime,
  type ImageCompressProgress,
  type ImageCompressResult,
  type ImageOutputFormat,
} from '../lib/compressImage';
import {
  downloadBlob,
  formatBytes,
  parseTargetBytes,
  stripExtension,
  type SizeUnit,
} from '../lib/format';

interface SelectedImageItem {
  id: string;
  file: File;
  previewUrl: string;
  width?: number;
  height?: number;
}

interface CompletedImageItem {
  id: string;
  sourceName: string;
  result: ImageCompressResult;
  resultPreviewUrl: string;
}

interface CompressImageTabProps {
  onSendToImageToPdf: (files: File[]) => void;
}

const IMAGE_PRESETS: Array<{ label: string; value: number; unit: SizeUnit }> = [
  { label: '50 KB', value: 50, unit: 'KB' },
  { label: '100 KB', value: 100, unit: 'KB' },
  { label: '200 KB', value: 200, unit: 'KB' },
  { label: '500 KB', value: 500, unit: 'KB' },
  { label: '1 MB', value: 1, unit: 'MB' },
];

export function CompressImageTab({ onSendToImageToPdf }: CompressImageTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [items, setItems] = useState<SelectedImageItem[]>([]);
  const [dragging, setDragging] = useState(false);

  const [targetValue, setTargetValue] = useState<string>('200');
  const [targetUnit, setTargetUnit] = useState<SizeUnit>('KB');
  const [format, setFormat] = useState<ImageOutputFormat>('auto');
  const [allowResize, setAllowResize] = useState(true);
  const [outputName, setOutputName] = useState('');

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<ImageCompressProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<CompletedImageItem[]>([]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const resultsRef = useRef(results);
  resultsRef.current = results;

  useEffect(() => {
    return () => {
      for (const item of itemsRef.current) URL.revokeObjectURL(item.previewUrl);
      for (const res of resultsRef.current) URL.revokeObjectURL(res.resultPreviewUrl);
    };
  }, []);

  const clearResults = () => {
    for (const res of resultsRef.current) {
      URL.revokeObjectURL(res.resultPreviewUrl);
    }
    setResults([]);
  };

  const addFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    const valid = incoming.filter((f) => f.type.startsWith('image/'));

    if (valid.length === 0) {
      setError('Mohon pilih file gambar (JPG, PNG, WebP, GIF, BMP).');
      return;
    }

    if (valid.length < incoming.length) {
      setError('Beberapa file non-gambar dilewati secara otomatis.');
    } else {
      setError(null);
    }

    clearResults();

    const wasEmpty = itemsRef.current.length === 0;
    const newEntries: SelectedImageItem[] = valid.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));

    setItems((prev) => [...prev, ...newEntries]);

    if (wasEmpty && valid.length === 1) {
      const first = valid[0];
      setOutputName(`${stripExtension(first.name)}-compressed`);
      const suggestedKb = Math.max(30, Math.round((first.size * 0.4) / 1024));
      if (suggestedKb >= 1024) {
        setTargetValue((suggestedKb / 1024).toFixed(1));
        setTargetUnit('MB');
      } else {
        setTargetValue(String(suggestedKb));
        setTargetUnit('KB');
      }
    }

    // Load natural dimensions asynchronously for metadata display
    for (const entry of newEntries) {
      try {
        const dims = await inspectImageDimensions(entry.file);
        setItems((prev) =>
          prev.map((it) =>
            it.id === entry.id ? { ...it, width: dims.width, height: dims.height } : it,
          ),
        );
      } catch {
        // Ignore dimension read failure here; compression step surfaces clear error if unreadable
      }
    }
  };

  const removeItem = (id: string) => {
    clearResults();
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      const next = prev.filter((i) => i.id !== id);
      if (next.length === 1) {
        setOutputName(`${stripExtension(next[0].file.name)}-compressed`);
      }
      return next;
    });
  };

  const handleReset = () => {
    abortRef.current?.abort();
    for (const item of itemsRef.current) URL.revokeObjectURL(item.previewUrl);
    clearResults();
    setItems([]);
    setError(null);
    setProgress(null);
    setOutputName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleCompress = async () => {
    if (items.length === 0) return;
    const numericTarget = Number(targetValue);
    const targetBytes = parseTargetBytes(numericTarget, targetUnit);

    if (!Number.isFinite(numericTarget) || targetBytes < 1024) {
      setError('Masukkan target ukuran yang valid (minimal 1 KB).');
      return;
    }

    setError(null);
    clearResults();
    setProcessing(true);
    setProgress({ percent: 2, stage: 'Memulai kompresi gambar...' });

    const controller = new AbortController();
    abortRef.current = controller;

    const completed: CompletedImageItem[] = [];

    try {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const customName = items.length === 1 ? outputName : undefined;

        const res = await compressImageToTarget(item.file, {
          targetBytes,
          format,
          allowResize,
          outputName: customName,
          signal: controller.signal,
          onProgress: (p) => {
            const overall = Math.round(((i + p.percent / 100) / items.length) * 100);
            const prefix = items.length > 1 ? `[${i + 1}/${items.length}] ` : '';
            setProgress({ percent: overall, stage: `${prefix}${p.stage}` });
          },
        });

        completed.push({
          id: item.id,
          sourceName: item.file.name,
          result: res,
          resultPreviewUrl: URL.createObjectURL(res.blob),
        });
      }

      setResults(completed);
    } catch (err) {
      for (const c of completed) URL.revokeObjectURL(c.resultPreviewUrl);
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Proses kompresi gambar dibatalkan.');
      } else {
        setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat mengompres gambar.');
      }
    } finally {
      setProcessing(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleDownloadAll = () => {
    results.forEach((item, idx) => {
      setTimeout(() => {
        downloadBlob(item.result.blob, item.result.filename);
      }, idx * 180);
    });
  };

  const handlePreview = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleForwardToImageToPdf = () => {
    if (results.length === 0) return;
    const files = results.map(
      (r) => new File([r.result.blob], r.result.filename, { type: r.result.mimeType }),
    );
    onSendToImageToPdf(files);
  };

  const totalOriginalBytes = results.reduce((sum, r) => sum + r.result.originalSize, 0);
  const totalFinalBytes = results.reduce((sum, r) => sum + r.result.finalSize, 0);
  const totalReduction =
    totalOriginalBytes > 0
      ? Math.max(0, Math.round(((totalOriginalBytes - totalFinalBytes) / totalOriginalBytes) * 100))
      : 0;
  const allTargetsMet = results.length > 0 && results.every((r) => r.result.targetMet);
  const singleResult = results.length === 1 ? results[0] : null;

  return (
    <section className="panel-card" aria-label="Kompres Gambar sesuai target ukuran">
      <div className="panel-header">
        <h2 className="panel-title">Kompres Gambar Sesuai Target Ukuran</h2>
        <p className="panel-subtitle">
          Kecilkan ukuran satu atau banyak gambar (JPG, PNG, WebP) sesuai batas maksimal KB/MB. Sistem otomatis memilih kualitas &amp; resolusi paling tajam di bawah target.
        </p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden-input"
        onChange={(e) => {
          if (e.target.files?.length) {
            void addFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div
        className={`dropzone ${items.length > 0 ? 'compact' : ''} ${dragging ? 'dragging' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
        }}
      >
        <div className="dropzone-icon">
          {items.length > 0 ? <Plus size={20} /> : <Upload size={22} />}
        </div>
        <p className="dropzone-title">
          {items.length > 0
            ? 'Tambah gambar lainnya (seret & lepas atau klik)'
            : 'Seret & lepas gambar di sini, atau klik untuk memilih'}
        </p>
        <p className="dropzone-hint">Mendukung JPG, PNG, WebP, GIF, BMP · Bisa 1 atau banyak file sekaligus</p>
      </div>

      {items.length > 0 && (
        <>
          <div className="summary-bar">
            <span>
              <strong>{items.length}</strong> gambar dipilih · Total ukuran asli:{' '}
              <strong>{formatBytes(items.reduce((s, it) => s + it.file.size, 0))}</strong>
            </span>
            <button
              type="button"
              className="btn btn-danger-ghost"
              onClick={handleReset}
              disabled={processing}
            >
              <Trash2 size={15} />
              Hapus Semua
            </button>
          </div>

          <div className="compress-img-list">
            {items.map((item) => (
              <div key={item.id} className="compress-img-item">
                <img src={item.previewUrl} alt={item.file.name} className="compress-img-thumb" />
                <div className="merge-info">
                  <p className="file-name" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className="file-meta">
                    <strong>{formatBytes(item.file.size)}</strong>
                    {item.width && item.height ? ` · ${item.width}×${item.height} px` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className="icon-btn danger"
                  title="Hapus gambar"
                  disabled={processing}
                  onClick={() => removeItem(item.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="img-target-size" className="field-label">
                Target Ukuran Maksimal {items.length > 1 ? '(Per Gambar)' : ''}
              </label>
              <div className="target-row">
                <input
                  id="img-target-size"
                  type="number"
                  min={1}
                  step="any"
                  className="input"
                  value={targetValue}
                  disabled={processing}
                  onChange={(e) => setTargetValue(e.target.value)}
                  placeholder="Contoh: 200"
                />
                <div className="unit-toggle" role="group" aria-label="Satuan target ukuran gambar">
                  <button
                    type="button"
                    className={`unit-btn ${targetUnit === 'KB' ? 'active' : ''}`}
                    disabled={processing}
                    onClick={() => setTargetUnit('KB')}
                  >
                    KB
                  </button>
                  <button
                    type="button"
                    className={`unit-btn ${targetUnit === 'MB' ? 'active' : ''}`}
                    disabled={processing}
                    onClick={() => setTargetUnit('MB')}
                  >
                    MB
                  </button>
                </div>
              </div>
              <div className="preset-row">
                {IMAGE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="preset-chip"
                    disabled={processing}
                    onClick={() => {
                      setTargetValue(String(preset.value));
                      setTargetUnit(preset.unit);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label htmlFor="img-compress-format" className="field-label">
                Format Output
              </label>
              <select
                id="img-compress-format"
                className="select"
                value={format}
                disabled={processing}
                onChange={(e) => setFormat(e.target.value as ImageOutputFormat)}
              >
                <option value="auto">Otomatis (JPG / WebP untuk transparan)</option>
                <option value="image/jpeg">JPG (Paling kompatibel &amp; kecil)</option>
                <option value="image/webp">WebP (Kualitas tinggi &amp; dukung transparan)</option>
                <option value="image/png">PNG (Lossless — mengecil lewat resolusi)</option>
              </select>
              <span className="field-hint">
                {format === 'image/png'
                  ? 'PNG bersifat lossless; ukuran diturunkan dengan menyesuaikan dimensi gambar.'
                  : 'Mode Otomatis menjaga transparansi PNG lewat WebP dan mengoptimalkan foto dengan JPG.'}
              </span>
            </div>

            {items.length === 1 && (
              <div className="field full">
                <label htmlFor="img-compress-output-name" className="field-label">
                  Nama File Output
                </label>
                <input
                  id="img-compress-output-name"
                  type="text"
                  className="input"
                  value={outputName}
                  disabled={processing}
                  onChange={(e) => setOutputName(e.target.value)}
                  placeholder="foto-compressed"
                />
                <span className="field-hint">Ekstensi (.jpg / .webp / .png) disesuaikan otomatis dengan format output.</span>
              </div>
            )}

            <div className="field full">
              <label className="checkbox-card">
                <input
                  type="checkbox"
                  checked={allowResize}
                  disabled={processing}
                  onChange={(e) => setAllowResize(e.target.checked)}
                />
                <span>
                  <span className="checkbox-title">Izinkan perkecil resolusi otomatis jika perlu</span>
                  <span className="checkbox-desc">
                    Jika kompresi kualitas di resolusi asli belum cukup kecil, dimensi gambar akan diperkecil secara proporsional agar target tetap tercapai.
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleCompress}
              disabled={processing}
            >
              <ImageDown size={17} />
              {processing
                ? 'Sedang Mengompres...'
                : items.length > 1
                  ? `Kompres ${items.length} Gambar`
                  : 'Kompres Gambar'}
            </button>

            {processing && (
              <button type="button" className="btn btn-secondary" onClick={handleCancel}>
                Batalkan
              </button>
            )}
          </div>
        </>
      )}

      {processing && progress && (
        <div className="progress-box" role="status" aria-live="polite">
          <div className="progress-header">
            <span>{progress.stage}</span>
            <span>{progress.percent}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {results.length > 0 && (
        <div className={`result-card ${allTargetsMet ? '' : 'warning'}`}>
          <div className="result-top">
            <div className="result-badge">
              {allTargetsMet ? <CheckCircle2 size={19} /> : <AlertCircle size={19} />}
              {allTargetsMet
                ? results.length > 1
                  ? `Semua ${results.length} Gambar Mencapai Target!`
                  : 'Target Ukuran Tercapai!'
                : 'Sebagian/Hasil Mencapai Ukuran Terkecil'}
            </div>
            {singleResult && (
              <span className="field-hint">
                {labelForMime(singleResult.result.mimeType)}
                {singleResult.result.quality !== undefined
                  ? ` · Kualitas ${Math.round(singleResult.result.quality * 100)}%`
                  : ''}
                {` · ${singleResult.result.finalWidth}×${singleResult.result.finalHeight} px`}
              </span>
            )}
          </div>

          <div className="result-stats">
            <div className="stat-box">
              <span className="stat-label">{results.length > 1 ? 'Total Asli' : 'Ukuran Asli'}</span>
              <span className="stat-value">{formatBytes(totalOriginalBytes)}</span>
            </div>
            <div className="stat-box">
              <span className="stat-label">{results.length > 1 ? 'Total Akhir' : 'Ukuran Akhir'}</span>
              <span className="stat-value">{formatBytes(totalFinalBytes)}</span>
            </div>
            <div className="stat-box">
              <span className="stat-label">Penghematan</span>
              <span className="stat-value">
                {totalReduction > 0 ? `-${totalReduction}%` : '0%'}
              </span>
            </div>
          </div>

          {singleResult && (
            <div className="img-result-preview">
              <img
                src={singleResult.resultPreviewUrl}
                alt={`Hasil kompresi ${singleResult.result.filename}`}
              />
              <div className="img-result-meta">
                <div>
                  <strong>{singleResult.result.filename}</strong>
                </div>
                <div>
                  Dimensi: {singleResult.result.originalWidth}×{singleResult.result.originalHeight} px
                  {(singleResult.result.finalWidth !== singleResult.result.originalWidth ||
                    singleResult.result.finalHeight !== singleResult.result.originalHeight) &&
                    ` → ${singleResult.result.finalWidth}×${singleResult.result.finalHeight} px`}
                </div>
                {!singleResult.result.targetMet && (
                  <p className="result-note" style={{ marginTop: 6 }}>
                    Target {formatBytes(singleResult.result.targetSize)} lebih kecil dari batas minimum.{' '}
                    {!allowResize
                      ? 'Aktifkan opsi "Izinkan perkecil resolusi otomatis" agar ukuran bisa turun lebih jauh.'
                      : 'Coba ubah format ke JPG/WebP atau naikkan sedikit target ukuran.'}
                  </p>
                )}
              </div>
            </div>
          )}

          {results.length > 1 && (
            <div className="batch-result-list">
              {results.map((entry) => {
                const saved =
                  entry.result.originalSize > 0
                    ? Math.max(
                        0,
                        Math.round(
                          ((entry.result.originalSize - entry.result.finalSize) /
                            entry.result.originalSize) *
                            100,
                        ),
                      )
                    : 0;
                return (
                  <div key={entry.id} className="batch-result-row">
                    <img
                      src={entry.resultPreviewUrl}
                      alt={entry.result.filename}
                      className="compress-img-thumb"
                    />
                    <div className="merge-info">
                      <p className="file-name" title={entry.result.filename}>
                        {entry.result.filename}
                      </p>
                      <p className="file-meta">
                        {formatBytes(entry.result.originalSize)} →{' '}
                        <strong>{formatBytes(entry.result.finalSize)}</strong> (-{saved}%) ·{' '}
                        {entry.result.finalWidth}×{entry.result.finalHeight} px ·{' '}
                        {labelForMime(entry.result.mimeType)}
                        {!entry.result.targetMet ? ' · Ukuran terkecil' : ''}
                      </p>
                    </div>
                    <div className="merge-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Pratinjau"
                        onClick={() => handlePreview(entry.resultPreviewUrl)}
                      >
                        <ExternalLink size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Unduh gambar ini"
                        onClick={() => downloadBlob(entry.result.blob, entry.result.filename)}
                      >
                        <Download size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="actions-row" style={{ marginTop: 16 }}>
            {singleResult ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    downloadBlob(singleResult.result.blob, singleResult.result.filename)
                  }
                >
                  <Download size={17} />
                  Unduh Gambar ({formatBytes(singleResult.result.finalSize)})
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handlePreview(singleResult.resultPreviewUrl)}
                >
                  <ExternalLink size={16} />
                  Pratinjau
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary" onClick={handleDownloadAll}>
                <Download size={17} />
                Unduh Semua ({results.length} Gambar)
              </button>
            )}

            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleForwardToImageToPdf}
            >
              <FileImage size={16} />
              Jadikan PDF
            </button>

            <button type="button" className="btn btn-ghost" onClick={handleReset}>
              <RotateCcw size={16} />
              Kompres Lainnya
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
