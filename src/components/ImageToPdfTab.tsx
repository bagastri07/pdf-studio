import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FileImage,
  Minimize2,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react';
import {
  convertImagesToPdf,
  type ImageInputItem,
  type ImageToPdfResult,
  type PdfMargin,
  type PdfOrientation,
  type PdfPageSize,
} from '../lib/imageToPdf';
import { downloadBlob, formatBytes } from '../lib/format';

interface ManagedImage extends ImageInputItem {
  previewUrl: string;
}

interface ImageToPdfTabProps {
  onSendToCompress: (file: File) => void;
  incomingFiles?: File[] | null;
  onConsumeIncomingFiles?: () => void;
}

export function ImageToPdfTab({
  onSendToCompress,
  incomingFiles,
  onConsumeIncomingFiles,
}: ImageToPdfTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [images, setImages] = useState<ManagedImage[]>([]);
  const [dragging, setDragging] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const [pageSize, setPageSize] = useState<PdfPageSize>('a4');
  const [orientation, setOrientation] = useState<PdfOrientation>('auto');
  const [margin, setMargin] = useState<PdfMargin>('small');
  const [quality, setQuality] = useState<number>(90);
  const [outputName, setOutputName] = useState('images-to-pdf.pdf');

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; stage: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImageToPdfResult | null>(null);

  const imagesRef = useRef<ManagedImage[]>(images);
  imagesRef.current = images;

  useEffect(() => {
    return () => {
      for (const item of imagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const addFiles = (fileList: FileList | File[]) => {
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

    setResult(null);
    const nextItems: ManagedImage[] = valid.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      rotation: 0,
      previewUrl: URL.createObjectURL(file),
    }));

    setImages((prev) => [...prev, ...nextItems]);
  };

  useEffect(() => {
    if (incomingFiles && incomingFiles.length > 0) {
      addFiles(incomingFiles);
      onConsumeIncomingFiles?.();
    }
  }, [incomingFiles, onConsumeIncomingFiles]);

  const rotateImage = (id: string) => {
    setResult(null);
    setImages((prev) =>
      prev.map((img) =>
        img.id === id
          ? { ...img, rotation: (((img.rotation + 90) % 360) as 0 | 90 | 180 | 270) }
          : img,
      ),
    );
  };

  const removeImage = (id: string) => {
    setResult(null);
    setImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const moveImage = (from: number, to: number) => {
    if (to < 0 || to >= images.length || from === to) return;
    setResult(null);
    setImages((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  };

  const clearAll = () => {
    for (const img of images) URL.revokeObjectURL(img.previewUrl);
    setImages([]);
    setResult(null);
    setError(null);
    setProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleConvert = async () => {
    if (images.length === 0) return;
    setError(null);
    setResult(null);
    setProcessing(true);
    setProgress({ percent: 5, stage: 'Menyiapkan gambar...' });

    try {
      const res = await convertImagesToPdf(images, {
        pageSize,
        orientation,
        margin,
        quality: quality / 100,
        outputName,
        onProgress: (percent, stage) => setProgress({ percent, stage }),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengonversi gambar ke PDF.');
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

  const totalRawBytes = images.reduce((sum, img) => sum + img.file.size, 0);

  return (
    <section className="panel-card" aria-label="Konversi Gambar ke PDF">
      <div className="panel-header">
        <h2 className="panel-title">Konversi Gambar ke PDF</h2>
        <p className="panel-subtitle">
          Gabungkan satu atau banyak gambar (JPG, PNG, WebP) menjadi satu dokumen PDF. Anda dapat mengatur urutan, rotasi, ukuran kertas, dan margin.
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
            addFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div
        className={`dropzone ${images.length > 0 ? 'compact' : ''} ${dragging ? 'dragging' : ''}`}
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
          if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
        }}
      >
        <div className="dropzone-icon">
          {images.length > 0 ? <Plus size={20} /> : <FileImage size={22} />}
        </div>
        <p className="dropzone-title">
          {images.length > 0
            ? 'Tambah gambar lainnya (seret & lepas atau klik)'
            : 'Seret & lepas gambar di sini, atau klik untuk memilih'}
        </p>
        <p className="dropzone-hint">Mendukung JPG, PNG, WebP, GIF, BMP · Bisa pilih banyak file sekaligus</p>
      </div>

      {images.length > 0 && (
        <>
          <div className="summary-bar">
            <span>
              <strong>{images.length}</strong> gambar · Total ukuran sumber:{' '}
              <strong>{formatBytes(totalRawBytes)}</strong>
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

          <div className="image-grid">
            {images.map((item, idx) => (
              <div
                key={item.id}
                className={`image-card ${dragOverIndex === idx ? 'drag-over' : ''}`}
                draggable={!processing}
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverIndex !== idx) setDragOverIndex(idx);
                }}
                onDragLeave={() => setDragOverIndex(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null) moveImage(dragIndex, idx);
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
              >
                <div className="image-thumb-wrap">
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="image-thumb"
                    style={{ transform: `rotate(${item.rotation}deg)` }}
                  />
                  <span className="order-pill">#{idx + 1}</span>
                </div>
                <div className="image-card-body">
                  <div>
                    <div className="image-name" title={item.file.name}>
                      {item.file.name}
                    </div>
                    <div className="image-size">
                      {formatBytes(item.file.size)}
                      {item.rotation !== 0 ? ` · ${item.rotation}°` : ''}
                    </div>
                  </div>
                  <div className="card-controls">
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Geser kiri"
                        disabled={processing || idx === 0}
                        onClick={() => moveImage(idx, idx - 1)}
                      >
                        <ArrowLeft size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Geser kanan"
                        disabled={processing || idx === images.length - 1}
                        onClick={() => moveImage(idx, idx + 1)}
                      >
                        <ArrowRight size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Putar 90°"
                        disabled={processing}
                        onClick={() => rotateImage(item.id)}
                      >
                        <RotateCw size={14} />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="icon-btn danger"
                      title="Hapus gambar"
                      disabled={processing}
                      onClick={() => removeImage(item.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="img-page-size" className="field-label">
                Ukuran Halaman
              </label>
              <select
                id="img-page-size"
                className="select"
                value={pageSize}
                disabled={processing}
                onChange={(e) => setPageSize(e.target.value as PdfPageSize)}
              >
                <option value="a4">A4 (Standar Dokumen)</option>
                <option value="letter">Letter (US)</option>
                <option value="fit">Sesuaikan Ukuran Gambar</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="img-orientation" className="field-label">
                Orientasi Halaman
              </label>
              <select
                id="img-orientation"
                className="select"
                value={orientation}
                disabled={processing || pageSize === 'fit'}
                onChange={(e) => setOrientation(e.target.value as PdfOrientation)}
              >
                <option value="auto">Otomatis (Ikuti Gambar)</option>
                <option value="portrait">Potret (Tegak)</option>
                <option value="landscape">Lanskap (Mendatar)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="img-margin" className="field-label">
                Margin Halaman
              </label>
              <select
                id="img-margin"
                className="select"
                value={margin}
                disabled={processing}
                onChange={(e) => setMargin(e.target.value as PdfMargin)}
              >
                <option value="none">Tanpa Margin</option>
                <option value="small">Kecil (20 pt)</option>
                <option value="normal">Normal (40 pt)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="img-output-name" className="field-label">
                Nama File Output
              </label>
              <input
                id="img-output-name"
                type="text"
                className="input"
                value={outputName}
                disabled={processing}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder="images-to-pdf.pdf"
              />
            </div>

            <div className="field full">
              <label htmlFor="img-quality" className="field-label">
                <span>Kualitas Gambar</span>
                <span className="field-hint">{quality === 100 ? '100% (Asli)' : `${quality}%`}</span>
              </label>
              <input
                id="img-quality"
                type="range"
                min={55}
                max={100}
                step={5}
                className="range-input"
                value={quality}
                disabled={processing}
                onChange={(e) => setQuality(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleConvert}
              disabled={processing}
            >
              <FileImage size={17} />
              {processing ? 'Membuat PDF...' : `Konversi ${images.length} Gambar ke PDF`}
            </button>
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
              PDF Berhasil Dibuat!
            </div>
            <span className="field-hint">
              {result.pageCount} halaman · {formatBytes(result.size)}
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
