import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Crop,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pencil,
  RefreshCw,
  RotateCw,
  ScanLine,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CornerCropper } from './CornerCropper';
import {
  DEFAULT_SCAN_ADJUSTMENTS,
  FULL_FRAME_CORNERS,
  detectCornersFromImage,
  exportScannedPagesToPdf,
  loadImageFromUrl,
  renderScannedPageToBlob,
  type ExportScanPdfResult,
  type QuadCorners,
  type ScanAdjustments,
  type ScanFilter,
} from '../lib/scannerEngine';
import type { PdfMargin, PdfPageSize } from '../lib/imageToPdf';
import { downloadBlob, formatBytes } from '../lib/format';

interface ScannedPageItem {
  id: string;
  sourceName: string;
  sourceUrl: string;
  corners: QuadCorners;
  adjustments: ScanAdjustments;
  previewUrl: string;
  width: number;
  height: number;
}

interface EditorDraft {
  editingId: string | null; // null = new page
  sourceName: string;
  sourceUrl: string;
  ownsSourceUrl: boolean;
  corners: QuadCorners;
  adjustments: ScanAdjustments;
  step: 'crop' | 'filter';
}

interface ScannerTabProps {
  onSendToCompress: (file: File) => void;
}

const FILTER_OPTIONS: Array<{ id: ScanFilter; label: string; desc: string }> = [
  { id: 'magic', label: 'Magic Color', desc: 'Kertas putih bersih, warna tinta tajam' },
  { id: 'bw', label: 'Hitam Putih', desc: 'Teks super kontras, hilangkan bayangan' },
  { id: 'lighten', label: 'Cerah', desc: 'Angkat cahaya secara natural' },
  { id: 'grayscale', label: 'Abu-abu', desc: 'Dokumen grayscale bersih' },
  { id: 'original', label: 'Asli', desc: 'Hanya diluruskan tanpa filter' },
];

function cloneCorners(corners: QuadCorners): QuadCorners {
  return [
    { ...corners[0] },
    { ...corners[1] },
    { ...corners[2] },
    { ...corners[3] },
  ];
}

export function ScannerTab({ onSendToCompress }: ScannerTabProps) {
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [pages, setPages] = useState<ScannedPageItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // Camera state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);

  // Active page editor state
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [draftPreviewUrl, setDraftPreviewUrl] = useState<string | null>(null);
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [savingPage, setSavingPage] = useState(false);

  // PDF Export options
  const [pageSize, setPageSize] = useState<PdfPageSize>('a4');
  const [margin, setMargin] = useState<PdfMargin>('small');
  const [quality, setQuality] = useState<number>(88);
  const [outputName, setOutputName] = useState('dokumen-scan.pdf');

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; stage: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportScanPdfResult | null>(null);

  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draftPreviewRef = useRef(draftPreviewUrl);
  draftPreviewRef.current = draftPreviewUrl;

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCameraStream();
      for (const p of pagesRef.current) {
        URL.revokeObjectURL(p.sourceUrl);
        URL.revokeObjectURL(p.previewUrl);
      }
      if (draftRef.current?.ownsSourceUrl) {
        URL.revokeObjectURL(draftRef.current.sourceUrl);
      }
      if (draftPreviewRef.current) {
        URL.revokeObjectURL(draftPreviewRef.current);
      }
    };
  }, [stopCameraStream]);

  // Start / restart live WebRTC camera stream when cameraOpen or facingMode changes
  useEffect(() => {
    if (!cameraOpen) {
      stopCameraStream();
      return;
    }

    let cancelled = false;
    const startCamera = async () => {
      stopCameraStream();
      setError(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraOpen(false);
        setError(
          'Kamera langsung tidak tersedia di browser/konteks ini (butuh HTTPS atau localhost). Silakan gunakan tombol "Foto dari Galeri / Kamera HP".',
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraReady(true);
      } catch (err) {
        if (cancelled) return;
        setCameraOpen(false);
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')) {
          setError('Izin akses kamera ditolak. Izinkan kamera di browser atau unggah foto dokumen.');
        } else {
          setError(
            'Kamera tidak ditemukan atau sedang dipakai aplikasi lain. Anda tetap bisa memilih foto dokumen dari galeri.',
          );
        }
      }
    };

    void startCamera();
    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [cameraOpen, facingMode, stopCameraStream]);

  // Render live filter preview whenever draft enters step='filter' or adjustments change
  useEffect(() => {
    if (!draft || draft.step !== 'filter') return;
    let cancelled = false;

    const timer = setTimeout(async () => {
      setRenderingPreview(true);
      try {
        const rendered = await renderScannedPageToBlob(
          draft.sourceUrl,
          draft.corners,
          draft.adjustments,
          { maxDim: 920, quality: 0.85 },
        );
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(rendered.blob);
        setDraftPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal merender pratinjau filter.');
        }
      } finally {
        if (!cancelled) setRenderingPreview(false);
      }
    }, 60);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    draft?.step,
    draft?.sourceUrl,
    draft?.corners,
    draft?.adjustments.filter,
    draft?.adjustments.brightness,
    draft?.adjustments.contrast,
    draft?.adjustments.rotation,
  ]);

  const openEditorForFile = async (file: File) => {
    setError(null);
    setResult(null);
    const sourceUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageFromUrl(sourceUrl);
      const detected = detectCornersFromImage(img);
      setDraft({
        editingId: null,
        sourceName: file.name,
        sourceUrl,
        ownsSourceUrl: true,
        corners: detected,
        adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
        step: 'crop',
      });
    } catch (err) {
      URL.revokeObjectURL(sourceUrl);
      setError(err instanceof Error ? err.message : 'Gagal membuka foto dokumen.');
    }
  };

  const quickBatchImportFiles = async (files: File[]) => {
    setError(null);
    setResult(null);
    setSavingPage(true);

    try {
      const added: ScannedPageItem[] = [];
      for (const file of files) {
        const sourceUrl = URL.createObjectURL(file);
        try {
          const img = await loadImageFromUrl(sourceUrl);
          const corners = detectCornersFromImage(img);
          const adjustments = { ...DEFAULT_SCAN_ADJUSTMENTS };
          const rendered = await renderScannedPageToBlob(sourceUrl, corners, adjustments, {
            maxDim: 720,
            quality: 0.82,
          });
          added.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            sourceName: file.name,
            sourceUrl,
            corners,
            adjustments,
            previewUrl: URL.createObjectURL(rendered.blob),
            width: rendered.width,
            height: rendered.height,
          });
        } catch {
          URL.revokeObjectURL(sourceUrl);
        }
      }
      if (added.length > 0) {
        setPages((prev) => [...prev, ...added]);
      } else {
        setError('Gagal memproses foto yang dipilih.');
      }
    } finally {
      setSavingPage(false);
    }
  };

  const handleIncomingFiles = async (fileList: FileList | File[]) => {
    const valid = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (valid.length === 0) {
      setError('Mohon pilih file foto/gambar dokumen (JPG, PNG, WebP).');
      return;
    }

    if (valid.length === 1) {
      await openEditorForFile(valid[0]);
    } else {
      // Multi-photo batch scan: auto-detect corners & apply Magic Color, user can tap any page to fine-tune
      await quickBatchImportFiles(valid);
    }
  };

  const handleCapturePhoto = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94),
    );
    canvas.width = 0;
    canvas.height = 0;

    if (!blob) {
      setError('Gagal mengambil gambar dari kamera.');
      return;
    }

    setCameraOpen(false);
    const capturedFile = new File([blob], `scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
    await openEditorForFile(capturedFile);
  };

  const handleAutoDetectDraft = async () => {
    if (!draft) return;
    try {
      const img = await loadImageFromUrl(draft.sourceUrl);
      const detected = detectCornersFromImage(img);
      setDraft((prev) => (prev ? { ...prev, corners: detected } : null));
    } catch {
      // Ignore
    }
  };

  const closeDraft = () => {
    if (draft?.ownsSourceUrl) {
      URL.revokeObjectURL(draft.sourceUrl);
    }
    if (draftPreviewUrl) {
      URL.revokeObjectURL(draftPreviewUrl);
      setDraftPreviewUrl(null);
    }
    setDraft(null);
  };

  const saveDraftToPages = async () => {
    if (!draft) return;
    setSavingPage(true);
    setError(null);

    try {
      const rendered = await renderScannedPageToBlob(
        draft.sourceUrl,
        draft.corners,
        draft.adjustments,
        { maxDim: 920, quality: 0.86 },
      );
      const previewUrl = URL.createObjectURL(rendered.blob);

      if (draft.editingId) {
        setPages((prev) =>
          prev.map((p) => {
            if (p.id !== draft.editingId) return p;
            URL.revokeObjectURL(p.previewUrl);
            return {
              ...p,
              corners: cloneCorners(draft.corners),
              adjustments: { ...draft.adjustments },
              previewUrl,
              width: rendered.width,
              height: rendered.height,
            };
          }),
        );
      } else {
        const newPage: ScannedPageItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sourceName: draft.sourceName,
          sourceUrl: draft.sourceUrl,
          corners: cloneCorners(draft.corners),
          adjustments: { ...draft.adjustments },
          previewUrl,
          width: rendered.width,
          height: rendered.height,
        };
        setPages((prev) => [...prev, newPage]);
      }

      if (draftPreviewUrl) {
        URL.revokeObjectURL(draftPreviewUrl);
        setDraftPreviewUrl(null);
      }
      setDraft(null);
      setResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan hasil scan.');
    } finally {
      setSavingPage(false);
    }
  };

  const openExistingPageEditor = (page: ScannedPageItem, step: 'crop' | 'filter' = 'crop') => {
    setError(null);
    setDraft({
      editingId: page.id,
      sourceName: page.sourceName,
      sourceUrl: page.sourceUrl,
      ownsSourceUrl: false,
      corners: cloneCorners(page.corners),
      adjustments: { ...page.adjustments },
      step,
    });
  };

  const quickRotatePage = async (page: ScannedPageItem) => {
    const nextRotation = (((page.adjustments.rotation + 90) % 360) as 0 | 90 | 180 | 270);
    const nextAdj: ScanAdjustments = { ...page.adjustments, rotation: nextRotation };
    setResult(null);
    try {
      const rendered = await renderScannedPageToBlob(page.sourceUrl, page.corners, nextAdj, {
        maxDim: 720,
        quality: 0.84,
      });
      const nextPreview = URL.createObjectURL(rendered.blob);
      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== page.id) return p;
          URL.revokeObjectURL(p.previewUrl);
          return {
            ...p,
            adjustments: nextAdj,
            previewUrl: nextPreview,
            width: rendered.width,
            height: rendered.height,
          };
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memutar halaman.');
    }
  };

  const movePage = (from: number, to: number) => {
    if (to < 0 || to >= pages.length || from === to) return;
    setResult(null);
    setPages((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  };

  const removePage = (id: string) => {
    setResult(null);
    setPages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) {
        URL.revokeObjectURL(target.sourceUrl);
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const clearAllPages = () => {
    for (const p of pages) {
      URL.revokeObjectURL(p.sourceUrl);
      URL.revokeObjectURL(p.previewUrl);
    }
    setPages([]);
    setResult(null);
    setError(null);
    setProgress(null);
  };

  const handleExportPdf = async () => {
    if (pages.length === 0) return;
    setError(null);
    setResult(null);
    setExporting(true);
    setProgress({ percent: 5, stage: 'Menyiapkan dokumen hasil scan...' });

    try {
      const res = await exportScannedPagesToPdf(
        pages.map((p) => ({
          sourceUrl: p.sourceUrl,
          corners: p.corners,
          adjustments: p.adjustments,
        })),
        {
          pageSize,
          margin,
          quality: quality / 100,
          outputName,
          onProgress: (percent, stage) => setProgress({ percent, stage }),
        },
      );
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengekspor hasil scan ke PDF.');
    } finally {
      setExporting(false);
    }
  };

  const handlePreviewPdf = () => {
    if (!result) return;
    const url = URL.createObjectURL(result.blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const handleForwardToCompress = () => {
    if (!result) return;
    const pdfFile = new File([result.blob], result.filename, { type: 'application/pdf' });
    onSendToCompress(pdfFile);
  };

  const filterLabel = (f: ScanFilter) =>
    FILTER_OPTIONS.find((opt) => opt.id === f)?.label ?? f;

  return (
    <section className="panel-card" aria-label="Scanner Foto ke PDF">
      <div className="panel-header">
        <h2 className="panel-title">Scanner Dokumen ke PDF</h2>
        <p className="panel-subtitle">
          Foto dokumen lewat kamera atau galeri, luruskan perspektif dengan 4 titik sudut, terapkan filter <strong>Magic Color</strong> / <strong>Hitam Putih</strong> ala CamScanner, lalu ekspor jadi PDF multi-halaman.
        </p>
      </div>

      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden-input"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleIncomingFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <input
        ref={mobileCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden-input"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleIncomingFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* VIEW 1: LIVE CAMERA */}
      {cameraOpen && (
        <div className="scanner-camera-box">
          <div className="camera-viewport">
            <video ref={videoRef} playsInline muted autoPlay className="camera-video" />
            <div className="camera-guide" aria-hidden="true">
              <span className="guide-corner tl" />
              <span className="guide-corner tr" />
              <span className="guide-corner br" />
              <span className="guide-corner bl" />
              <span className="camera-guide-hint">Posisikan dokumen di dalam bingkai</span>
            </div>
          </div>

          <div className="camera-controls">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
              }
            >
              <RefreshCw size={16} />
              Ganti Kamera
            </button>

            <button
              type="button"
              className="shutter-btn"
              onClick={() => void handleCapturePhoto()}
              disabled={!cameraReady}
              aria-label="Ambil foto dokumen"
              title="Ambil foto dokumen"
            >
              <span className="shutter-inner" />
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setCameraOpen(false)}
            >
              <X size={16} />
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* VIEW 2: 4-CORNER CROPPER & FILTER EDITOR */}
      {!cameraOpen && draft && (
        <div className="scanner-editor">
          <div className="scanner-editor-header">
            <div className="scanner-steps">
              <button
                type="button"
                className={`step-pill ${draft.step === 'crop' ? 'active' : ''}`}
                onClick={() => setDraft((prev) => (prev ? { ...prev, step: 'crop' } : null))}
              >
                <Crop size={15} />
                1. Potong &amp; Luruskan Sudut
              </button>
              <button
                type="button"
                className={`step-pill ${draft.step === 'filter' ? 'active' : ''}`}
                onClick={() => setDraft((prev) => (prev ? { ...prev, step: 'filter' } : null))}
              >
                <Sparkles size={15} />
                2. Filter &amp; Sempurnakan
              </button>
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={closeDraft}
              disabled={savingPage}
            >
              <X size={16} />
              Batal
            </button>
          </div>

          {draft.step === 'crop' ? (
            <>
              <CornerCropper
                imageUrl={draft.sourceUrl}
                corners={draft.corners}
                onChange={(next) =>
                  setDraft((prev) => (prev ? { ...prev, corners: next } : null))
                }
              />

              <div className="scanner-toolbar">
                <div className="scanner-toolbar-group">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void handleAutoDetectDraft()}
                  >
                    <ScanLine size={16} />
                    Deteksi Otomatis
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      setDraft((prev) =>
                        prev ? { ...prev, corners: cloneCorners(FULL_FRAME_CORNERS) } : null,
                      )
                    }
                  >
                    <Maximize2 size={16} />
                    Penuh
                  </button>
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    setDraft((prev) => (prev ? { ...prev, step: 'filter' } : null))
                  }
                >
                  Lanjut ke Filter
                  <ArrowRight size={16} />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="scanner-preview-stage">
                {draftPreviewUrl ? (
                  <img
                    src={draftPreviewUrl}
                    alt="Pratinjau hasil scan"
                    className="scanner-preview-img"
                  />
                ) : (
                  <div className="scanner-preview-loading">Memproses pratinjau scan...</div>
                )}
                {renderingPreview && (
                  <span className="preview-updating-badge">Memperbarui filter...</span>
                )}
              </div>

              <div className="filter-strip" role="radiogroup" aria-label="Pilih filter scan">
                {FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={draft.adjustments.filter === opt.id}
                    className={`filter-chip ${draft.adjustments.filter === opt.id ? 'active' : ''}`}
                    onClick={() =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              adjustments: { ...prev.adjustments, filter: opt.id },
                            }
                          : null,
                      )
                    }
                  >
                    <span className="filter-chip-title">{opt.label}</span>
                    <span className="filter-chip-desc">{opt.desc}</span>
                  </button>
                ))}
              </div>

              <div className="form-grid" style={{ marginTop: 14 }}>
                <div className="field">
                  <label htmlFor="scan-brightness" className="field-label">
                    <span>Kecerahan</span>
                    <span className="field-hint">
                      {draft.adjustments.brightness > 0
                        ? `+${draft.adjustments.brightness}`
                        : draft.adjustments.brightness}
                    </span>
                  </label>
                  <input
                    id="scan-brightness"
                    type="range"
                    min={-40}
                    max={40}
                    step={2}
                    className="range-input"
                    value={draft.adjustments.brightness}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              adjustments: {
                                ...prev.adjustments,
                                brightness: Number(e.target.value),
                              },
                            }
                          : null,
                      )
                    }
                  />
                </div>

                <div className="field">
                  <label htmlFor="scan-contrast" className="field-label">
                    <span>Kontras</span>
                    <span className="field-hint">
                      {draft.adjustments.contrast > 0
                        ? `+${draft.adjustments.contrast}`
                        : draft.adjustments.contrast}
                    </span>
                  </label>
                  <input
                    id="scan-contrast"
                    type="range"
                    min={-40}
                    max={40}
                    step={2}
                    className="range-input"
                    value={draft.adjustments.contrast}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              adjustments: {
                                ...prev.adjustments,
                                contrast: Number(e.target.value),
                              },
                            }
                          : null,
                      )
                    }
                  />
                </div>
              </div>

              <div className="scanner-toolbar">
                <div className="scanner-toolbar-group">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      setDraft((prev) => (prev ? { ...prev, step: 'crop' } : null))
                    }
                  >
                    <ArrowLeft size={16} />
                    Ubah Sudut
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              adjustments: {
                                ...prev.adjustments,
                                rotation: (((prev.adjustments.rotation + 90) % 360) as
                                  | 0
                                  | 90
                                  | 180
                                  | 270),
                              },
                            }
                          : null,
                      )
                    }
                  >
                    <RotateCw size={16} />
                    Putar 90°
                  </button>
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void saveDraftToPages()}
                  disabled={savingPage}
                >
                  <Check size={17} />
                  {savingPage
                    ? 'Menyimpan...'
                    : draft.editingId
                      ? 'Simpan Perubahan'
                      : 'Tambahkan Halaman'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* VIEW 3: MAIN SCANNER DECK */}
      {!cameraOpen && !draft && (
        <>
          <div className="scanner-entry-grid">
            <button
              type="button"
              className="scanner-action-card"
              onClick={() => setCameraOpen(true)}
              disabled={savingPage || exporting}
            >
              <div className="dropzone-icon">
                <Camera size={22} />
              </div>
              <span className="scanner-action-title">Buka Kamera Langsung</span>
              <span className="dropzone-hint">
                Potret dokumen langsung dengan panduan bingkai kamera
              </span>
            </button>

            <div
              className={`dropzone compact ${dragging ? 'dragging' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => galleryInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  galleryInputRef.current?.click();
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
                if (e.dataTransfer.files?.length) void handleIncomingFiles(e.dataTransfer.files);
              }}
            >
              <div className="dropzone-icon">
                <Upload size={22} />
              </div>
              <p className="dropzone-title">
                {savingPage ? 'Memproses foto scan...' : 'Pilih Foto Dokumen dari Galeri / File'}
              </p>
              <p className="dropzone-hint">
                1 foto langsung masuk editor 4 sudut · banyak foto otomatis dipindai massal
              </p>
            </div>
          </div>

          <div className="mobile-capture-row">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => mobileCameraInputRef.current?.click()}
              disabled={savingPage || exporting}
            >
              <Camera size={15} />
              Gunakan Kamera Bawaan HP (Alternatif)
            </button>
          </div>

          {pages.length > 0 && (
            <>
              <div className="summary-bar">
                <span>
                  <strong>{pages.length}</strong> halaman scan siap dijadikan PDF · Klik ikon pensil
                  untuk ubah sudut atau filter
                </span>
                <button
                  type="button"
                  className="btn btn-danger-ghost"
                  onClick={clearAllPages}
                  disabled={exporting}
                >
                  <Trash2 size={15} />
                  Hapus Semua
                </button>
              </div>

              <div className="image-grid">
                {pages.map((page, idx) => (
                  <div
                    key={page.id}
                    className={`image-card ${dragOverIndex === idx ? 'drag-over' : ''}`}
                    draggable={!exporting}
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverIndex !== idx) setDragOverIndex(idx);
                    }}
                    onDragLeave={() => setDragOverIndex(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIndex !== null) movePage(dragIndex, idx);
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                  >
                    <div
                      className="image-thumb-wrap scanner-thumb-clickable"
                      onClick={() => openExistingPageEditor(page, 'filter')}
                      title="Klik untuk edit sudut & filter"
                    >
                      <img
                        src={page.previewUrl}
                        alt={`Halaman scan ${idx + 1}`}
                        className="image-thumb"
                      />
                      <span className="order-pill">Hal {idx + 1}</span>
                      <span className="filter-pill">{filterLabel(page.adjustments.filter)}</span>
                    </div>
                    <div className="image-card-body">
                      <div>
                        <div className="image-name" title={page.sourceName}>
                          {page.sourceName}
                        </div>
                        <div className="image-size">
                          {page.width}×{page.height} px
                        </div>
                      </div>
                      <div className="card-controls">
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Geser kiri"
                            disabled={exporting || idx === 0}
                            onClick={() => movePage(idx, idx - 1)}
                          >
                            <ArrowLeft size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Geser kanan"
                            disabled={exporting || idx === pages.length - 1}
                            onClick={() => movePage(idx, idx + 1)}
                          >
                            <ArrowRight size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Edit sudut & filter"
                            disabled={exporting}
                            onClick={() => openExistingPageEditor(page, 'crop')}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Putar 90°"
                            disabled={exporting}
                            onClick={() => void quickRotatePage(page)}
                          >
                            <RotateCw size={14} />
                          </button>
                        </div>
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="Hapus halaman"
                          disabled={exporting}
                          onClick={() => removePage(page.id)}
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
                  <label htmlFor="scan-page-size" className="field-label">
                    Ukuran Halaman PDF
                  </label>
                  <select
                    id="scan-page-size"
                    className="select"
                    value={pageSize}
                    disabled={exporting}
                    onChange={(e) => setPageSize(e.target.value as PdfPageSize)}
                  >
                    <option value="a4">A4 (Standar Dokumen)</option>
                    <option value="letter">Letter (US)</option>
                    <option value="fit">Sesuaikan Proporsi Scan</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="scan-margin" className="field-label">
                    Margin Halaman
                  </label>
                  <select
                    id="scan-margin"
                    className="select"
                    value={margin}
                    disabled={exporting}
                    onChange={(e) => setMargin(e.target.value as PdfMargin)}
                  >
                    <option value="none">Tanpa Margin (Penuh)</option>
                    <option value="small">Kecil (18 pt)</option>
                    <option value="normal">Normal (36 pt)</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="scan-output-name" className="field-label">
                    Nama File Output
                  </label>
                  <input
                    id="scan-output-name"
                    type="text"
                    className="input"
                    value={outputName}
                    disabled={exporting}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="dokumen-scan.pdf"
                  />
                </div>

                <div className="field">
                  <label htmlFor="scan-quality" className="field-label">
                    <span>Kualitas PDF</span>
                    <span className="field-hint">{quality}%</span>
                  </label>
                  <input
                    id="scan-quality"
                    type="range"
                    min={60}
                    max={95}
                    step={5}
                    className="range-input"
                    value={quality}
                    disabled={exporting}
                    onChange={(e) => setQuality(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="actions-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleExportPdf()}
                  disabled={exporting}
                >
                  <ScanLine size={17} />
                  {exporting
                    ? 'Membuat PDF Scan...'
                    : `Buat PDF (${pages.length} Halaman Scan)`}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {exporting && progress && (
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

      {result && !cameraOpen && !draft && (
        <div className="result-card">
          <div className="result-top">
            <div className="result-badge">
              <CheckCircle2 size={19} />
              PDF Hasil Scan Siap Diunduh!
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
            <button type="button" className="btn btn-secondary" onClick={handlePreviewPdf}>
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
