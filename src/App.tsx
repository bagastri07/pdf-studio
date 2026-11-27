import { useCallback, useState } from 'react';
import { FileImage, FileText, ImageDown, Layers, Minimize2, ShieldCheck } from 'lucide-react';
import { CompressPdfTab } from './components/CompressPdfTab';
import { CompressImageTab } from './components/CompressImageTab';
import { ImageToPdfTab } from './components/ImageToPdfTab';
import { MergePdfTab } from './components/MergePdfTab';

type ToolTab = 'compress-pdf' | 'compress-image' | 'image-to-pdf' | 'merge';

export function App() {
  const [activeTab, setActiveTab] = useState<ToolTab>('compress-pdf');
  const [pendingCompressPdf, setPendingCompressPdf] = useState<File | null>(null);
  const [pendingPdfImages, setPendingPdfImages] = useState<File[] | null>(null);

  const handleSendToCompressPdf = useCallback((file: File) => {
    setPendingCompressPdf(file);
    setActiveTab('compress-pdf');
  }, []);

  const handleConsumeIncomingPdf = useCallback(() => {
    setPendingCompressPdf(null);
  }, []);

  const handleSendToImageToPdf = useCallback((files: File[]) => {
    setPendingPdfImages(files);
    setActiveTab('image-to-pdf');
  }, []);

  const handleConsumeIncomingImages = useCallback(() => {
    setPendingPdfImages(null);
  }, []);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <div className="brand-icon" aria-hidden="true">
              <FileText size={20} />
            </div>
            <div>
              <h1 className="brand-title">PDF Studio</h1>
              <p className="brand-subtitle">
                Kompres PDF · Kompres Gambar · Gambar ke PDF · Gabung PDF
              </p>
            </div>
          </div>

          <div className="privacy-badge">
            <ShieldCheck size={15} />
            <span>100% Lokal di Browser</span>
          </div>
        </div>
      </header>

      <main className="app-main">
        <nav className="tabs-nav" aria-label="Pilih alat PDF dan Gambar">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'compress-pdf' ? 'active' : ''}`}
            onClick={() => setActiveTab('compress-pdf')}
          >
            <Minimize2 size={20} />
            <span className="tab-meta">
              <span>Kompres PDF</span>
              <span className="tab-desc">Target ukuran KB/MB</span>
            </span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'compress-image' ? 'active' : ''}`}
            onClick={() => setActiveTab('compress-image')}
          >
            <ImageDown size={20} />
            <span className="tab-meta">
              <span>Kompres Gambar</span>
              <span className="tab-desc">Target ukuran KB/MB</span>
            </span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'image-to-pdf' ? 'active' : ''}`}
            onClick={() => setActiveTab('image-to-pdf')}
          >
            <FileImage size={20} />
            <span className="tab-meta">
              <span>Gambar ke PDF</span>
              <span className="tab-desc">JPG, PNG, WebP ke PDF</span>
            </span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'merge' ? 'active' : ''}`}
            onClick={() => setActiveTab('merge')}
          >
            <Layers size={20} />
            <span className="tab-meta">
              <span>Gabung PDF</span>
              <span className="tab-desc">Satukan banyak PDF</span>
            </span>
          </button>
        </nav>

        <div hidden={activeTab !== 'compress-pdf'}>
          <CompressPdfTab
            incomingFile={pendingCompressPdf}
            onConsumeIncomingFile={handleConsumeIncomingPdf}
          />
        </div>
        <div hidden={activeTab !== 'compress-image'}>
          <CompressImageTab onSendToImageToPdf={handleSendToImageToPdf} />
        </div>
        <div hidden={activeTab !== 'image-to-pdf'}>
          <ImageToPdfTab
            onSendToCompress={handleSendToCompressPdf}
            incomingFiles={pendingPdfImages}
            onConsumeIncomingFiles={handleConsumeIncomingImages}
          />
        </div>
        <div hidden={activeTab !== 'merge'}>
          <MergePdfTab onSendToCompress={handleSendToCompressPdf} />
        </div>
      </main>

      <footer className="app-footer">
        Semua proses berjalan langsung di perangkat Anda menggunakan Web API — tidak ada file yang dikirim ke server.
      </footer>
    </div>
  );
}

export default App;
