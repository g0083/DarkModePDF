import download from 'downloadjs';
import { memo, useCallback, useEffect, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { Document, Page, pdfjs } from 'react-pdf';
import { AdsWebConfig } from './AdsWebConfig';
import AdBanner from './components/AdBanner';
import * as FileSystem from './FileSystemMock';
import { invertPdfColors, invertPdfSmart } from './pdfUtils';
import { translations, type Language, type TranslationType } from './translations';

// Setup pdf.js worker
pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';

// Types
type AppScreen = 'home' | 'dashboard' | 'processing' | 'result';

interface PdfFileItem {
  id: string;
  file: File;
  originalUrl: string;
  processedUrl: string | null;
  status: 'idle' | 'processing' | 'success' | 'error';
  progress: number;
  error?: string;
  numPages: number;
}

// Icons (Reusable)
const Icons = {
  Upload: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.233-2.33 3 3 0 013.758 3.848A3.752 3.752 0 0118 19.5H6.75z" />
    </svg>
  ),
  Plus: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
    </svg>
  ),
  Trash: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
    </svg>
  ),
  CheckCircle: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path fillRule="evenodd" d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12zm13.36-1.814a.75.75 0 10-1.22-.872l-3.236 4.53L9.53 12.22a.75.75 0 00-1.06 1.06l2.25 2.25a.75.75 0 001.14-.094l3.75-5.25z" clipRule="evenodd" />
    </svg>
  ),
  Home: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
    </svg>
  ),
  Save: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
    </svg>
  ),
  ArrowLeft: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
    </svg>
  ),
  File: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
    </svg>
  ),
  Download: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
    </svg>
  ),
  Refresh: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
    </svg>
  ),
  ChevronRight: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
    </svg>
  ),
  ShieldCheck: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 01-1.043 3.296 3.745 3.745 0 01-3.296 1.043A3.745 3.745 0 0112 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 01-3.296-1.043 3.745 3.745 0 01-1.043-3.296A3.745 3.745 0 013 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 011.043-3.296 3.746 3.746 0 013.296-1.043A3.746 3.746 0 0112 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 013.296 1.043 3.746 3.746 0 011.043 3.296A3.745 3.745 0 0121 12z" />
    </svg>
  ),
  PlayStore: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M4.5 3.75a.75.75 0 00-1.28.53v15.44a.75.75 0 001.28.53l13.5-7.72a.75.75 0 000-1.06L4.5 3.75z" />
    </svg>
  ),
  DevicePhoneMobile: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 1.5H8.25A2.25 2.25 0 006 3.75v16.5a2.25 2.25 0 002.25 2.25h7.5A2.25 2.25 0 0018 20.25V3.75a2.25 2.25 0 00-2.25-2.25H13.5m-3 0V3h3V1.5m-3 0h3m-3 18.75h3" />
    </svg>
  ),
  Language: (props: any) => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418" />
    </svg>
  )
};

// PDF Preview Component
const PDFScrollView = memo(({ url, numPages, onPageLoadSuccess, className, loadingText, errorText }: { url: string, numPages: number, onPageLoadSuccess: (num: number) => void, className?: string, loadingText: string, errorText: string }) => {
  return (
    <div className={`flex flex-col items-center gap-4 py-8 w-full ${className}`}>
      <Document
        file={url}
        onLoadSuccess={({ numPages }) => onPageLoadSuccess(numPages)}
        loading={<div className="p-10 text-gray-500 animate-pulse">{loadingText}</div>}
        className="flex flex-col gap-4"
        error={<div className="text-red-400 p-4">{errorText}</div>}
      >
        {Array.from(new Array(numPages), (_el, index) => (
          <div key={`page_${index + 1}`} className="relative shadow-2xl rounded-lg overflow-hidden ring-1 ring-gray-700 bg-gray-900">
            <Page
              pageNumber={index + 1}
              width={Math.min(600, window.innerWidth - 32)}
              renderTextLayer={false}
              renderAnnotationLayer={false}
              loading={''}
            />
            <div className="absolute top-2 right-2 bg-black/50 text-white text-xs px-2 py-1 rounded backdrop-blur-sm">
              {index + 1}
            </div>
          </div>
        ))}
      </Document>
    </div>
  );
});

function App() {
  const [lang, setLang] = useState<Language>('en');
  const [files, setFiles] = useState<PdfFileItem[]>([]);
  const [mode, setMode] = useState<'smart' | 'standard'>('smart');
  const [screen, setScreen] = useState<AppScreen>('home');
  const [viewingFileId, setViewingFileId] = useState<string | null>(null);
  const [storeLink, setStoreLink] = useState<string | null>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  const t: TranslationType = translations[lang];

  useEffect(() => {
    // Auto detect language
    const userLang = navigator.language.split('-')[0];
    if (userLang === 'ja') {
      setLang('ja');
    }

    // Fetch Store Link (Relative path as requested)
    fetch('./storelink.txt')
      .then(res => res.text())
      .then(text => setStoreLink(text.trim()))
      .catch(() => setStoreLink(null));

    // PWA Install Prompt Listener
    const handler = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const toggleLanguage = () => {
    setLang(prev => prev === 'en' ? 'ja' : 'en');
  };

  const handleInstallClick = () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then((choiceResult: any) => {
        if (choiceResult.outcome === 'accepted') {
          setDeferredPrompt(null);
        }
      });
    }
  };

  // Process Logic
  const processFile = async (fileItem: PdfFileItem) => {
    try {
      const onProgress = (current: number, total: number) => {
        // If total is 100, we treat it as percentage directly from pdfUtils
        // If not, calculate it (Standard mode might use page counts)
        const percentage = total === 100 ? current : Math.round((current / total) * 100);
        setFiles(prev => prev.map(f => f.id === fileItem.id ? { ...f, progress: percentage } : f));
      };

      let result;
      if (mode === 'standard') {
        result = await invertPdfColors(fileItem.originalUrl, fileItem.file.name, false, onProgress);
      } else {
        result = await invertPdfSmart(fileItem.originalUrl, fileItem.file.name, onProgress, false);
      }

      if (result.success && result.uri) {
        const base64 = await FileSystem.readAsStringAsync(result.uri, { encoding: 'base64' });
        const byteCharacters = atob(base64);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const blob = new Blob([byteArray], { type: 'application/pdf' });
        const newUrl = URL.createObjectURL(blob);

        setFiles(prev => prev.map(f => f.id === fileItem.id ? { ...f, status: 'success', processedUrl: newUrl, progress: 100 } : f));
      } else {
        setFiles(prev => prev.map(f => f.id === fileItem.id ? { ...f, status: 'error', error: result.error || 'Unknown error' } : f));
      }

    } catch (e: any) {
      setFiles(prev => prev.map(f => f.id === fileItem.id ? { ...f, status: 'error', error: e.message } : f));
    }
  };

  const handleConvert = async () => {
    setScreen('processing');
    // Process all idle files
    const targets = files.filter(f => f.status === 'idle' || f.status === 'error');

    await Promise.all(targets.map(f => {
      setFiles(prev => prev.map(item => item.id === f.id ? { ...item, status: 'processing', progress: 0 } : item));
      return processFile(f);
    }));

    setScreen('result');
  };

  // Handlers
  const onDrop = useCallback((acceptedFiles: File[]) => {
    const newFiles = acceptedFiles.map(file => ({
      id: Math.random().toString(36).substring(2, 9) + Date.now().toString(36),
      file,
      originalUrl: URL.createObjectURL(file),
      processedUrl: null,
      status: 'idle' as const,
      progress: 0,
      numPages: 0
    }));

    setFiles(prev => [...prev, ...newFiles]);
    setScreen('dashboard');
  }, []);

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    multiple: true,
    noClick: true,
    noKeyboard: true
  });

  const resetApp = () => {
    setFiles([]);
    setScreen('home');
    setViewingFileId(null);
  };

  const handleBack = () => {
    if (viewingFileId) {
      setViewingFileId(null);
    } else {
      resetApp();
    }
  };

  const downloadFile = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const f = files.find(file => file.id === id);
    if (f && f.processedUrl) {
      download(f.processedUrl, f.file.name.replace('.pdf', '_dark.pdf'));
    }
  };

  const updateNumPages = useCallback((fileId: string, num: number) => {
    setFiles(prev => {
      const target = prev.find(f => f.id === fileId);
      if (target && target.numPages !== num) {
        return prev.map(f => f.id === fileId ? { ...f, numPages: num } : f);
      }
      return prev;
    });
  }, []);

  // Helper to render the Convert/Add buttons
  const ActionButtons = ({ processing, single, onConvert, onAdd }: any) => (
    <div className="flex gap-2">
      <button
        onClick={onAdd}
        disabled={processing}
        className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-white font-medium rounded-lg transition-colors border border-gray-700 flex items-center gap-2"
      >
        <Icons.Plus className="w-4 h-4" /> {t.add}
      </button>
      <button
        onClick={onConvert}
        disabled={processing}
        className={`
                    px-6 py-2 rounded-lg font-bold shadow-lg transition-transform flex items-center gap-2
                    ${processing ? 'bg-gray-800 text-gray-500 cursor-not-allowed' : 'bg-emerald-600 hover:bg-emerald-500 text-white hover:scale-105 active:scale-95'}
                `}
      >
        {processing ? t.processing : single ? t.convert : t.convertAll}
      </button>
    </div>
  );

  // Constants
  const isHome = screen === 'home';

  // Header Component (Inlined to access props)
  const HeaderComponent = ({ title, onBack }: { title: string, onBack: () => void }) => (
    <header className="relative z-20 px-4 py-3 md:px-6 md:py-4 border-b border-gray-800 bg-[#0F1115]/80 backdrop-blur-md flex items-center justify-between">
      <div className='flex items-center'>
        <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white transition-colors">
          <Icons.ArrowLeft className="w-6 h-6" />
        </button>
        <h1 className="text-lg font-bold text-white ml-2">{title}</h1>
      </div>
      <button
        onClick={toggleLanguage}
        className="flex items-center gap-2 px-3 py-1 bg-gray-800 hover:bg-gray-700 rounded-full border border-gray-700 text-xs text-white transition-colors"
      >
        <Icons.Language className="w-4 h-4" />
        {t.changeLang}
      </button>
    </header>
  );

  // SCREEN: HOME
  if (screen === 'home') {
    return (
      <div className="min-h-screen bg-[#0F1115] text-gray-100 flex flex-col justify-center items-center p-4 md:p-6" {...getRootProps()}>
        <input {...getInputProps()} />
        <BackgroundGradients />

        {/* Top Actions Container */}
        <div className="absolute top-4 left-0 right-0 px-4 md:px-6 z-50 flex justify-between items-start pointer-events-none">
          <div className="pointer-events-auto flex flex-wrap gap-2 md:gap-3 max-w-[70%]">
            {deferredPrompt && (
              <button
                onClick={handleInstallClick}
                className="flex items-center gap-2 bg-emerald-600/90 hover:bg-emerald-500 text-white px-3 py-1.5 md:px-4 md:py-2 rounded-full text-xs md:text-sm font-bold shadow-lg backdrop-blur-md transition-all hover:scale-105"
              >
                <Icons.DevicePhoneMobile className="w-3 h-3 md:w-4 md:h-4" />
                {t.installApp}
              </button>
            )}
            {storeLink && (
              <a
                href={storeLink}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="flex items-center gap-2 bg-gray-800/80 hover:bg-gray-700 text-white px-4 py-2 rounded-full text-sm font-bold shadow-lg backdrop-blur-md transition-all hover:scale-105 border border-gray-700"
              >
                <Icons.PlayStore className="w-4 h-4 text-green-400" />
                {t.googlePlay}
              </a>
            )}
          </div>

          <div className="pointer-events-auto flex-shrink-0">
            <button
              onClick={(e) => { e.stopPropagation(); toggleLanguage(); }}
              className="flex items-center gap-2 px-3 py-1.5 md:px-4 md:py-2 bg-gray-900/50 hover:bg-gray-800 text-white rounded-full border border-gray-700 backdrop-blur-md transition-all text-xs md:text-sm font-medium"
            >
              <Icons.Language className="w-4 h-4" />
              {t.changeLang}
            </button>
          </div>
        </div>

        <div className="z-10 text-center max-w-2xl w-full pb-24">
          <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-emerald-400 to-teal-400 mb-8">
            {t.title}
          </h1>
          <div
            onClick={open}
            className={`
                            w-full aspect-video border-2 border-dashed rounded-3xl p-6 md:p-10 cursor-pointer transition-all duration-300 ease-out
                            flex flex-col items-center justify-center gap-4 bg-gray-900/30 backdrop-blur-sm
                            ${isDragActive
                ? 'border-emerald-500 bg-emerald-500/10 shadow-[0_0_50px_-12px_rgba(16,185,129,0.25)]'
                : 'border-gray-700 hover:border-gray-600 hover:bg-gray-800/50'}
                        `}
          >
            <Icons.Upload className={`w-12 h-12 md:w-16 md:h-16 ${isDragActive ? 'text-emerald-400' : 'text-gray-500'}`} />
            <div>
              <h3 className="text-lg md:text-xl font-bold text-white mb-2">{t.selectFiles}</h3>
              <p className="text-sm md:text-base text-gray-400">{t.dragDrop}</p>
            </div>
          </div>

          {/* Privacy Notice */}
          <div className="mt-8 flex items-center justify-center gap-2 text-gray-500 text-sm bg-gray-900/50 py-2 px-4 rounded-full border border-gray-800 backdrop-blur-sm mx-auto w-fit">
            <Icons.ShieldCheck className="w-4 h-4 text-green-500" />
            <span>{t.privacy}</span>
          </div>
        </div>

        {/* Fixed Bottom Ad Banner */}
        <div className="fixed bottom-0 left-0 right-0 z-50 bg-[#0F1115]/90 backdrop-blur-md border-t border-gray-800 py-2 flex justify-center min-h-[60px]">
          <div className="w-full max-w-5xl px-4">
            <AdBanner slot={AdsWebConfig.slots.bottomBanner} responsive={true} />
          </div>
        </div>
      </div>
    );
  }

  // SCREEN: DASHBOARD
  if (screen === 'dashboard' || screen === 'processing') {
    const viewingItem = viewingFileId
      ? files.find(f => f.id === viewingFileId)
      : (files.length === 1 ? files[0] : null);

    const showDetail = !!viewingItem;

    return (
      <div className="min-h-screen bg-[#0F1115] text-gray-100 flex flex-col" {...getRootProps()}>
        <input {...getInputProps()} />
        <BackgroundGradients />
        <HeaderComponent title={t.dashboard} onBack={handleBack} />

        <main className="flex-1 flex flex-col max-w-5xl w-full mx-auto p-4 pb-24 z-10 overflow-hidden">
          {/* Mode Toggle */}
          <div className="flex flex-col items-center mb-6">
            {screen === 'processing' && (
              <div className="w-full max-w-[336px] mb-6">
                <AdBanner slot={AdsWebConfig.slots.interstitial} format="auto" />
              </div>
            )}
            <div className="bg-gray-900/80 p-1 rounded-lg flex gap-1 border border-gray-800 backdrop-blur-sm mb-2">
              <button
                onClick={() => setMode('standard')}
                disabled={screen === 'processing'}
                className={`px-3 py-1.5 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-all ${mode === 'standard' ? 'bg-emerald-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}
              >
                {t.standard}
              </button>
              <button
                onClick={() => setMode('smart')}
                disabled={screen === 'processing'}
                className={`px-3 py-1.5 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-all ${mode === 'smart' ? 'bg-emerald-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}
              >
                {t.smart}
              </button>
            </div>
            <p className="text-xs text-gray-500 max-w-[280px] md:max-w-sm text-center px-4">
              {mode === 'standard' ? t.standardDesc : t.smartDesc}
            </p>
          </div>

          {/* Top Actions for Single View - Accessibility Improvement */}
          {showDetail && viewingItem && (
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 px-2 gap-3">
              <div className="flex items-center gap-3 w-full md:w-auto overflow-hidden">
                <Icons.File className="w-5 h-5 text-emerald-400 flex-shrink-0" />
                <span className="font-bold text-gray-200 truncate">{viewingItem.file.name}</span>
              </div>
              <div className="self-end md:self-auto">
                <ActionButtons
                  processing={screen === 'processing'}
                  single={true}
                  onConvert={handleConvert}
                  onAdd={open}
                />
              </div>
            </div>
          )}

          {/* Progress Indicator for Single File */}
          {showDetail && viewingItem && screen === 'processing' && (
            <div className="w-full bg-gray-800 h-2 rounded-full overflow-hidden mb-6">
              <div className="bg-emerald-500 h-full transition-all duration-300" style={{ width: `${viewingItem.progress}%` }} />
            </div>
          )}

          {/* Content */}
          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {showDetail && viewingItem ? (
              // SINGLE FILE VIEW: PREVIEW
              <div className="flex flex-col items-center">
                <div className="w-full max-w-2xl bg-gray-900/50 rounded-xl border border-gray-800 p-2 md:p-4 min-h-[400px]">
                  <PDFScrollView
                    url={viewingItem.originalUrl}
                    numPages={viewingItem.numPages}
                    onPageLoadSuccess={(n) => updateNumPages(viewingItem.id, n)}
                    loadingText={t.loadingPdf}
                    errorText={t.failedLoadPdf}
                  />
                </div>
              </div>
            ) : (
              // MULTI FILE VIEW: LIST
              <div className="grid grid-cols-1 gap-3">
                <div className="flex justify-between items-center mb-2 px-2">
                  <span className="text-gray-400 text-sm">{files.length} {t.filesSelected}</span>
                  <button onClick={open} className="text-emerald-400 hover:text-emerald-300 text-sm font-bold flex items-center gap-1">
                    <Icons.Plus className="w-4 h-4" /> {t.addMore}
                  </button>
                </div>
                {files.map(f => (
                  <div
                    key={f.id}
                    onClick={() => setViewingFileId(f.id)}
                    className="bg-gray-900/60 border border-gray-800 rounded-xl p-3 md:p-4 flex items-center justify-between group cursor-pointer hover:bg-gray-800/80 transition-all active:scale-[0.99] active:bg-gray-800"
                  >
                    <div className="flex items-center gap-3 md:gap-4 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-gray-800 flex items-center justify-center flex-shrink-0">
                        <Icons.File className="w-6 h-6 text-gray-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-gray-200 truncate text-sm md:text-base">{f.file.name}</p>
                        <div className="flex items-center gap-2">
                          <p className="text-xs text-gray-500">{(f.file.size / 1024 / 1024).toFixed(2)} MB</p>

                          {/* View Detail Hint - Always visible on mobile/desktop for clarity */}
                          <span className="text-emerald-400 text-xs flex items-center gap-0.5 opacity-80 group-hover:opacity-100 transition-opacity">
                            {t.viewDetail} <Icons.ChevronRight className="w-3 h-3" />
                          </span>
                        </div>
                      </div>
                    </div>
                    {screen !== 'processing' && (
                      <button
                        onClick={(e) => { e.stopPropagation(); setFiles(prev => prev.filter(x => x.id !== f.id)); if (files.length === 1) resetApp(); }}
                        className="p-2 text-gray-600 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors z-10"
                      >
                        <Icons.Trash className="w-5 h-5" />
                      </button>
                    )}
                    {screen === 'processing' && f.status === 'processing' && (
                      <div className="text-emerald-400 text-sm font-bold animate-pulse">
                        {f.progress}%
                      </div>
                    )}
                    {screen === 'processing' && f.status === 'success' && (
                      <Icons.CheckCircle className="w-6 h-6 text-green-500" />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Actions (Sticky Bottom) - Also duplicated for Single view for consistency */}
          <div className="mt-4 pt-4 border-t border-gray-800 flex justify-center sticky bottom-0 bg-[#0F1115]/90 backdrop-blur-md pb-4 -mb-4">
            <button
              onClick={handleConvert}
              disabled={screen === 'processing'}
              className={`
                                w-full md:w-auto px-8 py-4 rounded-xl font-bold text-lg shadow-xl shadow-emerald-500/20 transition-all flex items-center justify-center gap-3
                                ${screen === 'processing' ? 'bg-gray-800 text-gray-500 cursor-not-allowed' : 'bg-emerald-600 hover:bg-emerald-500 text-white hover:scale-[1.02] active:scale-95'}
                            `}
            >
              {screen === 'processing' ? t.converting : `${t.convert} ${showDetail ? '' : ''}`}
            </button>
          </div>
        </main>

        {/* Fixed Bottom Ad Banner */}
        <div className="fixed bottom-0 left-0 right-0 z-50 bg-[#0F1115]/90 backdrop-blur-md border-t border-gray-800 py-2 flex justify-center min-h-[60px]">
          <div className="w-full max-w-5xl px-4">
            <AdBanner slot={AdsWebConfig.slots.bottomBanner} responsive={true} />
          </div>
        </div>
      </div>
    );
  }

  // SCREEN: RESULT
  if (screen === 'result') {
    const viewingItem = viewingFileId
      ? files.find(f => f.id === viewingFileId)
      : (files.length === 1 ? files[0] : null);

    const showDetail = !!viewingItem;

    return (
      <div className="min-h-screen bg-[#0F1115] text-gray-100 flex flex-col">
        <BackgroundGradients />
        <HeaderComponent title={t.success} onBack={handleBack} />

        <main className="flex-1 flex flex-col max-w-5xl w-full mx-auto p-6 pb-24 z-10 overflow-hidden">
          {/* Top Actions for Result View */}
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Icons.CheckCircle className="w-6 h-6 text-green-500" />
              {t.success}
            </h2>
            <div className="flex gap-2">
              <button
                onClick={resetApp}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-white font-medium rounded-lg transition-colors border border-gray-700 flex items-center gap-2"
              >
                <Icons.Refresh className="w-4 h-4" /> {t.convertMore}
              </button>
              {showDetail && viewingItem && (
                <button
                  onClick={() => downloadFile(viewingItem.id)}
                  className="px-6 py-2 bg-green-600 hover:bg-green-500 text-white font-bold rounded-lg shadow-lg flex items-center gap-2 transition-transform hover:scale-105"
                >
                  <Icons.Save className="w-4 h-4" /> {t.save}
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {showDetail && viewingItem ? (
              // SINGLE RESULT: PREVIEW
              <div className="flex flex-col items-center">
                {viewingItem.processedUrl ? (
                  <div className="w-full max-w-2xl bg-gray-900/50 rounded-xl border border-gray-800 p-4">
                    <PDFScrollView
                      onPageLoadSuccess={() => { }}
                      url={viewingItem.processedUrl!}
                      numPages={viewingItem.numPages}
                      loadingText={t.loadingPdf}
                      errorText={t.failedLoadPdf}
                    />
                  </div>
                ) : (
                  <div className="text-red-400 bg-red-900/20 p-4 rounded-lg">
                    {t.conversionFailed}: {viewingItem.error}
                  </div>
                )}
              </div>
            ) : (
              // MULTI RESULT: LIST
              <div className="grid grid-cols-1 gap-3">
                {files.map(f => (
                  <div
                    key={f.id}
                    onClick={() => setViewingFileId(f.id)}
                    className="bg-gray-900/60 border border-gray-800 rounded-xl p-4 flex items-center justify-between cursor-pointer hover:bg-gray-800/80 transition-all"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${f.status === 'success' ? 'bg-green-900/30' : 'bg-red-900/30'}`}>
                        {f.status === 'success' ? <Icons.CheckCircle className="w-6 h-6 text-green-500" /> : <Icons.Trash className="w-6 h-6 text-red-500" />}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-gray-200 truncate">{f.file.name}</p>
                        <p className="text-xs text-gray-500">{f.status === 'success' ? t.convertedSuccessfully : t.failed}</p>
                      </div>
                    </div>
                    {f.status === 'success' && (
                      <button
                        onClick={(e) => downloadFile(f.id, e)}
                        className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium rounded-lg transition-colors border border-gray-700"
                      >
                        {t.download}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Actions (Sticky) - Duplicated for easier access if long list */}
          {!showDetail && (
            <div className="mt-8 py-4 border-t border-gray-800 flex justify-center gap-4">
              <button
                onClick={() => files.forEach(f => downloadFile(f.id))}
                className="px-8 py-4 bg-green-600 hover:bg-green-500 text-white font-bold rounded-xl shadow-lg transition-transform hover:scale-[1.02] flex items-center gap-2"
              >
                <Icons.Save className="w-5 h-5" /> {t.downloadAll}
              </button>
            </div>
          )}
        </main>

        {/* Fixed Bottom Ad Banner */}
        <div className="fixed bottom-0 left-0 right-0 z-50 bg-[#0F1115]/90 backdrop-blur-md border-t border-gray-800 py-2 flex justify-center min-h-[60px]">
          <div className="w-full max-w-5xl px-4">
            <AdBanner slot={AdsWebConfig.slots.bottomBanner} responsive={true} />
          </div>
        </div>
      </div>
    );
  }

  return null;
}

// Helper Components
const BackgroundGradients = () => (
  <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
    <div className="absolute -top-[20%] -left-[10%] w-[50%] h-[50%] bg-emerald-900/10 rounded-full blur-[120px]" />
    <div className="absolute top-[40%] -right-[10%] w-[40%] h-[40%] bg-teal-900/10 rounded-full blur-[100px]" />
  </div>
);

export default App;
