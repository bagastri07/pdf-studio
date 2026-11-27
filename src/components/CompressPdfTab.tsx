import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Minimize2,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { compressPdfToTarget, type CompressProgress, type CompressResult } from '../lib/compressPdf';
import { downloadBlob, formatBytes, parseTargetBytes, stripExtension, type SizeUnit } from '../lib/format';
import { inspectPdfPageCount } from '../lib/mergePdf';

interface CompressPdfTabProps {
  incomingFile?: File | null;
  onConsumeIncomingFile?: () => void;
}

const PRESETS: Array<{ label: string; value: number; unit: SizeUnit }> = [
  { label: '100 KB', value: 100, unit: 'KB' },
  { label: '200 KB', value: 200, unit: 'KB' },
  { label: '500 KB', value: 500, unit: 'KB' },
  { label: '1 MB', value: 1, unit: 'MB' },
  { label: '2 MB', value: 2, unit: 'MB' },
];

export function CompressPdfTab({ incomingFile, onConsumeIncomingFile }: CompressPdfTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const [targetValue, setTargetValue] = useState<string>('500');
  const [targetUnit, setTargetUnit] = useState<SizeUnit>('KB');
  const [grayscale, setGrayscale] = useState(false);
  const [outputName, setOutputName] = useState('');

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<CompressProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompressResult | null>(null);

  const handleSelectFile = async (selected: File) => {
    if (selected.type !== 'application/pdf' && !selected.name.toLowerCase().endsWith('.pdf')) {
      setError('Mohon pilih file berformat PDF (.pdf).');
      return;
    }

    setError(null);
    setResult(null);
    setFile(selected);
    setOutputName(`${stripExtension(selected.name)}-compressed.pdf`);
    setPageCount(null);

    // Suggest a sensible default target (~50% of original)
    const suggestedKb = Math.max(50, Math.round((selected.size * 0.5) / 1024));
    if (suggestedKb >= 1024) {
      setTargetValue((suggestedKb / 1024).toFixed(1));
      setTargetUnit('MB');
    } else {
      setTargetValue(String(suggestedKb));
      setTargetUnit('KB');
    }

    try {
      const count = await inspectPdfPageCount(selected);
      setPageCount(count);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca informasi PDF.');
    }
  };

  useEffect(() => {
    if (incomingFile) {
      void handleSelectFile(incomingFile);
      onConsumeIncomingFile?.();
    }
  }, [incomingFile, onConsumeIncomingFile]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) void handleSelectFile(dropped);
  };

  const handleCompress = async () => {
    if (!file) return;
    const numericTarget = Number(targetValue);
    const targetBytes = parseTargetBytes(numericTarget, targetUnit);

    if (!Number.isFinite(numericTarget) || targetBytes < 1024) {
      setError('Masukkan target ukuran yang valid (minimal 1 KB).');
      return;
    }

    setError(null);
    setResult(null);
    setProcessing(true);
    setProgress({ percent: 2, stage: 'Memulai kompresi...' });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await compressPdfToTarget(file, {
        targetBytes,
        grayscale,
        outputName,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });
      setResult(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Proses kompresi dibatalkan.');
      } else {
        setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat mengompres PDF.');
      }
    } finally {
      setProcessing(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleReset = () => {
    abortRef.current?.abort();
    setFile(null);
    setPageCount(null);
    setResult(null);
    setError(null);
    setProgress(null);
    setOutputName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePreview = () => {
    if (!result) return;
    const url = URL.createObjectURL(result.blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const reductionPercent = result
    ? Math.max(0, Math.round(((result.originalSize - result.finalSize) / result.originalSize) * 100))
    : 0;

  return (
    <section className="panel-card" aria-label="Kompres PDF sesuai target ukuran">
      <div className="panel-header">
        <h2 className="panel-title">Kompres PDF Sesuai Target Ukuran</h2>
        <p className="panel-subtitle">
          Unggah file PDF dan tentukan target ukuran maksimal (KB/MB). Sistem otomatis mencari kualitas terbaik agar ukuran tetap di bawah target.
        </p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden-input"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) void handleSelectFile(picked);
        }}
      />

      {!file ? (
        <div
          className={`dropzone ${dragging ? 'dragging' : ''}`}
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
          onDrop={handleDrop}
        >
          <div className="dropzone-icon">
            <Upload size={22} />
          </div>
          <p className="dropzone-title">Seret &amp; lepas file PDF di sini, atau klik untuk memilih</p>
          <p className="dropzone-hint">Diproses 100% di browser Anda — cepat &amp; privat</p>
        </div>
      ) : (
        <div className="file-summary">
          <div className="file-summary-left">
            <div className="file-icon-box">
              <FileText size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <p className="file-name" title={file.name}>
                {file.name}
              </p>
              <p className="file-meta">
                Ukuran asli: <strong>{formatBytes(file.size)}</strong>
                {pageCount !== null ? ` · ${pageCount} halaman` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleReset}
            disabled={processing}
            title="Ganti file PDF"
          >
            <X size={16} />
            Ganti
          </button>
        </div>
      )}

      {file && (
        <>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="target-size-input" className="field-label">
                Target Ukuran Maksimal
              </label>
              <div className="target-row">
                <input
                  id="target-size-input"
                  type="number"
                  min={1}
                  step="any"
                  className="input"
                  value={targetValue}
                  disabled={processing}
                  onChange={(e) => setTargetValue(e.target.value)}
                  placeholder="Contoh: 500"
                />
                <div className="unit-toggle" role="group" aria-label="Satuan ukuran target">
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
                {PRESETS.map((preset) => (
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
              <label htmlFor="compress-output-name" className="field-label">
                Nama File Output
              </label>
              <input
                id="compress-output-name"
                type="text"
                className="input"
                value={outputName}
                disabled={processing}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder="dokumen-compressed.pdf"
              />
              <span className="field-hint">Ekstensi .pdf ditambahkan otomatis jika belum ada.</span>
            </div>

            <div className="field full">
              <label className="checkbox-card">
                <input
                  type="checkbox"
                  checked={grayscale}
                  disabled={processing}
                  onChange={(e) => setGrayscale(e.target.checked)}
                />
                <span>
                  <span className="checkbox-title">Mode Grayscale (Hitam Putih)</span>
                  <span className="checkbox-desc">
                    Menghemat ukuran tambahan 20–35% untuk dokumen teks/scan ketika kompresi warna kurang kecil.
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
              <Minimize2 size={17} />
              {processing ? 'Sedang Mengompres...' : 'Kompres PDF'}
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

      {result && (
        <div className={`result-card ${result.targetMet ? '' : 'warning'}`}>
          <div className="result-top">
            <div className="result-badge">
              {result.targetMet ? <CheckCircle2 size={19} /> : <AlertCircle size={19} />}
              {result.targetMet
                ? 'Target Ukuran Tercapai!'
                : 'Target Terlalu Kecil — Hasil Terkecil Disiapkan'}
            </div>
            <span className="field-hint">
              {result.method === 'lossless' && 'Metode: Optimasi Lossless'}
              {result.method === 'original' && 'File asli sudah di bawah target'}
              {result.method === 'raster' &&
                `Metode: Adaptif (${result.dpi} DPI · Kualitas ${Math.round((result.quality ?? 0) * 100)}%)`}
            </span>
          </div>

          <div className="result-stats">
            <div className="stat-box">
              <span className="stat-label">Ukuran Asli</span>
              <span className="stat-value">{formatBytes(result.originalSize)}</span>
            </div>
            <div className="stat-box">
              <span className="stat-label">Ukuran Akhir</span>
              <span className="stat-value">{formatBytes(result.finalSize)}</span>
            </div>
            <div className="stat-box">
              <span className="stat-label">Penghematan</span>
              <span className="stat-value">
                {reductionPercent > 0 ? `-${reductionPercent}%` : '0%'}
              </span>
            </div>
          </div>

          {!result.targetMet && (
            <p className="result-note">
              Target {formatBytes(result.targetSize)} lebih kecil dari batas minimum yang dapat dicapai untuk {result.pageCount} halaman. Coba aktifkan <strong>Mode Grayscale</strong> atau naikkan sedikit target ukuran.
            </p>
          )}

          <div className="actions-row" style={{ marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => downloadBlob(result.blob, result.filename)}
            >
              <Download size={17} />
              Unduh PDF ({formatBytes(result.finalSize)})
            </button>
            <button type="button" className="btn btn-secondary" onClick={handlePreview}>
              <ExternalLink size={16} />
              Pratinjau
            </button>
            <button type="button" className="btn btn-ghost" onClick={handleReset}>
              <RotateCcw size={16} />
              Kompres File Lain
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
