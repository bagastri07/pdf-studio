import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  GripVertical,
  Layers,
  Minimize2,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  inspectPdfPageCount,
  mergePdfFiles,
  type MergePdfInputItem,
  type MergePdfResult,
} from '../lib/mergePdf';
import { downloadBlob, formatBytes } from '../lib/format';

interface MergePdfTabProps {
  onSendToCompress: (file: File) => void;
}

export function MergePdfTab({ onSendToCompress }: MergePdfTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<MergePdfInputItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [outputName, setOutputName] = useState('merged-document.pdf');

  const [loadingFiles, setLoadingFiles] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; stage: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MergePdfResult | null>(null);

  const addPdfFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    const pdfs = incoming.filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
    );

    if (pdfs.length === 0) {
      setError('Mohon pilih file berformat PDF (.pdf).');
      return;
    }

    setError(null);
    setResult(null);
    setLoadingFiles(true);

    const added: MergePdfInputItem[] = [];
    const errors: string[] = [];

    for (const file of pdfs) {
      try {
        const pageCount = await inspectPdfPageCount(file);
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          pageCount,
          pageRange: '',
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Gagal membaca ${file.name}`);
      }
    }

    if (added.length > 0) {
      setItems((prev) => [...prev, ...added]);
    }
    if (errors.length > 0) {
      setError(errors.join(' '));
    }
    setLoadingFiles(false);
  };

  const moveItem = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    setResult(null);
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  };

  const updateRange = (id: string, pageRange: string) => {
    setResult(null);
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, pageRange } : it)));
  };

  const removeItem = (id: string) => {
    setResult(null);
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const clearAll = () => {
    setItems([]);
    setResult(null);
    setError(null);
    setProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleMerge = async () => {
    if (items.length < 2) {
      setError('Tambahkan minimal 2 file PDF untuk digabungkan.');
      return;
    }

    setError(null);
    setResult(null);
    setProcessing(true);
    setProgress({ percent: 5, stage: 'Menyiapkan penggabungan PDF...' });

    try {
      const res = await mergePdfFiles(items, {
        outputName,
        onProgress: (percent, stage) => setProgress({ percent, stage }),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menggabungkan file PDF.');
    } finally {
      setProcessing(false);
    }
  };

  const handlePreview = () => {
    if (!result) return;
    const url = URL.createObjectURL(result.blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const handleForwardToCompress = () => {
    if (!result) return;
    const generatedFile = new File([result.blob], result.filename, { type: 'application/pdf' });
    onSendToCompress(generatedFile);
  };

  const totalPages = items.reduce((sum, it) => sum + it.pageCount, 0);
  const totalBytes = items.reduce((sum, it) => sum + it.file.size, 0);

  return (
    <section className="panel-card" aria-label="Gabung beberapa PDF">
      <div className="panel-header">
        <h2 className="panel-title">Gabung Beberapa PDF (Merge)</h2>
        <p className="panel-subtitle">
          Satukan beberapa file PDF menjadi satu dokumen. Seret untuk mengatur urutan file, dan opsional pilih rentang halaman tertentu.
        </p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        className="hidden-input"
        onChange={(e) => {
          if (e.target.files?.length) {
            void addPdfFiles(e.target.files);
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
          if (e.dataTransfer.files?.length) void addPdfFiles(e.dataTransfer.files);
        }}
      >
        <div className="dropzone-icon">
          {items.length > 0 ? <Plus size={20} /> : <Layers size={22} />}
        </div>
        <p className="dropzone-title">
          {loadingFiles
            ? 'Membaca file PDF...'
            : items.length > 0
              ? 'Tambah file PDF lainnya (seret & lepas atau klik)'
              : 'Seret & lepas beberapa file PDF di sini, atau klik untuk memilih'}
        </p>
        <p className="dropzone-hint">Urutan dapat diubah dengan drag-and-drop atau tombol panah</p>
      </div>

      {items.length > 0 && (
        <>
          <div className="summary-bar">
            <span>
              <strong>{items.length}</strong> file PDF · Total <strong>{totalPages}</strong> halaman ·{' '}
              <strong>{formatBytes(totalBytes)}</strong>
            </span>
            <button
              type="button"
              className="btn btn-danger-ghost"
              onClick={clearAll}
              disabled={processing}
            >
              <Trash2 size={15} />
              Hapus Semua
            </button>
          </div>

          <div className="merge-list">
            {items.map((item, idx) => (
              <div
                key={item.id}
                className={`merge-item ${dragOverIndex === idx ? 'drag-over' : ''}`}
                draggable={!processing}
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverIndex !== idx) setDragOverIndex(idx);
                }}
                onDragLeave={() => setDragOverIndex(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null) moveItem(dragIndex, idx);
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
              >
                <span className="drag-handle" title="Seret untuk ubah urutan">
                  <GripVertical size={17} />
                </span>
                <span className="merge-index">{idx + 1}</span>
                <div className="merge-info">
                  <p className="file-name" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className="file-meta">
                    {item.pageCount} halaman · {formatBytes(item.file.size)}
                  </p>
                </div>
                <div className="merge-range-wrap">
                  <input
                    type="text"
                    className="merge-range-input"
                    value={item.pageRange}
                    disabled={processing}
                    onChange={(e) => updateRange(item.id, e.target.value)}
                    placeholder={`Semua (1-${item.pageCount})`}
                    aria-label={`Rentang halaman untuk ${item.file.name}`}
                    title="Opsional: pilih halaman tertentu, misalnya 1-3, 5"
                  />
                </div>
                <div className="merge-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    title="Pindah ke atas"
                    disabled={processing || idx === 0}
                    onClick={() => moveItem(idx, idx - 1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Pindah ke bawah"
                    disabled={processing || idx === items.length - 1}
                    onClick={() => moveItem(idx, idx + 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    title="Hapus file"
                    disabled={processing}
                    onClick={() => removeItem(item.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="form-grid">
            <div className="field full">
              <label htmlFor="merge-output-name" className="field-label">
                Nama File Output
              </label>
              <input
                id="merge-output-name"
                type="text"
                className="input"
                value={outputName}
                disabled={processing}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder="merged-document.pdf"
              />
              <span className="field-hint">
                Tips: Kosongkan kolom rentang halaman untuk menyertakan seluruh halaman, atau tulis seperti <code>1-3, 5</code>.
              </span>
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleMerge}
              disabled={processing || items.length < 2}
            >
              <Layers size={17} />
              {processing ? 'Menggabungkan...' : `Gabungkan ${items.length} PDF`}
            </button>
            {items.length < 2 && (
              <span className="field-hint">Tambahkan minimal 1 file PDF lagi untuk mulai menggabungkan.</span>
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
        <div className="result-card">
          <div className="result-top">
            <div className="result-badge">
              <CheckCircle2 size={19} />
              PDF Berhasil Digabungkan!
            </div>
            <span className="field-hint">
              {result.totalFiles} file · {result.totalPages} halaman · {formatBytes(result.size)}
            </span>
          </div>

          <div className="actions-row" style={{ marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => downloadBlob(result.blob, result.filename)}
            >
              <Download size={17} />
              Unduh PDF ({formatBytes(result.size)})
            </button>
            <button type="button" className="btn btn-secondary" onClick={handlePreview}>
              <ExternalLink size={16} />
              Pratinjau
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleForwardToCompress}>
              <Minimize2 size={16} />
              Kompres PDF Ini
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
