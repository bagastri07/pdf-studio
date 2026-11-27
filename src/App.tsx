import { useCallback, useState } from 'react';
import { FileImage, FileText, Layers, Minimize2, ShieldCheck } from 'lucide-react';
import { CompressPdfTab } from './components/CompressPdfTab';
import { ImageToPdfTab } from './components/ImageToPdfTab';
import { MergePdfTab } from './components/MergePdfTab';

type ToolTab = 'compress' | 'image-to-pdf' | 'merge';

export function App() {
  const [activeTab, setActiveTab] = useState<ToolTab>('compress');
  const [pendingCompressFile, setPendingCompressFile] = useState<File | null>(null);

  const handleSendToCompress = useCallback((file: File) => {
    setPendingCompressFile(file);
    setActiveTab('compress');
  }, []);

  const handleConsumeIncomingFile = useCallback(() => {
    setPendingCompressFile(null);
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
              <p className="brand-subtitle">Kompres Target Ukuran · Gambar ke PDF · Gabung PDF</p>
            </div>
          </div>

          <div className="privacy-badge">
            <ShieldCheck size={15} />
            <span>100% Lokal di Browser</span>
          </div>
        </div>
      </header>

      <main className="app-main">
        <nav className="tabs-nav" aria-label="Pilih alat PDF">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'compress' ? 'active' : ''}`}
            onClick={() => setActiveTab('compress')}
          >
            <Minimize2 size={20} />
            <span className="tab-meta">
              <span>Kompres PDF</span>
              <span className="tab-desc">Atur target ukuran KB/MB</span>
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
              <span className="tab-desc">Satukan banyak file PDF</span>
            </span>
          </button>
        </nav>

        <div hidden={activeTab !== 'compress'}>
          <CompressPdfTab
            incomingFile={pendingCompressFile}
            onConsumeIncomingFile={handleConsumeIncomingFile}
          />
        </div>
        <div hidden={activeTab !== 'image-to-pdf'}>
          <ImageToPdfTab onSendToCompress={handleSendToCompress} />
        </div>
        <div hidden={activeTab !== 'merge'}>
          <MergePdfTab onSendToCompress={handleSendToCompress} />
        </div>
      </main>

      <footer className="app-footer">
        Semua proses berjalan langsung di perangkat Anda menggunakan Web API — tidak ada file yang dikirim ke server.
      </footer>
    </div>
  );
}

export default App;
