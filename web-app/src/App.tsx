import download from 'downloadjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { pdfjs } from 'react-pdf';
import { darkTheme, lightTheme } from '../../shared/tokens';
import { createZipArchive } from '../../shared/zipUtils';
import { getCompressionErrorKey, getCompressionSizeText, getImageFormatLabel, validateImageBatch } from '../../shared/imageCompression';
import { AppHeader } from './components/AppHeader';
import { Icons } from './components/Icons';
import { PdfPreview } from './components/PdfPreview';
import {
    compressImagesWeb,
    convertPdfToImagesWeb,
    mergePdfsWeb,
    protectPdfWeb,
    rasterizeAndInvertPdfWeb,
    renderPdfThumbnailsWeb,
    renderSinglePagePreviewWeb,
    rotatePdfWeb,
    splitPdfWeb,
    unlockPdfWeb,
    invertPdfSmartWeb,
    type GeneratedWebImageItem,
} from './pdfUtils';
import {
    WebHistoryStorage,
    WebSettings,
    type ConversionMode,
    type HistoryRecord,
    type ImageExportDpi,
    type ImageExportFormat,
    type ImageMaxSize,
    type ThemePreference,
    type ToolType,
} from './storage';
import { translations, type Language, type TranslationType } from './translations';

import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';

pdfjs.GlobalWorkerOptions.workerSrc = `${import.meta.env.BASE_URL}pdf.worker.min.mjs`;

interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type AppView =
    | 'home'
    | 'tool'
    | 'result'
    | 'batch-result'
    | 'image-result'
    | 'history'
    | 'settings';

interface SingleResultState {
    filename: string;
    url: string;
    blob: Blob;
    fromHistory: boolean;
}

interface BatchResultItem {
    filename: string;
    url?: string;
    blob?: Blob;
    success: boolean;
    error?: string;
}

interface ImageResultState {
    images: GeneratedWebImageItem[];
    format: ImageExportFormat;
    quality: number;
    fromHistory: boolean;
    tool?: ToolType;
}

interface ToolMeta {
    id: ToolType;
    titleKey: keyof TranslationType;
    descKey: keyof TranslationType;
    tagKey?: keyof TranslationType;
}

const SECONDARY_TOOLS: ToolMeta[] = [
    { id: 'pdf2image', titleKey: 'toolPdfToImage', descKey: 'toolPdfToImageDesc', tagKey: 'tagPreview' },
    { id: 'imagecompress', titleKey: 'toolImageCompress', descKey: 'toolImageCompressDesc', tagKey: 'tagMulti' },
    { id: 'merge', titleKey: 'toolMerge', descKey: 'toolMergeDesc', tagKey: 'tagMulti' },
    { id: 'split', titleKey: 'toolSplit', descKey: 'toolSplitDesc', tagKey: 'tagPreview' },
    { id: 'rotate', titleKey: 'toolRotate', descKey: 'toolRotateDesc' },
    { id: 'unlock', titleKey: 'toolUnlock', descKey: 'toolUnlockDesc' },
    { id: 'protect', titleKey: 'toolProtect', descKey: 'toolProtectDesc' },
];

const renderToolIcon = (toolId: ToolType, className = 'w-5 h-5') => {
    switch (toolId) {
        case 'darkmode':
            return <Icons.Moon className={className} />;
        case 'pdf2image':
            return <Icons.Images className={className} />;
        case 'imagecompress':
            return <Icons.Compress className={className} />;
        case 'merge':
            return <Icons.Merge className={className} />;
        case 'split':
            return <Icons.Scissors className={className} />;
        case 'rotate':
            return <Icons.Rotate className={className} />;
        case 'unlock':
            return <Icons.Unlock className={className} />;
        case 'protect':
            return <Icons.Lock className={className} />;
    }
};

const getToolTitleKey = (toolId: ToolType): keyof TranslationType => {
    switch (toolId) {
        case 'darkmode':
            return 'toolDarkMode';
        case 'pdf2image':
            return 'toolPdfToImage';
        case 'imagecompress':
            return 'toolImageCompress';
        case 'merge':
            return 'toolMerge';
        case 'split':
            return 'toolSplit';
        case 'rotate':
            return 'toolRotate';
        case 'unlock':
            return 'toolUnlock';
        case 'protect':
            return 'toolProtect';
    }
};

const getToolDescKey = (toolId: ToolType): keyof TranslationType => {
    switch (toolId) {
        case 'darkmode':
            return 'toolDarkModeDesc';
        case 'pdf2image':
            return 'toolPdfToImageDesc';
        case 'imagecompress':
            return 'toolImageCompressDesc';
        case 'merge':
            return 'toolMergeDesc';
        case 'split':
            return 'toolSplitDesc';
        case 'rotate':
            return 'toolRotateDesc';
        case 'unlock':
            return 'toolUnlockDesc';
        case 'protect':
            return 'toolProtectDesc';
    }
};

async function shareOrDownloadBlob(blob: Blob, filename: string, mimeType: string) {
    try {
        const file = new File([blob], filename, { type: mimeType });
        if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: filename });
            return;
        }
    } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
    }
    download(blob, filename, mimeType);
}

export default function App() {
    // Persistent settings
    const [lang, setLang] = useState<Language>(() => WebSettings.getLanguage());
    const [themePref, setThemePref] = useState<ThemePreference>(() =>
        WebSettings.getThemePreference()
    );
    const [defaultMode, setDefaultMode] = useState<ConversionMode>(() =>
        WebSettings.getDefaultMode()
    );
    const [suffix, setSuffix] = useState<string>(() => WebSettings.getSuffix());

    // Navigation & global state
    const [view, setView] = useState<AppView>('home');
    const viewStackRef = useRef<AppView[]>(['home']);
    const modalOpenRef = useRef<'page' | 'image' | 'batch' | null>(null);

    useEffect(() => {
        window.history.replaceState({ appView: 'home', depth: 0, modal: null }, '');
    }, []);

    const navigateTo = useCallback((nextView: AppView) => {
        const stack = viewStackRef.current;
        if (stack[stack.length - 1] === nextView) return;
        stack.push(nextView);
        window.history.pushState(
            { appView: nextView, depth: stack.length - 1, modal: null },
            ''
        );
        setView(nextView);
        window.scrollTo({ top: 0 });
    }, []);

    const pushModalState = useCallback((kind: 'page' | 'image' | 'batch') => {
        if (modalOpenRef.current === null) {
            const stack = viewStackRef.current;
            window.history.pushState(
                { appView: stack[stack.length - 1], depth: stack.length - 1, modal: kind },
                ''
            );
        }
        modalOpenRef.current = kind;
    }, []);

    const goBackInApp = useCallback(() => {
        if (modalOpenRef.current !== null || viewStackRef.current.length > 1) {
            window.history.back();
        } else {
            viewStackRef.current = ['home'];
            setView('home');
        }
    }, []);

    useEffect(() => {
        const onPopState = () => {
            if (isProcessingRef.current) {
                const stack = viewStackRef.current;
                window.history.pushState(
                    { appView: stack[stack.length - 1], depth: stack.length - 1 },
                    ''
                );
                return;
            }
            if (modalOpenRef.current === 'page') {
                modalOpenRef.current = null;
                setPreviewModalPage(null);
                setPreviewModalFile(null);
                return;
            }
            if (modalOpenRef.current === 'image') {
                modalOpenRef.current = null;
                setImageModalIdx(null);
                return;
            }
            if (modalOpenRef.current === 'batch') {
                modalOpenRef.current = null;
                setBatchPreviewFile(null);
                return;
            }
            const stack = viewStackRef.current;
            if (stack.length > 1) {
                stack.pop();
                setView(stack[stack.length - 1]);
                window.scrollTo({ top: 0 });
            } else {
                setView('home');
            }
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, []);
    const [activeTool, setActiveTool] = useState<ToolType>('darkmode');
    const [history, setHistory] = useState<HistoryRecord[]>([]);
    const [storeLink, setStoreLink] = useState<string | null>(null);
    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

    // Tool workspace state
    const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
    const [selectedFileUrl, setSelectedFileUrl] = useState<string | null>(null);
    const [outputFilename, setOutputFilename] = useState<string>('');
    const [conversionMode, setConversionMode] = useState<ConversionMode>(() =>
        WebSettings.getDefaultMode()
    );
    const [rotationAngle, setRotationAngle] = useState<90 | 180 | 270>(90);
    const [passwordInput, setPasswordInput] = useState<string>('');
    const [showPassword, setShowPassword] = useState<boolean>(false);

    // PDF-to-Image & Split page selector state
    const [imageFormat, setImageFormat] = useState<ImageExportFormat>('jpeg');
    const [imageDpi, setImageDpi] = useState<ImageExportDpi>(200);
    const [imageQuality, setImageQuality] = useState<number>(85);
    const [imageMaxSize, setImageMaxSize] = useState<ImageMaxSize>(1000);
    const [totalPages, setTotalPages] = useState<number>(0);
    const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
    const [thumbnails, setThumbnails] = useState<Record<number, string>>({});
    const [isLoadingPages, setIsLoadingPages] = useState<boolean>(false);
    const [previewModalPage, setPreviewModalPage] = useState<number | null>(null);
    const [previewModalFile, setPreviewModalFile] = useState<File | null>(null);
    const [highResPreviewUrl, setHighResPreviewUrl] = useState<string | null>(null);

    // Batch Dark Mode full-screen horizontal preview modal
    const [batchPreviewFile, setBatchPreviewFile] = useState<File | null>(null);
    const [batchPreviewUrl, setBatchPreviewUrl] = useState<string | null>(null);

    // Per-file page selection metadata for Merge
    interface WebMergeFileMeta {
        totalPages: number;
        thumbnails: Record<number, string>;
        selectedPages: Set<number>;
        expanded: boolean;
        loading: boolean;
    }
    const [mergeMeta, setMergeMeta] = useState<Record<string, WebMergeFileMeta>>({});
    const fileIdMapRef = useRef<WeakMap<File, string>>(new WeakMap());
    const fileIdCounterRef = useRef<number>(0);
    const getFileKey = useCallback((f: File) => {
        let id = fileIdMapRef.current.get(f);
        if (!id) {
            fileIdCounterRef.current += 1;
            id = `file_${fileIdCounterRef.current}`;
            fileIdMapRef.current.set(f, id);
        }
        return id;
    }, []);

    // Processing & error feedback
    const [isProcessing, setIsProcessing] = useState<boolean>(false);
    const isProcessingRef = useRef<boolean>(false);
    const replaceOnPickRef = useRef<boolean>(false);
    const pageLoadSeqRef = useRef<number>(0);
    useEffect(() => {
        isProcessingRef.current = isProcessing;
    }, [isProcessing]);
    const [progressText, setProgressText] = useState<string>('');
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    // Result views state
    const [singleResult, setSingleResult] = useState<SingleResultState | null>(null);
    const [batchResults, setBatchResults] = useState<BatchResultItem[]>([]);
    const [imageResult, setImageResult] = useState<ImageResultState | null>(null);

    useEffect(() => {
        const url = singleResult?.url;
        return () => {
            if (url && url.startsWith('blob:')) {
                URL.revokeObjectURL(url);
            }
        };
    }, [singleResult]);

    useEffect(() => {
        const urls = batchResults
            .map((r) => r.url)
            .filter((u): u is string => Boolean(u && u.startsWith('blob:')));
        return () => {
            urls.forEach((u) => URL.revokeObjectURL(u));
        };
    }, [batchResults]);

    useEffect(() => {
        const urls = (imageResult?.images || [])
            .map((im) => im.url)
            .filter((u): u is string => Boolean(u && u.startsWith('blob:')));
        return () => {
            urls.forEach((u) => URL.revokeObjectURL(u));
        };
    }, [imageResult]);
    const [imageModalIdx, setImageModalIdx] = useState<number | null>(null);
    const [imageZoom, setImageZoom] = useState<number>(1);

    const t: TranslationType = translations[lang];

    // Apply theme preference (system / light / dark)
    useEffect(() => {
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const apply = () => {
            const resolved =
                themePref === 'system' ? (media.matches ? 'dark' : 'light') : themePref;
            const palette = resolved === 'dark' ? darkTheme : lightTheme;
            const root = document.documentElement;
            root.setAttribute('data-theme', resolved);
            root.style.setProperty('--bg', palette.background);
            root.style.setProperty('--surface', palette.surface);
            root.style.setProperty('--surface-elevated', palette.surfaceElevated);
            root.style.setProperty('--surface-pressed', palette.surfacePressed);
            root.style.setProperty('--border', palette.border);
            root.style.setProperty('--border-strong', palette.borderStrong);
            root.style.setProperty('--text', palette.text);
            root.style.setProperty('--text-secondary', palette.textSecondary);
            root.style.setProperty('--text-muted', palette.textMuted);
            root.style.setProperty('--accent', palette.accent);
            root.style.setProperty('--accent-soft', palette.accentSoft);
            root.style.setProperty('--accent-border', palette.accentBorder);
            root.style.setProperty('--accent-on', palette.accentOnColor);
            root.style.setProperty('--success', palette.success);
            root.style.setProperty('--success-soft', palette.successSoft);
            root.style.setProperty('--success-border', palette.successBorder);
            root.style.setProperty('--danger', palette.danger);
            root.style.setProperty('--danger-soft', palette.dangerSoft);
            root.style.setProperty('--danger-border', palette.dangerBorder);
            root.style.setProperty('--badge-bg', palette.badgeBg);
            root.style.setProperty('--badge-text', palette.badgeText);
            root.style.setProperty('--viewer-bg', palette.viewerBackground);
        };
        apply();
        media.addEventListener('change', apply);
        return () => media.removeEventListener('change', apply);
    }, [themePref]);

    const refreshHistory = useCallback(async () => {
        const items = await WebHistoryStorage.getAll();
        setHistory(items);
    }, []);

    useEffect(() => {
        refreshHistory();

        fetch('./storelink.txt')
            .then((res) => (res.ok ? res.text() : ''))
            .then((text) => {
                const trimmed = text.trim();
                if (trimmed && trimmed.startsWith('http')) setStoreLink(trimmed);
            })
            .catch(() => {});

        const onBeforeInstall = (e: Event) => {
            e.preventDefault();
            setDeferredPrompt(e as BeforeInstallPromptEvent);
        };
        window.addEventListener('beforeinstallprompt', onBeforeInstall);
        return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    }, [refreshHistory]);

    // Manage object URL for first selected file preview
    useEffect(() => {
        if (selectedFiles.length === 0) {
            setSelectedFileUrl(null);
            return;
        }
        const url = URL.createObjectURL(selectedFiles[0]);
        setSelectedFileUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [selectedFiles]);

    useEffect(() => {
        if (!batchPreviewFile) {
            setBatchPreviewUrl(null);
            return;
        }
        const url = URL.createObjectURL(batchPreviewFile);
        setBatchPreviewUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [batchPreviewFile]);

    const handleThemeChange = (pref: ThemePreference) => {
        setThemePref(pref);
        WebSettings.setThemePreference(pref);
    };

    const handleLanguageChange = (next: Language) => {
        setLang(next);
        WebSettings.setLanguage(next);
    };

    const handleDefaultModeChange = (mode: ConversionMode) => {
        setDefaultMode(mode);
        setConversionMode(mode);
        WebSettings.setDefaultMode(mode);
    };

    const handleSuffixChange = (val: string) => {
        setSuffix(val);
        WebSettings.setSuffix(val);
    };

    const handleInstallPwa = () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        deferredPrompt.userChoice.then((choice) => {
            if (choice.outcome === 'accepted') setDeferredPrompt(null);
        });
    };

    const computeDefaultFilename = useCallback(
        (tool: ToolType, baseName: string) => {
            const clean = baseName.replace(/\.(pdf|jpe?g|png|webp)$/i, '');
            switch (tool) {
                case 'darkmode':
                    return `${clean}${suffix || '_dark'}.pdf`;
                case 'pdf2image':
                    return clean;
                case 'imagecompress':
                    return clean;
                case 'merge':
                    return `merged_${Date.now()}.pdf`;
                case 'split':
                    return `${clean}_extracted.pdf`;
                case 'rotate':
                    return `${clean}_rotated.pdf`;
                case 'unlock':
                    return `${clean}_unlocked.pdf`;
                case 'protect':
                    return `${clean}_protected.pdf`;
            }
        },
        [suffix]
    );

    const resetToolWorkspace = useCallback(() => {
        setSelectedFiles([]);
        setOutputFilename('');
        setPasswordInput('');
        setShowPassword(false);
        setTotalPages(0);
        setSelectedPages(new Set());
        setThumbnails({});
        setIsLoadingPages(false);
        setPreviewModalPage(null);
        setPreviewModalFile(null);
        setBatchPreviewFile(null);
        setMergeMeta({});
        setHighResPreviewUrl(null);
        setProgressText('');
        setErrorMsg(null);
    }, []);

    const openTool = (tool: ToolType) => {
        resetToolWorkspace();
        setActiveTool(tool);
        setConversionMode(defaultMode);
        navigateTo('tool');
    };

    const loadPagesForFile = useCallback(async (file: File, tool: ToolType) => {
        const seq = ++pageLoadSeqRef.current;
        setIsLoadingPages(true);
        setThumbnails({});
        setTotalPages(0);
        try {
            let initializedSelection = false;
            const total = await renderPdfThumbnailsWeb(file, (idx, dataUrl, count) => {
                if (seq !== pageLoadSeqRef.current) return;
                setTotalPages(count);
                if (!initializedSelection) {
                    initializedSelection = true;
                    const init = new Set<number>();
                    if (tool === 'split') {
                        if (count > 0) init.add(1);
                    } else {
                        for (let p = 1; p <= count; p++) init.add(p);
                    }
                    setSelectedPages(init);
                }
                setThumbnails((prev) => ({ ...prev, [idx]: dataUrl }));
            });
            if (seq === pageLoadSeqRef.current) {
                setTotalPages(total);
            }
        } catch (err) {
            console.warn('Thumbnail load error:', err);
            const msg = ((err as Error)?.message || '').toLowerCase();
            const name = ((err as { name?: string })?.name || '').toLowerCase();
            if (name.includes('password') || msg.includes('password') || msg.includes('encrypt')) {
                setErrorMsg('This PDF is password-protected. Unlock it first.');
            } else {
                setErrorMsg(t.failedLoadPdf);
            }
        } finally {
            setIsLoadingPages(false);
        }
    }, [t.failedLoadPdf]);

    const loadMergeFilePages = useCallback(async (file: File) => {
        const key = getFileKey(file);
        setMergeMeta((prev) => ({
            ...prev,
            [key]: {
                totalPages: 0,
                thumbnails: {},
                selectedPages: new Set(),
                expanded: true,
                loading: true,
            },
        }));
        try {
            let initialized = false;
            const total = await renderPdfThumbnailsWeb(
                file,
                (idx, dataUrl, count) => {
                    setMergeMeta((prev) => {
                        const cur = prev[key] || {
                            totalPages: count,
                            thumbnails: {},
                            selectedPages: new Set<number>(),
                            expanded: true,
                            loading: false,
                        };
                        let sel = cur.selectedPages;
                        if (!initialized) {
                            initialized = true;
                            sel = new Set<number>();
                            for (let p = 1; p <= count; p++) sel.add(p);
                        }
                        return {
                            ...prev,
                            [key]: {
                                ...cur,
                                totalPages: count,
                                selectedPages: sel,
                                thumbnails: { ...cur.thumbnails, [idx]: dataUrl },
                                loading: false,
                            },
                        };
                    });
                },
                40
            );
            setMergeMeta((prev) =>
                prev[key]
                    ? { ...prev, [key]: { ...prev[key], totalPages: total, loading: false } }
                    : prev
            );
        } catch (err) {
            console.warn('Merge thumbnail error:', err);
            const msg = ((err as Error)?.message || '').toLowerCase();
            const name = ((err as { name?: string })?.name || '').toLowerCase();
            if (name.includes('password') || msg.includes('password') || msg.includes('encrypt')) {
                setErrorMsg('This PDF is password-protected. Unlock it first.');
            }
            setMergeMeta((prev) =>
                prev[key] ? { ...prev, [key]: { ...prev[key], loading: false } } : prev
            );
        }
    }, [getFileKey]);


    const handleFilesChosen = useCallback(
        (incoming: File[]) => {
            if (incoming.length === 0 || isProcessingRef.current) return;
            setErrorMsg(null);

            if (activeTool === 'merge') {
                const uniqueIncoming = incoming.map(
                    (f) => new File([f], f.name, { type: f.type || 'application/pdf', lastModified: f.lastModified })
                );
                setSelectedFiles((prev) => {
                    const combined = [...prev, ...uniqueIncoming];
                    if (prev.length === 0) {
                        setOutputFilename(computeDefaultFilename('merge', 'merged.pdf'));
                    }
                    return combined;
                });
                uniqueIncoming.forEach((f) => loadMergeFilePages(f));
            } else if (activeTool === 'darkmode') {
                const shouldReplace = replaceOnPickRef.current;
                replaceOnPickRef.current = false;
                setSelectedFiles((prev) => {
                    const combined = !shouldReplace && prev.length > 0 ? [...prev, ...incoming] : incoming;
                    setOutputFilename(computeDefaultFilename('darkmode', combined[0].name));
                    return combined;
                });
            } else if (activeTool === 'imagecompress') {
                const combined = [...selectedFiles, ...incoming].filter(
                    (file, index, all) => all.findIndex((other) =>
                        other.name === file.name && other.size === file.size &&
                        other.lastModified === file.lastModified
                    ) === index
                );
                try {
                    validateImageBatch(combined.map((file) => file.size));
                } catch (error) {
                    setErrorMsg(t[getCompressionErrorKey((error as Error).message)]);
                    return;
                }
                setSelectedFiles(combined);
                if (selectedFiles.length === 0) {
                    setOutputFilename(computeDefaultFilename(activeTool, combined[0].name));
                }
            } else {
                const chosen = [incoming[0]];
                setSelectedFiles(chosen);
                setOutputFilename(computeDefaultFilename(activeTool, chosen[0].name));
                if (activeTool === 'split' || activeTool === 'pdf2image') {
                    loadPagesForFile(chosen[0], activeTool);
                }
            }
        },
        [activeTool, computeDefaultFilename, loadPagesForFile, loadMergeFilePages, selectedFiles, t]
    );

    const { getRootProps, getInputProps, isDragActive, open: openFileDialog } = useDropzone({
        onDrop: handleFilesChosen,
        disabled: isProcessing,
        onDropRejected: () => setErrorMsg(activeTool === 'imagecompress' ? t.compressionRejected : t.failedLoadPdf),
        accept:
            activeTool === 'imagecompress'
                ? {
                      'image/jpeg': ['.jpg', '.jpeg'],
                      'image/png': ['.png'],
                      'image/webp': ['.webp'],
                  }
                : { 'application/pdf': ['.pdf'] },
        multiple:
            activeTool === 'merge' || activeTool === 'darkmode' || activeTool === 'imagecompress',
        noClick: true,
        noKeyboard: true,
    });


    const toggleMergeExpand = (file: File) => {
        const key = getFileKey(file);
        setMergeMeta((prev) =>
            prev[key] ? { ...prev, [key]: { ...prev[key], expanded: !prev[key].expanded } } : prev
        );
    };

    const toggleMergePageSelection = (file: File, pageNum: number) => {
        const key = getFileKey(file);
        setMergeMeta((prev) => {
            const cur = prev[key];
            if (!cur) return prev;
            const next = new Set(cur.selectedPages);
            if (next.has(pageNum)) next.delete(pageNum);
            else next.add(pageNum);
            return { ...prev, [key]: { ...cur, selectedPages: next } };
        });
    };

    const setAllMergePages = (file: File, selectAll: boolean) => {
        const key = getFileKey(file);
        setMergeMeta((prev) => {
            const cur = prev[key];
            if (!cur) return prev;
            const next = new Set<number>();
            if (selectAll) {
                for (let p = 1; p <= cur.totalPages; p++) next.add(p);
            }
            return { ...prev, [key]: { ...cur, selectedPages: next } };
        });
    };

    const openPagePreview = async (pageNum: number, fileOverride?: File) => {
        const targetFile = fileOverride || selectedFiles[0];
        if (!targetFile) return;
        pushModalState('page');
        setPreviewModalFile(targetFile);
        setPreviewModalPage(pageNum);
        const initialThumb = fileOverride
            ? mergeMeta[getFileKey(targetFile)]?.thumbnails[pageNum - 1] || null
            : thumbnails[pageNum - 1] || null;
        setHighResPreviewUrl(initialThumb);
        try {
            const url = await renderSinglePagePreviewWeb(targetFile, pageNum);
            setHighResPreviewUrl(url);
        } catch {
            // fallback to thumbnail
        }
    };

    const togglePageSelection = (pageNum: number) => {
        setSelectedPages((prev) => {
            const next = new Set(prev);
            if (next.has(pageNum)) next.delete(pageNum);
            else next.add(pageNum);
            return next;
        });
    };

    const moveFile = (index: number, dir: 'up' | 'down') => {
        setSelectedFiles((prev) => {
            const target = dir === 'up' ? index - 1 : index + 1;
            if (target < 0 || target >= prev.length) return prev;
            const copy = [...prev];
            const [moved] = copy.splice(index, 1);
            copy.splice(target, 0, moved);
            return copy;
        });
    };

    const removeFile = (index: number) => {
        setSelectedFiles((prev) => {
            const removed = prev[index];
            if (removed) {
                const key = getFileKey(removed);
                setMergeMeta((m) => {
                    if (!(key in m)) return m;
                    const copy = { ...m };
                    delete copy[key];
                    return copy;
                });
            }
            const next = prev.filter((_, idx) => idx !== index);
            if (next.length === 0) {
                setOutputFilename('');
            } else if (index === 0 && activeTool !== 'merge') {
                setOutputFilename(computeDefaultFilename(activeTool, next[0].name));
            }
            return next;
        });
    };

    const handleExecute = async () => {
        if (selectedFiles.length === 0 || isProcessingRef.current) return;
        isProcessingRef.current = true;
        setErrorMsg(null);
        setIsProcessing(true);
        setProgressText(t.processing);

        try {
            const first = selectedFiles[0];
            const targetName = outputFilename || computeDefaultFilename(activeTool, first.name);
            const onProgress = (cur: number, total: number) => {
                setProgressText(`${t.processing} (${cur}/${total})`);
            };

            // Batch Dark Mode
            if (activeTool === 'darkmode' && selectedFiles.length > 1) {
                const results: BatchResultItem[] = [];
                for (let i = 0; i < selectedFiles.length; i++) {
                    const f = selectedFiles[i];
                    const outName = f.name.replace(/\.pdf$/i, '') + (suffix || '_dark') + '.pdf';
                    setProgressText(`${t.processing} (${i + 1}/${selectedFiles.length})`);
                    const res =
                        conversionMode === 'raster'
                            ? await rasterizeAndInvertPdfWeb(f, outName)
                            : await invertPdfSmartWeb(f, outName, conversionMode === 'standard');

                    if (res.success && res.blob && res.url) {
                        results.push({ filename: outName, url: res.url, blob: res.blob, success: true });
                        try {
                            await WebHistoryStorage.add({
                                filename: outName,
                                date: Date.now(),
                                mode: conversionMode,
                                tool: 'darkmode',
                                fileType: 'pdf',
                                size: res.blob.size,
                                blob: res.blob,
                            });
                        } catch (histErr) {
                            console.warn('Batch history save skipped:', histErr);
                        }
                    } else {
                        results.push({ filename: outName, success: false, error: res.error });
                    }
                }
                await refreshHistory();
                setBatchResults(results);
                navigateTo('batch-result');
                setIsProcessing(false);
                return;
            }

            // Image Compression
            if (activeTool === 'imagecompress') {
                const imgRes = await compressImagesWeb(
                    selectedFiles,
                    imageFormat,
                    imageQuality,
                    imageMaxSize,
                    outputFilename || first.name,
                    onProgress
                );
                if (imgRes.success && imgRes.images && imgRes.images.length > 0) {
                    const totalBytes = imgRes.images.reduce((acc, item) => acc + item.blob.size, 0);
                    const originalBytes = imgRes.images.reduce(
                        (acc, item) => acc + (item.originalSize || 0),
                        0
                    );
                    await WebHistoryStorage.add({
                        filename:
                            imgRes.images.length === 1
                                ? imgRes.images[0].filename
                                : `${(outputFilename || first.name).replace(/\.(jpe?g|png|webp)$/i, '')} (${imgRes.images.length})`,
                        date: Date.now(),
                        mode: conversionMode,
                        tool: 'imagecompress',
                        fileType: 'image',
                        size: totalBytes || originalBytes,
                        images: imgRes.images.map((im) => ({
                            filename: im.filename,
                            pageNumber: im.pageNumber,
                            width: im.width,
                            height: im.height,
                            mimeType: im.mimeType,
                            blob: im.blob,
                            label: im.label,
                            originalSize: im.originalSize,
                            size: im.size,
                        })),
                        format: imageFormat,
                        quality: imageQuality,
                    });
                    await refreshHistory();
                    setImageResult({
                        images: imgRes.images,
                        format: imageFormat,
                        quality: imageQuality,
                        fromHistory: false,
                        tool: 'imagecompress',
                    });
                    navigateTo('image-result');
                } else {
                    setErrorMsg(t[getCompressionErrorKey(imgRes.error || '')]);
                }
                setIsProcessing(false);
                return;
            }
            // PDF to Image
            if (activeTool === 'pdf2image') {
                if (selectedPages.size === 0) {
                    setErrorMsg(t.errorSelectPages);
                    setIsProcessing(false);
                    return;
                }
                const pages = Array.from(selectedPages).sort((a, b) => a - b);
                const imgRes = await convertPdfToImagesWeb(
                    first,
                    pages,
                    imageFormat,
                    imageQuality,
                    outputFilename || first.name,
                    imageDpi,
                    onProgress
                );
                if (imgRes.success && imgRes.images && imgRes.images.length > 0) {
                    const totalBytes = imgRes.images.reduce((acc, item) => acc + item.blob.size, 0);
                    await WebHistoryStorage.add({
                        filename:
                            imgRes.images.length === 1
                                ? imgRes.images[0].filename
                                : `${(outputFilename || first.name).replace(/\.pdf$/i, '')} (${imgRes.images.length})`,
                        date: Date.now(),
                        mode: conversionMode,
                        tool: 'pdf2image',
                        fileType: 'image',
                        size: totalBytes,
                        images: imgRes.images.map((im) => ({
                            filename: im.filename,
                            pageNumber: im.pageNumber,
                            width: im.width,
                            height: im.height,
                            mimeType: im.mimeType,
                            blob: im.blob,
                        })),
                        format: imageFormat,
                        quality: imageQuality,
                    });
                    await refreshHistory();
                    setImageResult({
                        images: imgRes.images,
                        format: imageFormat,
                        quality: imageQuality,
                        fromHistory: false,
                    });
                    navigateTo('image-result');
                } else {
                    setErrorMsg(imgRes.error || 'Image conversion failed');
                }
                setIsProcessing(false);
                return;
            }

            // Single PDF operations
            let res;
            if (activeTool === 'darkmode') {
                res =
                    conversionMode === 'raster'
                        ? await rasterizeAndInvertPdfWeb(first, targetName, onProgress)
                        : await invertPdfSmartWeb(
                              first,
                              targetName,
                              conversionMode === 'standard',
                              onProgress
                          );
            } else if (activeTool === 'merge') {
                if (selectedFiles.length < 2) {
                    setErrorMsg(t.errorNeedTwoFiles);
                    setIsProcessing(false);
                    return;
                }
                const perFilePages = selectedFiles.map((f) => {
                    const meta = mergeMeta[getFileKey(f)];
                    if (!meta || meta.totalPages === 0) return undefined;
                    return Array.from(meta.selectedPages).sort((a, b) => a - b);
                });
                res = await mergePdfsWeb(selectedFiles, targetName, onProgress, perFilePages);
            } else if (activeTool === 'split') {
                if (selectedPages.size === 0) {
                    setErrorMsg(t.errorSelectPages);
                    setIsProcessing(false);
                    return;
                }
                const pages = Array.from(selectedPages).sort((a, b) => a - b);
                res = await splitPdfWeb(first, pages, targetName);
            } else if (activeTool === 'rotate') {
                res = await rotatePdfWeb(first, rotationAngle, targetName);
            } else if (activeTool === 'unlock') {
                res = await unlockPdfWeb(first, passwordInput, targetName);
            } else {
                if (!passwordInput) {
                    setErrorMsg(t.errorNeedPassword);
                    setIsProcessing(false);
                    return;
                }
                res = await protectPdfWeb(first, passwordInput, targetName);
            }

            if (res.success && res.blob && res.url && res.filename) {
                await WebHistoryStorage.add({
                    filename: res.filename,
                    date: Date.now(),
                    mode: conversionMode,
                    tool: activeTool,
                    fileType: 'pdf',
                    size: res.blob.size,
                    blob: res.blob,
                });
                await refreshHistory();
                setSingleResult({
                    filename: res.filename,
                    url: res.url,
                    blob: res.blob,
                    fromHistory: false,
                });
                navigateTo('result');
            } else {
                setErrorMsg(res.error || 'Operation failed');
            }
        } catch (err) {
            setErrorMsg((err as Error).message || 'Unexpected error');
        } finally {
            isProcessingRef.current = false;
            setIsProcessing(false);
            setProgressText('');
        }
    };

    const previewHistoryRecord = (record: HistoryRecord) => {
        if (record.fileType === 'image' && record.images && record.images.length > 0) {
            const imgs: GeneratedWebImageItem[] = record.images.map((im) => ({
                ...im,
                url: URL.createObjectURL(im.blob),
            }));
            setImageResult({
                images: imgs,
                format: record.format || 'jpeg',
                quality: record.quality ?? 85,
                fromHistory: true,
                tool: record.tool,
            });
            navigateTo('image-result');
        } else if (record.blob) {
            const url = URL.createObjectURL(record.blob);
            setSingleResult({
                filename: record.filename,
                url,
                blob: record.blob,
                fromHistory: true,
            });
            navigateTo('result');
        }
    };

    const shareHistoryRecord = (record: HistoryRecord) => {
        if (record.fileType === 'image' && record.images && record.images.length > 0) {
            shareOrDownloadBlob(
                record.images[0].blob,
                record.images[0].filename,
                record.images[0].mimeType
            );
        } else if (record.blob) {
            shareOrDownloadBlob(record.blob, record.filename, 'application/pdf');
        }
    };

    const deleteHistoryRecord = async (id: string) => {
        await WebHistoryStorage.remove(id);
        await refreshHistory();
    };

    const clearAllHistory = async () => {
        if (!window.confirm(t.confirmClearHistory)) return;
        await WebHistoryStorage.clear();
        await refreshHistory();
    };

    const formatShortDate = (ts: number) => {
        const d = new Date(ts);
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const hh = String(d.getHours()).padStart(2, '0');
        const mi = String(d.getMinutes()).padStart(2, '0');
        return `${mm}/${dd} ${hh}:${mi}`;
    };

    const recentHistory = useMemo(() => history.slice(0, 3), [history]);


    // =========================================================
    // VIEW: HOME (Swiss Minimal / Bento Utility)
    // =========================================================
    if (view === 'home') {
        return (
            <div className="min-h-screen flex flex-col pb-10" style={{ backgroundColor: 'var(--bg)' }}>
                {/* Brand Header */}
                <header
                    className="sticky top-0 z-30 border-b backdrop-blur-md"
                    style={{
                        backgroundColor: 'color-mix(in srgb, var(--bg) 90%, transparent)',
                        borderColor: 'var(--border)',
                    }}
                >
                    <div className="max-w-3xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <div
                                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-on)' }}
                            >
                                <Icons.DocumentText className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                                <h1
                                    className="text-lg font-extrabold tracking-tight leading-tight truncate"
                                    style={{ color: 'var(--text)' }}
                                >
                                    {t.appHeaderTitle}
                                </h1>
                                <p
                                    className="text-[11px] font-medium truncate"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    {t.appHeaderSubtitle}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                            {deferredPrompt && (
                                <button
                                    type="button"
                                    onClick={handleInstallPwa}
                                    className="hidden sm:inline-flex items-center gap-1.5 h-10 px-3 rounded-xl text-xs font-bold border transition-opacity hover:opacity-90"
                                    style={{
                                        backgroundColor: 'var(--accent-soft)',
                                        borderColor: 'var(--accent-border)',
                                        color: 'var(--accent)',
                                    }}
                                >
                                    {t.installApp}
                                </button>
                            )}
                            {storeLink && (
                                <a
                                    href={storeLink}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="hidden sm:inline-flex items-center gap-1.5 h-10 px-3 rounded-xl text-xs font-semibold border transition-colors"
                                    style={{
                                        backgroundColor: 'var(--surface)',
                                        borderColor: 'var(--border)',
                                        color: 'var(--text-secondary)',
                                    }}
                                >
                                    {t.googlePlay}
                                </a>
                            )}
                            <button
                                type="button"
                                onClick={() => navigateTo('history')}
                                aria-label={t.historyTitle}
                                className="w-11 h-11 rounded-xl border flex items-center justify-center transition-colors"
                                style={{
                                    backgroundColor: 'var(--surface)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--text)',
                                }}
                            >
                                <Icons.History className="w-5 h-5" />
                            </button>
                            <button
                                type="button"
                                onClick={() => navigateTo('settings')}
                                aria-label={t.settingsTitle}
                                className="w-11 h-11 rounded-xl border flex items-center justify-center transition-colors"
                                style={{
                                    backgroundColor: 'var(--surface)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--text)',
                                }}
                            >
                                <Icons.Settings className="w-5 h-5" />
                            </button>
                        </div>
                    </div>
                </header>

                <main className="max-w-3xl w-full mx-auto px-4 pt-5 flex-1">
                    {/* Section Header */}
                    <div className="mb-3 px-0.5">
                        <p
                            className="text-[11px] font-bold uppercase tracking-widest"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            {t.toolsSectionTitle}
                        </p>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                            {t.toolsSectionSubtitle}
                        </p>
                    </div>

                    {/* Hero Bento Card: Flagship Dark Mode */}
                    <button
                        type="button"
                        onClick={() => openTool('darkmode')}
                        className="w-full text-left rounded-2xl border p-5 mb-3 transition-all hover:opacity-95 active:scale-[0.995]"
                        style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--accent-border)',
                        }}
                    >
                        <div className="flex items-center justify-between mb-4">
                            <div
                                className="w-12 h-12 rounded-xl border flex items-center justify-center"
                                style={{
                                    backgroundColor: 'var(--accent-soft)',
                                    borderColor: 'var(--accent-border)',
                                    color: 'var(--accent)',
                                }}
                            >
                                <Icons.Moon className="w-6 h-6" />
                            </div>
                            <span
                                className="px-2.5 py-1 rounded-full text-[11px] font-bold border"
                                style={{
                                    backgroundColor: 'var(--accent-soft)',
                                    borderColor: 'var(--accent-border)',
                                    color: 'var(--accent)',
                                }}
                            >
                                {t.tagRecommended}
                            </span>
                        </div>

                        <div className="flex items-end justify-between gap-4">
                            <div>
                                <h2
                                    className="text-lg font-extrabold tracking-tight"
                                    style={{ color: 'var(--text)' }}
                                >
                                    {t.toolDarkMode}
                                </h2>
                                <p
                                    className="text-xs sm:text-sm mt-1"
                                    style={{ color: 'var(--text-secondary)' }}
                                >
                                    {t.toolDarkModeDesc}
                                </p>
                            </div>
                            <div
                                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                                style={{
                                    backgroundColor: 'var(--accent)',
                                    color: 'var(--accent-on)',
                                }}
                            >
                                <Icons.ArrowForward className="w-4 h-4" />
                            </div>
                        </div>
                    </button>

                    {/* 2-Column x 3-Row Bento Grid */}
                    <div className="grid grid-cols-2 gap-3">
                        {SECONDARY_TOOLS.map((tool) => (
                            <button
                                key={tool.id}
                                type="button"
                                onClick={() => openTool(tool.id)}
                                className="text-left rounded-2xl border p-4 min-h-[144px] flex flex-col justify-between transition-all hover:opacity-95 active:scale-[0.99]"
                                style={{
                                    backgroundColor: 'var(--surface)',
                                    borderColor: 'var(--border)',
                                }}
                            >
                                <div className="flex items-center justify-between gap-2 mb-3">
                                    <div
                                        className="w-10 h-10 rounded-xl border flex items-center justify-center shrink-0"
                                        style={{
                                            backgroundColor: 'var(--surface-elevated)',
                                            borderColor: 'var(--border)',
                                            color: 'var(--text)',
                                        }}
                                    >
                                        {renderToolIcon(tool.id, 'w-5 h-5')}
                                    </div>
                                    {tool.tagKey && (
                                        <span
                                            className="px-2 py-0.5 rounded-md text-[10px] font-bold truncate"
                                            style={{
                                                backgroundColor: 'var(--badge-bg)',
                                                color: 'var(--badge-text)',
                                            }}
                                        >
                                            {t[tool.tagKey]}
                                        </span>
                                    )}
                                </div>

                                <div className="flex-1">
                                    <h3
                                        className="text-sm sm:text-[15px] font-bold tracking-tight truncate"
                                        style={{ color: 'var(--text)' }}
                                    >
                                        {t[tool.titleKey]}
                                    </h3>
                                    <p
                                        className="text-[11px] sm:text-xs mt-1 line-clamp-2 leading-relaxed"
                                        style={{ color: 'var(--text-secondary)' }}
                                    >
                                        {t[tool.descKey]}
                                    </p>
                                </div>

                                <div className="flex justify-end mt-2" style={{ color: 'var(--text-muted)' }}>
                                    <Icons.ArrowForward className="w-3.5 h-3.5" />
                                </div>
                            </button>
                        ))}
                    </div>

                    {/* Recent History Bento Card */}
                    {recentHistory.length > 0 && (
                        <section
                            className="mt-6 rounded-2xl border px-4 pt-4 pb-1"
                            style={{
                                backgroundColor: 'var(--surface)',
                                borderColor: 'var(--border)',
                            }}
                        >
                            <div className="flex items-center justify-between mb-3">
                                <span
                                    className="text-[11px] font-bold uppercase tracking-widest"
                                    style={{ color: 'var(--text-muted)' }}
                                >
                                    {t.conversionHistory}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => navigateTo('history')}
                                    className="inline-flex items-center gap-0.5 text-xs font-bold py-1 px-1"
                                    style={{ color: 'var(--accent)' }}
                                >
                                    {t.viewAll}
                                    <Icons.ChevronRight className="w-3.5 h-3.5" />
                                </button>
                            </div>

                            {recentHistory.map((item) => (
                                <div
                                    key={item.id}
                                    className="flex items-center gap-2 py-3 border-t"
                                    style={{ borderColor: 'var(--border)' }}
                                >
                                    <button
                                        type="button"
                                        onClick={() => previewHistoryRecord(item)}
                                        className="flex-1 min-w-0 flex items-center gap-3 text-left"
                                    >
                                        <div
                                            className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                color: 'var(--accent)',
                                            }}
                                        >
                                            {item.fileType === 'image' ? (
                                                <Icons.Images className="w-4 h-4" />
                                            ) : (
                                                <Icons.DocumentText className="w-4 h-4" />
                                            )}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <p
                                                className="text-sm font-semibold truncate"
                                                style={{ color: 'var(--text)' }}
                                            >
                                                {item.filename}
                                            </p>
                                            <p
                                                className="text-[11px]"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {formatShortDate(item.date)}
                                            </p>
                                        </div>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => shareHistoryRecord(item)}
                                        aria-label={t.reshare}
                                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                                        style={{
                                            backgroundColor: 'var(--surface-elevated)',
                                            color: 'var(--text-secondary)',
                                        }}
                                    >
                                        <Icons.Share className="w-4 h-4" />
                                    </button>
                                </div>
                            ))}
                        </section>
                    )}

                    {/* Privacy Badge */}
                    <div className="mt-6 flex justify-center">
                        <div
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-full border text-xs"
                            style={{
                                backgroundColor: 'var(--surface)',
                                borderColor: 'var(--border)',
                                color: 'var(--text-secondary)',
                            }}
                        >
                            <Icons.Shield className="w-4 h-4 shrink-0" style={{ color: 'var(--success)' }} />
                            <span>{t.privacy}</span>
                        </div>
                    </div>
                </main>

            </div>
        );
    }

    // =========================================================
    // VIEW: TOOL WORKSPACE
    // =========================================================
    if (view === 'tool') {
        const firstFile = selectedFiles[0];
        return (
            <div
                className="min-h-screen flex flex-col pb-10"
                style={{ backgroundColor: 'var(--bg)' }}
                {...getRootProps()}
            >
                <input {...getInputProps()} />
                <AppHeader
                    title={t[getToolTitleKey(activeTool)]}
                    onBack={goBackInApp}
                    backLabel={t.back}
                    rightSlot={
                        <div
                            className="w-10 h-10 rounded-xl border flex items-center justify-center"
                            style={{
                                backgroundColor: 'var(--accent-soft)',
                                borderColor: 'var(--accent-border)',
                                color: 'var(--accent)',
                            }}
                        >
                            {renderToolIcon(activeTool, 'w-5 h-5')}
                        </div>
                    }
                />

                <main className="max-w-3xl w-full mx-auto px-4 pt-5 flex-1">
                    <p className="text-xs sm:text-sm mb-4" style={{ color: 'var(--text-secondary)' }}>
                        {t[getToolDescKey(activeTool)]}
                    </p>

                    {selectedFiles.length === 0 && errorMsg && (
                        <p role="alert" className="mb-4 text-sm" style={{ color: 'var(--danger)' }}>{errorMsg}</p>
                    )}
                    {selectedFiles.length === 0 && activeTool === 'imagecompress' && (
                        <p className="mb-4 text-xs" style={{ color: 'var(--text-muted)' }}>{t.compressionHint}</p>
                    )}
                    {selectedFiles.length === 0 ? (
                        <button
                            type="button"
                            onClick={openFileDialog}
                            className="w-full rounded-2xl border-2 border-dashed py-14 px-6 flex flex-col items-center justify-center text-center transition-colors"
                            style={{
                                backgroundColor: isDragActive
                                    ? 'var(--accent-soft)'
                                    : 'var(--surface)',
                                borderColor: isDragActive ? 'var(--accent)' : 'var(--accent-border)',
                            }}
                        >
                            <div
                                className="w-16 h-16 rounded-2xl border flex items-center justify-center mb-4"
                                style={{
                                    backgroundColor: 'var(--accent-soft)',
                                    borderColor: 'var(--accent-border)',
                                    color: 'var(--accent)',
                                }}
                            >
                                <Icons.Upload className="w-7 h-7" />
                            </div>
                            <p className="text-base font-bold" style={{ color: 'var(--text)' }}>
                                {activeTool === 'imagecompress'
                                    ? t.selectImages
                                    : activeTool === 'merge' || activeTool === 'darkmode'
                                      ? t.selectPdfMulti
                                      : t.selectPdf}
                            </p>
                            <p
                                className="text-xs sm:text-sm mt-1.5"
                                style={{ color: 'var(--text-secondary)' }}
                            >
                                {activeTool === 'imagecompress'
                                    ? t.dropHintImages
                                    : activeTool === 'merge'
                                      ? t.dropHintMerge
                                      : t.dropHint}
                            </p>
                        </button>
                    ) : (
                        <fieldset disabled={isProcessing} aria-busy={isProcessing} className="flex flex-col gap-5 min-w-0">
                            {/* MERGE LIST */}
                            {activeTool === 'merge' ? (
                                <div className="flex flex-col gap-3">
                                    <div className="flex items-center justify-between">
                                        <span
                                            className="text-[11px] font-bold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            {t.mergeFilesHeading} ({selectedFiles.length})
                                        </span>
                                        <button
                                            type="button"
                                            onClick={openFileDialog}
                                            className="inline-flex items-center gap-1 h-9 px-3 rounded-xl border text-xs font-bold"
                                            style={{
                                                backgroundColor: 'var(--accent-soft)',
                                                borderColor: 'var(--accent-border)',
                                                color: 'var(--accent)',
                                            }}
                                        >
                                            <Icons.Plus className="w-4 h-4" />
                                            {t.addMore}
                                        </button>
                                    </div>

                                    {selectedFiles.map((file, idx) => (
                                        <div
                                            key={getFileKey(file)}
                                            className="rounded-2xl border p-3 flex flex-col gap-3"
                                            style={{
                                                backgroundColor: 'var(--surface)',
                                                borderColor: 'var(--border)',
                                            }}
                                        >
                                            <div className="flex items-center gap-3">
                                                <div
                                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0"
                                                    style={{
                                                        backgroundColor: 'var(--accent)',
                                                        color: 'var(--accent-on)',
                                                    }}
                                                >
                                                    {idx + 1}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <p
                                                        className="text-sm font-semibold truncate"
                                                        style={{ color: 'var(--text)' }}
                                                    >
                                                        {file.name}
                                                    </p>
                                                    <p
                                                        className="text-[11px]"
                                                        style={{ color: 'var(--text-muted)' }}
                                                    >
                                                        {(file.size / (1024 * 1024)).toFixed(2)} MB
                                                    </p>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => moveFile(idx, 'up')}
                                                        disabled={idx === 0}
                                                        className="w-8 h-8 rounded-lg flex items-center justify-center disabled:opacity-30"
                                                        style={{
                                                            backgroundColor: 'var(--surface-elevated)',
                                                            color: 'var(--text)',
                                                        }}
                                                    >
                                                        <Icons.ChevronUp className="w-4 h-4" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => moveFile(idx, 'down')}
                                                        disabled={idx === selectedFiles.length - 1}
                                                        className="w-8 h-8 rounded-lg flex items-center justify-center disabled:opacity-30"
                                                        style={{
                                                            backgroundColor: 'var(--surface-elevated)',
                                                            color: 'var(--text)',
                                                        }}
                                                    >
                                                        <Icons.ChevronDown className="w-4 h-4" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => removeFile(idx)}
                                                        className="w-8 h-8 rounded-lg flex items-center justify-center"
                                                        style={{
                                                            backgroundColor: 'var(--danger-soft)',
                                                            color: 'var(--danger)',
                                                        }}
                                                    >
                                                        <Icons.Close className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </div>
                                            {(() => {
                                                const meta = mergeMeta[getFileKey(file)];
                                                if (!meta) return null;
                                                return (
                                                    <div
                                                        className="border-t pt-2.5 flex flex-col gap-2.5"
                                                        style={{ borderColor: 'var(--border)' }}
                                                    >
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span
                                                                className="text-xs font-semibold"
                                                                style={{ color: 'var(--text-secondary)' }}
                                                            >
                                                                {meta.loading
                                                                    ? t.loadingPages
                                                                    : `${meta.selectedPages.size} / ${meta.totalPages} ${t.pageSummary}`}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => toggleMergeExpand(file)}
                                                                className="px-2.5 py-1 rounded-lg border text-[11px] font-bold"
                                                                style={{
                                                                    backgroundColor: 'var(--surface-elevated)',
                                                                    borderColor: 'var(--border)',
                                                                    color: 'var(--accent)',
                                                                }}
                                                            >
                                                                {meta.expanded ? t.close : t.tagPreview}
                                                            </button>
                                                        </div>
                                                        {meta.expanded && !meta.loading && meta.totalPages > 0 && (
                                                            <>
                                                                <div className="grid grid-cols-2 gap-2">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setAllMergePages(file, true)}
                                                                        className="h-8 rounded-lg border text-[11px] font-semibold"
                                                                        style={{
                                                                            backgroundColor: 'var(--surface-elevated)',
                                                                            borderColor: 'var(--border)',
                                                                            color: 'var(--text)',
                                                                        }}
                                                                    >
                                                                        {t.selectAll}
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setAllMergePages(file, false)}
                                                                        className="h-8 rounded-lg border text-[11px] font-semibold"
                                                                        style={{
                                                                            backgroundColor: 'var(--surface-elevated)',
                                                                            borderColor: 'var(--border)',
                                                                            color: 'var(--text)',
                                                                        }}
                                                                    >
                                                                        {t.deselectAll}
                                                                    </button>
                                                                </div>
                                                                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                                                                    {Array.from({ length: meta.totalPages }, (_, pIdx) => {
                                                                        const pageNum = pIdx + 1;
                                                                        const sel = meta.selectedPages.has(pageNum);
                                                                        const thumb = meta.thumbnails[pIdx];
                                                                        return (
                                                                            <div
                                                                                key={`${file.name}_p_${pageNum}`}
                                                                                onClick={() =>
                                                                                    toggleMergePageSelection(file, pageNum)
                                                                                }
                                                                                className="relative aspect-[3/4] rounded-lg border-2 overflow-hidden cursor-pointer"
                                                                                style={{
                                                                                    backgroundColor: 'var(--surface-elevated)',
                                                                                    borderColor: sel
                                                                                        ? 'var(--accent)'
                                                                                        : 'var(--border)',
                                                                                }}
                                                                            >
                                                                                {thumb ? (
                                                                                    <img
                                                                                        src={thumb}
                                                                                        alt={`P.${pageNum}`}
                                                                                        className="w-full h-full object-cover"
                                                                                    />
                                                                                ) : (
                                                                                    <div className="w-full h-full flex items-center justify-center" style={{ color: 'var(--text-muted)' }}>
                                                                                        <Icons.DocumentText className="w-5 h-5" />
                                                                                    </div>
                                                                                )}
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        openPagePreview(pageNum, file);
                                                                                    }}
                                                                                    aria-label="Preview page"
                                                                                    className="absolute top-1 left-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center"
                                                                                >
                                                                                    <Icons.Expand className="w-2.5 h-2.5" />
                                                                                </button>
                                                                                <span className="absolute bottom-1 left-1 bg-black/75 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">
                                                                                    {pageNum}
                                                                                </span>
                                                                                {sel && (
                                                                                    <span
                                                                                        className="absolute top-1 right-1 w-4 h-4 rounded-full flex items-center justify-center"
                                                                                        style={{
                                                                                            backgroundColor: 'var(--accent)',
                                                                                            color: 'var(--accent-on)',
                                                                                        }}
                                                                                    >
                                                                                        <Icons.Check className="w-2.5 h-2.5" />
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                        </div>
                                    ))}
                                </div>
                            ) : activeTool === 'imagecompress' ? (
                                <div className="flex flex-col gap-3">
                                    <div className="flex items-center justify-between">
                                        <span
                                            className="text-[11px] font-bold uppercase tracking-wider"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            {t.selectImages} ({selectedFiles.length})
                                        </span>
                                        <button
                                            type="button"
                                            onClick={openFileDialog}
                                            className="inline-flex items-center gap-1 h-9 px-3 rounded-xl border text-xs font-bold"
                                            style={{
                                                backgroundColor: 'var(--accent-soft)',
                                                borderColor: 'var(--accent-border)',
                                                color: 'var(--accent)',
                                            }}
                                        >
                                            <Icons.Plus className="w-4 h-4" />
                                            {t.addMore}
                                        </button>
                                    </div>
                                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t.compressionHint}</p>
                                    <div className="flex flex-col gap-2">
                                        {selectedFiles.map((file, idx) => (
                                            <div
                                                key={`${file.name}-${idx}`}
                                                className="rounded-xl border px-3 py-2.5 flex items-center gap-3"
                                                style={{
                                                    backgroundColor: 'var(--surface)',
                                                    borderColor: 'var(--border)',
                                                }}
                                            >
                                                <span
                                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-bold shrink-0"
                                                    style={{
                                                        backgroundColor: 'var(--accent-soft)',
                                                        color: 'var(--accent)',
                                                    }}
                                                >
                                                    {idx + 1}
                                                </span>
                                                <div className="min-w-0 flex-1">
                                                    <p
                                                        className="text-sm font-semibold truncate"
                                                        style={{ color: 'var(--text)' }}
                                                    >
                                                        {file.name}
                                                    </p>
                                                    <p
                                                        className="text-[11px]"
                                                        style={{ color: 'var(--text-muted)' }}
                                                    >
                                                        {file.size > 0
                                                            ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
                                                            : file.type || 'image'}
                                                    </p>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => removeFile(idx)}
                                                    aria-label={t.deleteItem}
                                                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                                                    style={{
                                                        backgroundColor: 'var(--surface-elevated)',
                                                        color: 'var(--text-muted)',
                                                    }}
                                                >
                                                    <Icons.Trash className="w-4 h-4" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Output format - same control as PDF to Image */}
                                    <div className="flex flex-col gap-4 mt-1">
                                        <div>
                                            <p className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>
                                                {t.imageFormatLabel}
                                            </p>
                                            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl border" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
                                                {(['jpeg', 'png', 'webp'] as ImageExportFormat[]).map((fmt) => {
                                                    const active = imageFormat === fmt;
                                                    return (
                                                        <button key={fmt} type="button" onClick={() => setImageFormat(fmt)}
                                                            className="h-10 rounded-lg text-xs font-bold transition-colors"
                                                            style={{
                                                                backgroundColor: active ? 'var(--accent)' : 'transparent',
                                                                color: active ? 'var(--accent-on)' : 'var(--text-secondary)',
                                                            }}
                                                        >
                                                            {fmt.toUpperCase()}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                                                {imageFormat === 'jpeg'
                                                    ? t.imageFormatJpegHint
                                                    : imageFormat === 'png'
                                                      ? t.imageFormatPngHint
                                                      : t.imageFormatWebpHint}
                                            </p>
                                        </div>

                                        {/* Max resolution */}
                                        <div>
                                            <div className="flex items-center justify-between mb-2">
                                                <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                                    {t.imageMaxSizeLabel}
                                                </span>
                                                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                                                    style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent-border)', color: 'var(--accent)' }}
                                                >
                                                    {imageMaxSize === 0 ? t.maxSizeOriginal : `${imageMaxSize} px`}
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-4 gap-1 p-1 rounded-xl border" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
                                                {([0, 500, 1000, 2000] as ImageMaxSize[]).map((size) => {
                                                    const active = imageMaxSize === size;
                                                    return (
                                                        <button key={size} type="button" onClick={() => setImageMaxSize(size)}
                                                            className="py-2 rounded-lg text-[11px] font-bold leading-tight transition-colors"
                                                            style={{
                                                                backgroundColor: active ? 'var(--accent)' : 'transparent',
                                                                color: active ? 'var(--accent-on)' : 'var(--text-secondary)',
                                                            }}
                                                        >
                                                            <div>{size === 0 ? t.maxSizeOriginal : size}</div>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
{imageMaxSize === 0 ? t.maxSizeOriginalHint : t.maxSizeHint.replace('{{size}}', `${imageMaxSize} px`)}
                                            </p>
                                        </div>

                                        {/* Quality */}
                                        <div>
                                            <div className="flex items-center justify-between mb-2">
                                                <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                                    {t.imageQualityLabel}
                                                </span>
                                                {imageFormat !== 'png' && (
                                                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                                                        style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent-border)', color: 'var(--accent)' }}
                                                    >
                                                        {imageQuality}%
                                                    </span>
                                                )}
                                            </div>
                                            {imageFormat === 'png' ? (
                                                <div className="rounded-xl border p-3 text-xs" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}>
                                                    {t.pngLosslessNote}
                                                </div>
                                            ) : (
                                                <div className="flex flex-col gap-2">
                                                    <div className="grid grid-cols-4 gap-1 p-1 rounded-xl border" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
                                                        {[
                                                            { label: t.qualityLow, val: 50 },
                                                            { label: t.qualityMedium, val: 75 },
                                                            { label: t.qualityHigh, val: 90 },
                                                            { label: t.qualityMax, val: 100 },
                                                        ].map((p) => {
                                                            const active = imageQuality === p.val;
                                                            return (
                                                                <button key={p.val} type="button" onClick={() => setImageQuality(p.val)}
                                                                    className="py-2 rounded-lg text-[11px] font-bold leading-tight"
                                                                    style={{
                                                                        backgroundColor: active ? 'var(--accent)' : 'transparent',
                                                                        color: active ? 'var(--accent-on)' : 'var(--text-secondary)',
                                                                    }}
                                                                >
                                                                    <div>{p.label}</div>
                                                                    <div>{p.val}%</div>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                    <div className="rounded-xl border p-2.5 flex items-center gap-3" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
                                                        <button type="button" onClick={() => setImageQuality((q) => Math.max(10, q - 5))} disabled={imageQuality <= 10}
                                                            className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-35"
                                                            style={{ backgroundColor: 'var(--surface-elevated)', color: 'var(--text)' }}
                                                        >
                                                            <Icons.Minus className="w-4 h-4" />
                                                        </button>
                                                        <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--surface-elevated)' }}>
                                                            <div className="h-full rounded-full transition-all" style={{ width: `${imageQuality}%`, backgroundColor: 'var(--accent)' }} />
                                                        </div>
                                                        <button type="button" onClick={() => setImageQuality((q) => Math.min(100, q + 5))} disabled={imageQuality >= 100}
                                                            className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-35"
                                                            style={{ backgroundColor: 'var(--surface-elevated)', color: 'var(--text)' }}
                                                        >
                                                            <Icons.Plus className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            ) : activeTool === 'split' || activeTool === 'pdf2image' ? (
                                /* SPLIT / PDF-TO-IMAGE PAGE SELECTOR */
                                <div className="flex flex-col gap-4">
                                    <div
                                        className="rounded-2xl border p-3.5 flex items-center justify-between gap-3"
                                        style={{
                                            backgroundColor: 'var(--surface)',
                                            borderColor: 'var(--border)',
                                        }}
                                    >
                                        <div className="min-w-0">
                                            <p
                                                className="text-sm font-bold truncate"
                                                style={{ color: 'var(--text)' }}
                                            >
                                                {firstFile.name}
                                            </p>
                                            <p
                                                className="text-xs mt-0.5"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                {selectedPages.size} / {totalPages} {t.pageSummary}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                replaceOnPickRef.current = true;
                                                openFileDialog();
                                            }}
                                            className="h-9 px-3 rounded-lg border text-xs font-bold shrink-0"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                borderColor: 'var(--border)',
                                                color: 'var(--text)',
                                            }}
                                        >
                                            {t.changeFile}
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const all = new Set<number>();
                                                for (let p = 1; p <= totalPages; p++) all.add(p);
                                                setSelectedPages(all);
                                            }}
                                            className="h-10 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5"
                                            style={{
                                                backgroundColor: 'var(--surface)',
                                                borderColor: 'var(--border)',
                                                color: 'var(--text)',
                                            }}
                                        >
                                            <Icons.Check className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                                            {t.selectAll}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setSelectedPages(new Set())}
                                            className="h-10 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5"
                                            style={{
                                                backgroundColor: 'var(--surface)',
                                                borderColor: 'var(--border)',
                                                color: 'var(--text)',
                                            }}
                                        >
                                            <Icons.Close className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                                            {t.deselectAll}
                                        </button>
                                    </div>

                                    {isLoadingPages && totalPages === 0 ? (
                                        <div
                                            className="py-10 text-center text-sm animate-pulse"
                                            style={{ color: 'var(--text-secondary)' }}
                                        >
                                            {t.loadingPages}
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                                            {Array.from({ length: totalPages }, (_, idx) => {
                                                const pageNum = idx + 1;
                                                const selected = selectedPages.has(pageNum);
                                                const thumb = thumbnails[idx];
                                                return (
                                                    <div
                                                        key={pageNum}
                                                        onClick={() => togglePageSelection(pageNum)}
                                                        className="relative aspect-[3/4] rounded-xl border-2 overflow-hidden cursor-pointer transition-all"
                                                        style={{
                                                            backgroundColor: 'var(--surface)',
                                                            borderColor: selected
                                                                ? 'var(--accent)'
                                                                : 'var(--border)',
                                                        }}
                                                    >
                                                        {thumb ? (
                                                            <img
                                                                src={thumb}
                                                                alt={`Page ${pageNum}`}
                                                                className="w-full h-full object-cover"
                                                            />
                                                        ) : (
                                                            <div
                                                                className="w-full h-full flex items-center justify-center"
                                                                style={{ color: 'var(--text-muted)' }}
                                                            >
                                                                <Icons.DocumentText className="w-7 h-7" />
                                                            </div>
                                                        )}

                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                openPagePreview(pageNum);
                                                            }}
                                                            aria-label="Preview page"
                                                            className="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-black/70 text-white flex items-center justify-center"
                                                        >
                                                            <Icons.Expand className="w-3 h-3" />
                                                        </button>

                                                        <span className="absolute bottom-1.5 left-1.5 bg-black/75 text-white text-[10px] font-bold px-1.5 py-0.5 rounded">
                                                            {pageNum}
                                                        </span>

                                                        {selected && (
                                                            <span
                                                                className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center"
                                                                style={{
                                                                    backgroundColor: 'var(--accent)',
                                                                    color: 'var(--accent-on)',
                                                                }}
                                                            >
                                                                <Icons.Check className="w-3 h-3" />
                                                            </span>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {/* PDF-to-Image Format / DPI / Quality Options */}
                                    {activeTool === 'pdf2image' && (
                                        <div className="flex flex-col gap-4 mt-1">
                                            {/* Format */}
                                            <div>
                                                <p
                                                    className="text-[11px] font-bold uppercase tracking-wider mb-2"
                                                    style={{ color: 'var(--text-muted)' }}
                                                >
                                                    {t.imageFormatLabel}
                                                </p>
                                                <div
                                                    className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
                                                    style={{
                                                        backgroundColor: 'var(--surface)',
                                                        borderColor: 'var(--border)',
                                                    }}
                                                >
                                                    {(['jpeg', 'png', 'webp'] as ImageExportFormat[]).map(
                                                        (fmt) => {
                                                            const active = imageFormat === fmt;
                                                            return (
                                                                <button
                                                                    key={fmt}
                                                                    type="button"
                                                                    onClick={() => setImageFormat(fmt)}
                                                                    className="h-10 rounded-lg text-xs font-bold transition-colors"
                                                                    style={{
                                                                        backgroundColor: active
                                                                            ? 'var(--accent)'
                                                                            : 'transparent',
                                                                        color: active
                                                                            ? 'var(--accent-on)'
                                                                            : 'var(--text-secondary)',
                                                                    }}
                                                                >
                                                                    {fmt.toUpperCase()}
                                                                </button>
                                                            );
                                                        }
                                                    )}
                                                </div>
                                                <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                                                    {imageFormat === 'jpeg'
                                                        ? t.imageFormatJpegHint
                                                        : imageFormat === 'png'
                                                          ? t.imageFormatPngHint
                                                          : t.imageFormatWebpHint}
                                                </p>
                                            </div>

                                            {/* DPI */}
                                            <div>
                                                <div className="flex items-center justify-between mb-2">
                                                    <span
                                                        className="text-[11px] font-bold uppercase tracking-wider"
                                                        style={{ color: 'var(--text-muted)' }}
                                                    >
                                                        {t.imageResolutionLabel}
                                                    </span>
                                                    <span
                                                        className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                                                        style={{
                                                            backgroundColor: 'var(--accent-soft)',
                                                            borderColor: 'var(--accent-border)',
                                                            color: 'var(--accent)',
                                                        }}
                                                    >
                                                        {imageDpi} DPI
                                                    </span>
                                                </div>
                                                <div
                                                    className="grid grid-cols-4 gap-1 p-1 rounded-xl border"
                                                    style={{
                                                        backgroundColor: 'var(--surface)',
                                                        borderColor: 'var(--border)',
                                                    }}
                                                >
                                                    {(
                                                        [
                                                            { label: t.dpiLow, val: 100 as ImageExportDpi },
                                                            { label: t.dpiStandard, val: 150 as ImageExportDpi },
                                                            { label: t.dpiHigh, val: 200 as ImageExportDpi },
                                                            { label: t.dpiPrint, val: 300 as ImageExportDpi },
                                                        ]
                                                    ).map((preset) => {
                                                        const active = imageDpi === preset.val;
                                                        return (
                                                            <button
                                                                key={preset.val}
                                                                type="button"
                                                                onClick={() => setImageDpi(preset.val)}
                                                                className="py-2 rounded-lg text-[11px] font-bold leading-tight transition-colors"
                                                                style={{
                                                                    backgroundColor: active
                                                                        ? 'var(--accent)'
                                                                        : 'transparent',
                                                                    color: active
                                                                        ? 'var(--accent-on)'
                                                                        : 'var(--text-secondary)',
                                                                }}
                                                            >
                                                                <div>{preset.label}</div>
                                                                <div>{preset.val}</div>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                                <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                                                    {imageDpi === 100
                                                        ? t.dpiHint100
                                                        : imageDpi === 150
                                                          ? t.dpiHint150
                                                          : imageDpi === 200
                                                            ? t.dpiHint200
                                                            : t.dpiHint300}
                                                </p>
                                            </div>

                                            {/* Quality */}
                                            <div>
                                                <div className="flex items-center justify-between mb-2">
                                                    <span
                                                        className="text-[11px] font-bold uppercase tracking-wider"
                                                        style={{ color: 'var(--text-muted)' }}
                                                    >
                                                        {t.imageQualityLabel}
                                                    </span>
                                                    {imageFormat !== 'png' && (
                                                        <span
                                                            className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                                                            style={{
                                                                backgroundColor: 'var(--accent-soft)',
                                                                borderColor: 'var(--accent-border)',
                                                                color: 'var(--accent)',
                                                            }}
                                                        >
                                                            {imageQuality}%
                                                        </span>
                                                    )}
                                                </div>

                                                {imageFormat === 'png' ? (
                                                    <div
                                                        className="rounded-xl border p-3 text-xs"
                                                        style={{
                                                            backgroundColor: 'var(--surface)',
                                                            borderColor: 'var(--border)',
                                                            color: 'var(--text-secondary)',
                                                        }}
                                                    >
                                                        {t.pngLosslessNote}
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        <div
                                                            className="grid grid-cols-4 gap-1 p-1 rounded-xl border"
                                                            style={{
                                                                backgroundColor: 'var(--surface)',
                                                                borderColor: 'var(--border)',
                                                            }}
                                                        >
                                                            {[
                                                                { label: t.qualityLow, val: 50 },
                                                                { label: t.qualityMedium, val: 75 },
                                                                { label: t.qualityHigh, val: 90 },
                                                                { label: t.qualityMax, val: 100 },
                                                            ].map((p) => {
                                                                const active = imageQuality === p.val;
                                                                return (
                                                                    <button
                                                                        key={p.val}
                                                                        type="button"
                                                                        onClick={() => setImageQuality(p.val)}
                                                                        className="py-2 rounded-lg text-[11px] font-bold leading-tight"
                                                                        style={{
                                                                            backgroundColor: active
                                                                                ? 'var(--accent)'
                                                                                : 'transparent',
                                                                            color: active
                                                                                ? 'var(--accent-on)'
                                                                                : 'var(--text-secondary)',
                                                                        }}
                                                                    >
                                                                        <div>{p.label}</div>
                                                                        <div>{p.val}%</div>
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>

                                                        <div
                                                            className="rounded-xl border p-2.5 flex items-center gap-3"
                                                            style={{
                                                                backgroundColor: 'var(--surface)',
                                                                borderColor: 'var(--border)',
                                                            }}
                                                        >
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setImageQuality((q) => Math.max(10, q - 5))
                                                                }
                                                                disabled={imageQuality <= 10}
                                                                className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-35"
                                                                style={{
                                                                    backgroundColor: 'var(--surface-elevated)',
                                                                    color: 'var(--text)',
                                                                }}
                                                            >
                                                                <Icons.Minus className="w-4 h-4" />
                                                            </button>
                                                            <div
                                                                className="flex-1 h-2 rounded-full overflow-hidden"
                                                                style={{ backgroundColor: 'var(--surface-elevated)' }}
                                                            >
                                                                <div
                                                                    className="h-full rounded-full transition-all"
                                                                    style={{
                                                                        width: `${imageQuality}%`,
                                                                        backgroundColor: 'var(--accent)',
                                                                    }}
                                                                />
                                                            </div>
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setImageQuality((q) => Math.min(100, q + 5))
                                                                }
                                                                disabled={imageQuality >= 100}
                                                                className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-35"
                                                                style={{
                                                                    backgroundColor: 'var(--surface-elevated)',
                                                                    color: 'var(--text)',
                                                                }}
                                                            >
                                                                <Icons.Plus className="w-4 h-4" />
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                /* DARKMODE / ROTATE / UNLOCK / PROTECT */
                                <div className="flex flex-col gap-4">
                                    <div
                                        className="rounded-2xl border p-3.5 flex items-center justify-between gap-3"
                                        style={{
                                            backgroundColor: 'var(--surface)',
                                            borderColor: 'var(--border)',
                                        }}
                                    >
                                        <div className="min-w-0">
                                            <p
                                                className="text-sm font-bold truncate"
                                                style={{ color: 'var(--text)' }}
                                            >
                                                {selectedFiles.length > 1
                                                    ? `${selectedFiles.length} ${t.filesSelected}`
                                                    : firstFile.name}
                                            </p>
                                            {selectedFiles.length === 1 && (
                                                <p
                                                    className="text-xs mt-0.5"
                                                    style={{ color: 'var(--text-muted)' }}
                                                >
                                                    {(firstFile.size / (1024 * 1024)).toFixed(2)} MB
                                                </p>
                                            )}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={openFileDialog}
                                            className="h-9 px-3 rounded-lg border text-xs font-bold shrink-0"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                borderColor: 'var(--border)',
                                                color: 'var(--text)',
                                            }}
                                        >
                                            {t.changeFile}
                                        </button>
                                    </div>

                                    {activeTool === 'darkmode' && selectedFiles.length > 1 ? (
                                        <div className="flex flex-col gap-2.5">
                                            <div className="flex items-center justify-between">
                                                <span
                                                    className="text-[11px] font-bold uppercase tracking-wider"
                                                    style={{ color: 'var(--text-muted)' }}
                                                >
                                                    {selectedFiles.length} {t.filesSelected}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={openFileDialog}
                                                    className="inline-flex items-center gap-1 h-9 px-3 rounded-xl border text-xs font-bold"
                                                    style={{
                                                        backgroundColor: 'var(--accent-soft)',
                                                        borderColor: 'var(--accent-border)',
                                                        color: 'var(--accent)',
                                                    }}
                                                >
                                                    <Icons.Plus className="w-4 h-4" />
                                                    {t.addMore}
                                                </button>
                                            </div>
                                            {selectedFiles.map((file, idx) => (
                                                <div
                                                    key={`${file.name}-${idx}`}
                                                    className="rounded-2xl border p-3 flex items-center justify-between gap-3"
                                                    style={{
                                                        backgroundColor: 'var(--surface)',
                                                        borderColor: 'var(--border)',
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            pushModalState('batch');
                                                            setBatchPreviewFile(file);
                                                        }}
                                                        className="flex-1 min-w-0 flex items-center gap-3 text-left"
                                                    >
                                                        <div
                                                            className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                                                            style={{
                                                                backgroundColor: 'var(--accent-soft)',
                                                                color: 'var(--accent)',
                                                            }}
                                                        >
                                                            <Icons.DocumentText className="w-4 h-4" />
                                                        </div>
                                                        <div className="min-w-0 flex-1">
                                                            <p
                                                                className="text-sm font-semibold truncate"
                                                                style={{ color: 'var(--text)' }}
                                                            >
                                                                {file.name}
                                                            </p>
                                                            <p
                                                                className="text-[11px]"
                                                                style={{ color: 'var(--text-muted)' }}
                                                            >
                                                                {t.tapToPreview}
                                                            </p>
                                                        </div>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => removeFile(idx)}
                                                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                                                        style={{
                                                            backgroundColor: 'var(--danger-soft)',
                                                            color: 'var(--danger)',
                                                        }}
                                                    >
                                                        <Icons.Close className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    ) : selectedFileUrl ? (
                                        <div
                                            className="rounded-2xl border p-3 overflow-hidden"
                                            style={{
                                                backgroundColor: 'var(--surface)',
                                                borderColor: 'var(--border)',
                                            }}
                                        >
                                            <PdfPreview
                                                url={selectedFileUrl}
                                                horizontal={true}
                                                rotation={activeTool === 'rotate' ? rotationAngle : 0}
                                                password={activeTool === 'unlock' ? passwordInput : undefined}
                                                loadingText={t.loadingPdf}
                                                errorText={t.failedLoadPdf}
                                                lockedText={activeTool === 'unlock' ? t.passwordPlaceholder : 'This PDF is password-protected.'}
                                            />
                                        </div>
                                    ) : null}

                                    {activeTool === 'darkmode' && (
                                        <div>
                                            <p
                                                className="text-[11px] font-bold uppercase tracking-wider mb-2"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t.conversionMode}
                                            </p>
                                            <div
                                                className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
                                                style={{
                                                    backgroundColor: 'var(--surface)',
                                                    borderColor: 'var(--border)',
                                                }}
                                            >
                                                {(['smart', 'standard', 'raster'] as ConversionMode[]).map(
                                                    (mode) => {
                                                        const active = conversionMode === mode;
                                                        return (
                                                            <button
                                                                key={mode}
                                                                type="button"
                                                                onClick={() => setConversionMode(mode)}
                                                                className="h-10 rounded-lg text-xs font-bold transition-colors"
                                                                style={{
                                                                    backgroundColor: active
                                                                        ? 'var(--accent)'
                                                                        : 'transparent',
                                                                    color: active
                                                                        ? 'var(--accent-on)'
                                                                        : 'var(--text-secondary)',
                                                                }}
                                                            >
                                                                {mode === 'smart'
                                                                    ? t.modeSmartShort
                                                                    : mode === 'standard'
                                                                      ? t.modeStandardShort
                                                                      : t.modeRasterShort}
                                                            </button>
                                                        );
                                                    }
                                                )}
                                            </div>
                                            <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                                                {conversionMode === 'smart'
                                                    ? t.modeSmartHint
                                                    : conversionMode === 'standard'
                                                      ? t.modeStandardHint
                                                      : t.modeRasterHint}
                                            </p>
                                        </div>
                                    )}

                                    {activeTool === 'rotate' && (
                                        <div>
                                            <p
                                                className="text-[11px] font-bold uppercase tracking-wider mb-2"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t.rotationLabel}
                                            </p>
                                            <div
                                                className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
                                                style={{
                                                    backgroundColor: 'var(--surface)',
                                                    borderColor: 'var(--border)',
                                                }}
                                            >
                                                {([90, 180, 270] as const).map((deg) => {
                                                    const active = rotationAngle === deg;
                                                    return (
                                                        <button
                                                            key={deg}
                                                            type="button"
                                                            onClick={() => setRotationAngle(deg)}
                                                            className="h-10 rounded-lg text-xs font-bold"
                                                            style={{
                                                                backgroundColor: active
                                                                    ? 'var(--accent)'
                                                                    : 'transparent',
                                                                color: active
                                                                    ? 'var(--accent-on)'
                                                                    : 'var(--text-secondary)',
                                                            }}
                                                        >
                                                            +{deg}°
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}

                                    {(activeTool === 'unlock' || activeTool === 'protect') && (
                                        <div>
                                            <p
                                                className="text-[11px] font-bold uppercase tracking-wider mb-2"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t.passwordLabel}
                                            </p>
                                            <div
                                                className="flex items-center rounded-xl border px-3 h-12 gap-2"
                                                style={{
                                                    backgroundColor: 'var(--surface)',
                                                    borderColor: 'var(--border)',
                                                }}
                                            >
                                                <input
                                                    type={showPassword ? 'text' : 'password'}
                                                    value={passwordInput}
                                                    onChange={(e) => setPasswordInput(e.target.value)}
                                                    placeholder={t.passwordPlaceholder}
                                                    className="flex-1 bg-transparent outline-none text-sm"
                                                    style={{ color: 'var(--text)' }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setShowPassword((v) => !v)}
                                                    className="p-1.5"
                                                    style={{ color: 'var(--text-muted)' }}
                                                >
                                                    {showPassword ? (
                                                        <Icons.EyeOff className="w-4 h-4" />
                                                    ) : (
                                                        <Icons.Eye className="w-4 h-4" />
                                                    )}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Output Filename Input (single file or merge) */}
                            {!(activeTool === 'darkmode' && selectedFiles.length > 1) && (
                                <div>
                                    <p
                                        className="text-[11px] font-bold uppercase tracking-wider mb-2"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        {activeTool === 'pdf2image' || activeTool === 'imagecompress'
                                            ? t.outputFilePrefix
                                            : t.outputFilename}
                                    </p>
                                    <input
                                        type="text"
                                        value={outputFilename}
                                        onChange={(e) => setOutputFilename(e.target.value)}
                                        className="w-full h-12 rounded-xl border px-3.5 text-sm outline-none"
                                        style={{
                                            backgroundColor: 'var(--surface)',
                                            borderColor: 'var(--border)',
                                            color: 'var(--text)',
                                        }}
                                    />
                                </div>
                            )}

                            {errorMsg && (
                                <div
                                    className="rounded-xl border px-4 py-3 text-xs font-medium"
                                    style={{
                                        backgroundColor: 'var(--danger-soft)',
                                        borderColor: 'var(--danger-border)',
                                        color: 'var(--danger)',
                                    }}
                                >
                                    {errorMsg}
                                </div>
                            )}

                            {/* Execute CTA */}
                            <button
                                type="button"
                                onClick={handleExecute}
                                disabled={isProcessing}
                                className="w-full h-14 rounded-2xl font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-opacity disabled:opacity-60"
                                style={{
                                    backgroundColor: 'var(--accent)',
                                    color: 'var(--accent-on)',
                                }}
                            >
                                {isProcessing ? (
                                    <span>{progressText || t.processing}</span>
                                ) : (
                                    <>
                                        {renderToolIcon(activeTool, 'w-5 h-5')}
                                        <span>
                                            {activeTool === 'split'
                                                ? `${t.extractSelectedPages} (${selectedPages.size})`
                                                : activeTool === 'imagecompress'
                                                  ? t.compressImages
                                                  : activeTool === 'pdf2image'
                                                    ? `${t.convertToImages} (${selectedPages.size})`
                                                  : activeTool === 'darkmode' &&
                                                      selectedFiles.length > 1
                                                    ? `${t.convertAll} (${selectedFiles.length})`
                                                    : activeTool === 'darkmode'
                                                      ? t.convertButton
                                                      : t[getToolTitleKey(activeTool)]}
                                        </span>
                                    </>
                                )}
                            </button>
                        </fieldset>
                    )}
                </main>

                {/* Page Preview Modal */}
                {previewModalPage !== null && (
                    <div
                        className="fixed inset-0 z-50 flex flex-col"
                        style={{ backgroundColor: 'var(--viewer-bg)' }}
                    >
                        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                            <span className="text-sm font-bold text-white">
                                {t.pagePreviewTitle} ({previewModalPage} /{' '}
                                {activeTool === 'merge' && previewModalFile
                                    ? mergeMeta[getFileKey(previewModalFile)]?.totalPages || 0
                                    : totalPages}
                                )
                            </span>
                            <button
                                type="button"
                                onClick={goBackInApp}
                                className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center"
                            >
                                <Icons.Close className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="flex-1 flex items-center justify-center p-4 overflow-hidden">
                            {highResPreviewUrl ? (
                                <img
                                    src={highResPreviewUrl}
                                    alt={`Page ${previewModalPage}`}
                                    className="max-w-full max-h-full object-contain rounded-lg"
                                />
                            ) : (
                                <div className="text-white/60 text-sm">{t.loadingPages}</div>
                            )}
                        </div>

                        <div className="flex items-center justify-between gap-3 px-4 py-4 border-t border-white/10">
                            <button
                                type="button"
                                disabled={previewModalPage <= 1}
                                onClick={() => openPagePreview(previewModalPage - 1, previewModalFile || undefined)}
                                className="w-11 h-11 rounded-xl bg-white/10 text-white flex items-center justify-center disabled:opacity-30"
                            >
                                <Icons.ChevronLeft className="w-5 h-5" />
                            </button>

                            {(() => {
                                const isSel =
                                    activeTool === 'merge' && previewModalFile
                                        ? !!mergeMeta[getFileKey(previewModalFile)]?.selectedPages.has(
                                              previewModalPage
                                          )
                                        : selectedPages.has(previewModalPage);
                                return (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (activeTool === 'merge' && previewModalFile) {
                                                toggleMergePageSelection(
                                                    previewModalFile,
                                                    previewModalPage
                                                );
                                            } else {
                                                togglePageSelection(previewModalPage);
                                            }
                                        }}
                                        className="flex-1 max-w-xs h-11 rounded-xl font-bold text-xs text-white flex items-center justify-center gap-2 border"
                                        style={{
                                            backgroundColor: isSel ? '#1C1C21' : 'var(--accent)',
                                            borderColor: isSel ? '#3A3A44' : 'var(--accent)',
                                        }}
                                    >
                                        {isSel ? t.deselectThisPage : t.selectThisPage}
                                    </button>
                                );
                            })()}

                            <button
                                type="button"
                                disabled={previewModalPage >= (activeTool === 'merge' && previewModalFile ? mergeMeta[getFileKey(previewModalFile)]?.totalPages || 0 : totalPages)}
                                onClick={() => openPagePreview(previewModalPage + 1, previewModalFile || undefined)}
                                className="w-11 h-11 rounded-xl bg-white/10 text-white flex items-center justify-center disabled:opacity-30"
                            >
                                <Icons.ChevronRight className="w-5 h-5" />
                            </button>
                        </div>
                    </div>
                )}

                {/* Batch Dark Mode Full-Screen Horizontal Preview Modal */}
                {batchPreviewFile && batchPreviewUrl && (
                    <div
                        className="fixed inset-0 z-50 flex flex-col"
                        style={{ backgroundColor: 'var(--viewer-bg)' }}
                    >
                        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                            <span className="text-sm font-bold text-white truncate pr-3">
                                {batchPreviewFile.name}
                            </span>
                            <button
                                type="button"
                                onClick={goBackInApp}
                                className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center shrink-0"
                            >
                                <Icons.Close className="w-5 h-5" />
                            </button>
                        </div>
                        <div className="flex-1 flex items-center justify-center p-4 overflow-hidden">
                            <PdfPreview
                                url={batchPreviewUrl}
                                horizontal={true}
                                loadingText={t.loadingPdf}
                                errorText={t.failedLoadPdf}
                            />
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // =========================================================
    // VIEW: SINGLE PDF RESULT
    // =========================================================
    if (view === 'result' && singleResult) {
        return (
            <div className="min-h-screen flex flex-col pb-10" style={{ backgroundColor: 'var(--bg)' }}>
                <AppHeader
                    title={t.resultTitle}
                    subtitle={singleResult.filename}
                    onBack={goBackInApp}
                    backLabel={t.back}
                />

                <main className="max-w-3xl w-full mx-auto px-4 pt-5 flex-1 flex flex-col gap-5">
                    <div className="grid grid-cols-2 gap-2.5">
                        <button
                            type="button"
                            onClick={() =>
                                download(singleResult.blob, singleResult.filename, 'application/pdf')
                            }
                            className="h-12 rounded-xl font-bold text-sm flex items-center justify-center gap-2"
                            style={{
                                backgroundColor: 'var(--accent)',
                                color: 'var(--accent-on)',
                            }}
                        >
                            <Icons.Download className="w-4 h-4" />
                            {t.saveToDevice}
                        </button>
                        <button
                            type="button"
                            onClick={() =>
                                shareOrDownloadBlob(
                                    singleResult.blob,
                                    singleResult.filename,
                                    'application/pdf'
                                )
                            }
                            className="h-12 rounded-xl border font-bold text-sm flex items-center justify-center gap-2"
                            style={{
                                backgroundColor: 'var(--surface)',
                                borderColor: 'var(--border)',
                                color: 'var(--text)',
                            }}
                        >
                            <Icons.Share className="w-4 h-4" />
                            {t.shareFile}
                        </button>
                    </div>

                    <div
                        className="rounded-2xl border p-4"
                        style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--border)',
                        }}
                    >
                        <PdfPreview
                            url={singleResult.url}
                            loadingText={t.loadingPdf}
                            errorText={t.failedLoadPdf}
                            lockedText="Password-protected PDF (preview unavailable). You can still save or share the file above."
                        />
                    </div>
                </main>

            </div>
        );
    }

    // =========================================================
    // VIEW: BATCH RESULT
    // =========================================================
    if (view === 'batch-result') {
        const successItems = batchResults.filter((r) => r.success);
        const failCount = batchResults.length - successItems.length;

        return (
            <div className="min-h-screen flex flex-col pb-10" style={{ backgroundColor: 'var(--bg)' }}>
                <AppHeader
                    title={t.batchComplete}
                    onBack={goBackInApp}
                    backLabel={t.back}
                />

                <main className="max-w-3xl w-full mx-auto px-4 pt-5 flex-1 flex flex-col gap-4">
                    <div className="flex gap-2.5">
                        <div
                            className="flex-1 rounded-xl border py-3 px-4 text-center text-sm font-bold"
                            style={{
                                backgroundColor: 'var(--success-soft)',
                                borderColor: 'var(--success-border)',
                                color: 'var(--success)',
                            }}
                        >
                            {successItems.length} {t.successCount}
                        </div>
                        {failCount > 0 && (
                            <div
                                className="flex-1 rounded-xl border py-3 px-4 text-center text-sm font-bold"
                                style={{
                                    backgroundColor: 'var(--danger-soft)',
                                    borderColor: 'var(--danger-border)',
                                    color: 'var(--danger)',
                                }}
                            >
                                {failCount} {t.failedCount}
                            </div>
                        )}
                    </div>

                    {successItems.length > 0 && (
                        <button
                            type="button"
                            onClick={() => {
                                successItems.forEach((item) => {
                                    if (item.blob) download(item.blob, item.filename, 'application/pdf');
                                });
                            }}
                            className="w-full h-12 rounded-xl font-bold text-sm flex items-center justify-center gap-2"
                            style={{
                                backgroundColor: 'var(--accent)',
                                color: 'var(--accent-on)',
                            }}
                        >
                            <Icons.Download className="w-4 h-4" />
                            {t.saveAllToDevice}
                        </button>
                    )}

                    <div className="flex flex-col gap-2.5">
                        {batchResults.map((item, idx) => (
                            <div
                                key={`${item.filename}-${idx}`}
                                className="rounded-2xl border p-3.5 flex items-center justify-between gap-3"
                                style={{
                                    backgroundColor: item.success
                                        ? 'var(--surface)'
                                        : 'var(--danger-soft)',
                                    borderColor: item.success
                                        ? 'var(--border)'
                                        : 'var(--danger-border)',
                                }}
                            >
                                <button
                                    type="button"
                                    disabled={!item.success || !item.blob || !item.url}
                                    onClick={() => {
                                        if (item.blob && item.url) {
                                            setSingleResult({
                                                filename: item.filename,
                                                blob: item.blob,
                                                url: item.url,
                                                fromHistory: false,
                                            });
                                            navigateTo('result');
                                        }
                                    }}
                                    className="flex-1 min-w-0 text-left"
                                >
                                    <p
                                        className="text-sm font-semibold truncate"
                                        style={{ color: 'var(--text)' }}
                                    >
                                        {item.filename}
                                    </p>
                                    <p
                                        className="text-[11px] mt-0.5"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        {item.success ? t.tapToPreview : item.error}
                                    </p>
                                </button>
                                {item.success && item.blob && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            download(item.blob!, item.filename, 'application/pdf')
                                        }
                                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                                        style={{
                                            backgroundColor: 'var(--surface-elevated)',
                                            color: 'var(--accent)',
                                        }}
                                    >
                                        <Icons.Download className="w-4 h-4" />
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                </main>

            </div>
        );
    }

    // =========================================================
    // VIEW: IMAGE EXPORT RESULT
    // =========================================================
    if (view === 'image-result' && imageResult) {
        const actualFormats = [...new Set(imageResult.images.map((image) => getImageFormatLabel(image.mimeType)))];
        const badge = actualFormats.length === 1 && actualFormats[0] !== 'PNG'
            ? `${actualFormats[0]} ${imageResult.quality}%`
            : actualFormats.join(' / ');
        const activeModalImg =
            imageModalIdx !== null ? imageResult.images[imageModalIdx] : null;
        const isCompression = imageResult.tool === 'imagecompress';

        return (
            <div className="min-h-screen flex flex-col pb-10" style={{ backgroundColor: 'var(--bg)' }}>
                <AppHeader
                    title={isCompression ? t.compressResultTitle : t.imageResultTitle}
subtitle={isCompression
                        ? t.imagesCompressedCount.replace('{{count}}', String(imageResult.images.length))
                        : `${imageResult.images.length} ${t.imagesGenerated}`}
                    onBack={goBackInApp}
                    backLabel={t.back}
                    rightSlot={
                        <span
                            className="px-2.5 py-1 rounded-full text-[11px] font-bold border"
                            style={{
                                backgroundColor: 'var(--accent-soft)',
                                borderColor: 'var(--accent-border)',
                                color: 'var(--accent)',
                            }}
                        >
                            {badge}
                        </span>
                    }
                />

                <main className="max-w-3xl w-full mx-auto px-4 pt-5 flex-1 flex flex-col gap-4">
                    <button
                        type="button"
                        onClick={async () => {
                            if (imageResult.images.length === 1) {
                                const only = imageResult.images[0];
                                download(only.blob, only.filename, only.mimeType);
                                return;
                            }
                            const entries = await Promise.all(
                                imageResult.images.map(async (im) => ({
                                    filename: im.filename,
                                    data: new Uint8Array(await im.blob.arrayBuffer()),
                                }))
                            );
                            const zipBytes = createZipArchive(entries);
                            const zipBlob = new Blob([new Uint8Array(zipBytes)], {
                                type: 'application/zip',
                            });
                            const base = (imageResult.images[0]?.filename || 'images')
                                .replace(/_p\d+\.[^.]+$/i, '')
                                .replace(/_\d+\.[^.]+$/i, '');
                            download(zipBlob, `${base}_images.zip`, 'application/zip');
                        }}
                        className="w-full h-12 rounded-xl font-bold text-sm flex items-center justify-center gap-2"
                        style={{
                            backgroundColor: 'var(--accent)',
                            color: 'var(--accent-on)',
                        }}
                    >
                        <Icons.Download className="w-4 h-4" />
                        {t.saveAllToDevice}
                    </button>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {imageResult.images.map((item, idx) => (
                            <div
                                key={`${item.pageNumber}-${idx}`}
                                className="rounded-2xl border overflow-hidden flex flex-col"
                                style={{
                                    backgroundColor: 'var(--surface)',
                                    borderColor: 'var(--border)',
                                }}
                            >
                                <button
                                    type="button"
                                    onClick={() => {
                                        setImageZoom(1);
                                        pushModalState('image');
                                        setImageModalIdx(idx);
                                    }}
                                    className="relative aspect-[4/5] w-full overflow-hidden"
                                    style={{ backgroundColor: 'var(--surface-elevated)' }}
                                >
                                    <img
                                        src={item.url}
                                        alt={item.filename}
                                        className="w-full h-full object-contain"
                                        loading="lazy"
                                        decoding="async"
                                    />
                                    <span className="absolute bottom-1.5 left-1.5 bg-black/75 text-white text-[10px] font-bold px-1.5 py-0.5 rounded">
                                        {isCompression
                                            ? `#${item.pageNumber}`
                                            : `P.${item.pageNumber}`}
                                    </span>
                                    <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center">
                                        <Icons.Expand className="w-3 h-3" />
                                    </span>
                                </button>

                                <div className="p-2.5 flex flex-col gap-1.5">
                                    <p
                                        className="text-xs font-semibold truncate"
                                        style={{ color: 'var(--text)' }}
                                    >
                                        {item.filename}
                                    </p>
                                    <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                        {item.width} x {item.height}
                                    </p>
                                    <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                        {getCompressionSizeText(item.originalSize, item.size,
                                            (key, percent) => t[key].replace('{{percent}}', String(percent))
                                        )}
                                    </p>
                                    <div className="grid grid-cols-2 gap-1.5 mt-1">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                download(item.blob, item.filename, item.mimeType)
                                            }
                                            className="h-8 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                color: 'var(--accent)',
                                            }}
                                        >
                                            <Icons.Download className="w-3.5 h-3.5" />
                                            {t.saveImage}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                shareOrDownloadBlob(
                                                    item.blob,
                                                    item.filename,
                                                    item.mimeType
                                                )
                                            }
                                            className="h-8 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                color: 'var(--text)',
                                            }}
                                        >
                                            <Icons.Share className="w-3.5 h-3.5" />
                                            {t.shareImage}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </main>

                {/* Full-screen Zoomable Image Modal */}
                {activeModalImg && (
                    <div
                        className="fixed inset-0 z-50 flex flex-col"
                        style={{ backgroundColor: 'var(--viewer-bg)' }}
                    >
                        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                            <div className="min-w-0">
                                <p className="text-sm font-bold text-white truncate">
                                    {activeModalImg.filename}
                                </p>
                                <p className="text-xs text-white/60">
                                    {isCompression
                                        ? `#${activeModalImg.pageNumber}`
                                        : `P.${activeModalImg.pageNumber}`}{' '}
                                    ({activeModalImg.width} x {activeModalImg.height})
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={goBackInApp}
                                className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center"
                            >
                                <Icons.Close className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-auto p-4">
                            <div className="min-w-full min-h-full flex items-center justify-center">
                                <img
                                    src={activeModalImg.url}
                                    alt={activeModalImg.filename}
                                    style={
                                        imageZoom <= 1
                                            ? {
                                                  maxWidth: `${Math.round(imageZoom * 100)}%`,
                                                  maxHeight: `${Math.round(imageZoom * 100)}%`,
                                                  objectFit: 'contain',
                                                  transition: 'all 150ms ease',
                                              }
                                            : {
                                                  width: `${Math.round(imageZoom * 100)}%`,
                                                  maxWidth: 'none',
                                                  maxHeight: 'none',
                                                  height: 'auto',
                                                  transition: 'width 150ms ease',
                                              }
                                    }
                                />
                            </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-white/10">
                            <button
                                type="button"
                                disabled={imageModalIdx === null || imageModalIdx <= 0}
                                onClick={() => {
                                    setImageZoom(1);
                                    setImageModalIdx((i) => (i !== null && i > 0 ? i - 1 : i));
                                }}
                                className="w-11 h-11 rounded-xl bg-white/10 text-white flex items-center justify-center disabled:opacity-30"
                            >
                                <Icons.ChevronLeft className="w-5 h-5" />
                            </button>

                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setImageZoom((z) => Math.max(0.5, z - 0.5))}
                                    className="w-9 h-9 rounded-lg bg-white/10 text-white flex items-center justify-center"
                                >
                                    <Icons.Minus className="w-4 h-4" />
                                </button>
                                <span className="text-xs font-bold text-white min-w-[44px] text-center">
                                    {Math.round(imageZoom * 100)}%
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setImageZoom((z) => Math.min(4, z + 0.5))}
                                    className="w-9 h-9 rounded-lg bg-white/10 text-white flex items-center justify-center"
                                >
                                    <Icons.Plus className="w-4 h-4" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() =>
                                        download(
                                            activeModalImg.blob,
                                            activeModalImg.filename,
                                            activeModalImg.mimeType
                                        )
                                    }
                                    className="h-9 px-3 rounded-lg bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 ml-2"
                                >
                                    <Icons.Download className="w-4 h-4" />
                                    {t.saveImage}
                                </button>
                            </div>

                            <button
                                type="button"
                                disabled={
                                    imageModalIdx === null ||
                                    imageModalIdx >= imageResult.images.length - 1
                                }
                                onClick={() => {
                                    setImageZoom(1);
                                    setImageModalIdx((i) =>
                                        i !== null && i < imageResult.images.length - 1 ? i + 1 : i
                                    );
                                }}
                                className="w-11 h-11 rounded-xl bg-white/10 text-white flex items-center justify-center disabled:opacity-30"
                            >
                                <Icons.ChevronRight className="w-5 h-5" />
                            </button>
                        </div>
                    </div>
                )}

            </div>
        );
    }

    // =========================================================
    // VIEW: DEDICATED HISTORY SCREEN
    // =========================================================
    if (view === 'history') {
        return (
            <div className="min-h-screen flex flex-col pb-10" style={{ backgroundColor: 'var(--bg)' }}>
                <AppHeader
                    title={t.historyTitle}
                    subtitle={
                        history.length > 0
                            ? `${history.length} ${t.historyCountSuffix}`
                            : undefined
                    }
                    onBack={goBackInApp}
                    backLabel={t.back}
                    rightSlot={
                        history.length > 0 ? (
                            <button
                                type="button"
                                onClick={clearAllHistory}
                                aria-label={t.clearHistory}
                                className="w-11 h-11 rounded-xl border flex items-center justify-center"
                                style={{
                                    backgroundColor: 'var(--surface)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--danger)',
                                }}
                            >
                                <Icons.Trash className="w-5 h-5" />
                            </button>
                        ) : undefined
                    }
                />

                <main className="max-w-3xl w-full mx-auto px-4 pt-5 flex-1">
                    {history.length === 0 ? (
                        <div className="py-24 flex flex-col items-center justify-center text-center px-6">
                            <div
                                className="w-16 h-16 rounded-2xl border flex items-center justify-center mb-4"
                                style={{
                                    backgroundColor: 'var(--surface)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--text-muted)',
                                }}
                            >
                                <Icons.History className="w-7 h-7" />
                            </div>
                            <p className="text-base font-bold" style={{ color: 'var(--text)' }}>
                                {t.historyEmpty}
                            </p>
                            <p
                                className="text-xs mt-1.5 max-w-xs leading-relaxed"
                                style={{ color: 'var(--text-muted)' }}
                            >
                                {t.historyEmptyHint}
                            </p>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {history.map((item) => (
                                <div
                                    key={item.id}
                                    className="rounded-2xl border overflow-hidden"
                                    style={{
                                        backgroundColor: 'var(--surface)',
                                        borderColor: 'var(--border)',
                                    }}
                                >
                                    <button
                                        type="button"
                                        onClick={() => previewHistoryRecord(item)}
                                        className="w-full p-4 flex items-center gap-3 text-left"
                                    >
                                        <div
                                            className="w-11 h-11 rounded-xl border flex items-center justify-center shrink-0"
                                            style={{
                                                backgroundColor: 'var(--accent-soft)',
                                                borderColor: 'var(--accent-border)',
                                                color: 'var(--accent)',
                                            }}
                                        >
                                            {item.fileType === 'image' ? (
                                                <Icons.Images className="w-5 h-5" />
                                            ) : (
                                                <Icons.DocumentText className="w-5 h-5" />
                                            )}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <p
                                                className="text-sm font-bold truncate"
                                                style={{ color: 'var(--text)' }}
                                            >
                                                {item.filename}
                                            </p>
                                            <div className="flex flex-wrap items-center gap-2 mt-1">
                                                <span
                                                    className="px-2 py-0.5 rounded-md text-[10px] font-bold"
                                                    style={{
                                                        backgroundColor: 'var(--badge-bg)',
                                                        color: 'var(--badge-text)',
                                                    }}
                                                >
                                                    {t[getToolTitleKey(item.tool)]}
                                                </span>
                                                <span
                                                    className="text-[11px]"
                                                    style={{ color: 'var(--text-muted)' }}
                                                >
                                                    {new Date(item.date).toLocaleString()}
                                                </span>
                                            </div>
                                        </div>
                                    </button>

                                    <div
                                        className="border-t px-3 py-2 flex items-center gap-2"
                                        style={{ borderColor: 'var(--border)' }}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => previewHistoryRecord(item)}
                                            className="flex-1 h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                color: 'var(--accent)',
                                            }}
                                        >
                                            <Icons.Eye className="w-4 h-4" />
                                            {t.preview}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => shareHistoryRecord(item)}
                                            className="flex-1 h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                color: 'var(--text)',
                                            }}
                                        >
                                            <Icons.Share className="w-4 h-4" />
                                            {t.reshare}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => deleteHistoryRecord(item.id)}
                                            aria-label={t.deleteItem}
                                            className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                                            style={{
                                                backgroundColor: 'var(--surface-elevated)',
                                                color: 'var(--danger)',
                                            }}
                                        >
                                            <Icons.Trash className="w-4 h-4" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </main>

            </div>
        );
    }

    // Fallback guard if view is result/image-result with cleared state
    if (view !== 'settings') {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center p-6 gap-4" style={{ backgroundColor: 'var(--bg)' }}>
                <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{t.failedLoadPdf}</p>
                <button
                    type="button"
                    onClick={() => {
                        viewStackRef.current = ['home'];
                        setView('home');
                    }}
                    className="h-10 px-4 rounded-xl text-sm font-bold"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-on)' }}
                >
                    {t.back}
                </button>
            </div>
        );
    }

    // =========================================================
    // VIEW: DEDICATED SETTINGS SCREEN
    // =========================================================
    return (
        <div className="min-h-screen flex flex-col pb-10" style={{ backgroundColor: 'var(--bg)' }}>
            <AppHeader title={t.settingsTitle} onBack={goBackInApp} backLabel={t.back} />

            <main className="max-w-3xl w-full mx-auto px-4 pt-5 flex-1 flex flex-col gap-5">
                {/* Appearance */}
                <section className="flex flex-col gap-2">
                    <span
                        className="text-[11px] font-bold uppercase tracking-widest px-1"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        {t.appearanceSettings}
                    </span>
                    <div
                        className="rounded-2xl border p-4 flex flex-col gap-3"
                        style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--border)',
                        }}
                    >
                        <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                            {t.themeSetting}
                        </span>
                        <div
                            className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
                            style={{
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border)',
                            }}
                        >
                            {(
                                [
                                    { value: 'system' as ThemePreference, label: t.themeSystem, icon: <Icons.Monitor className="w-4 h-4" /> },
                                    { value: 'light' as ThemePreference, label: t.themeLight, icon: <Icons.Sun className="w-4 h-4" /> },
                                    { value: 'dark' as ThemePreference, label: t.themeDark, icon: <Icons.Moon className="w-4 h-4" /> },
                                ]
                            ).map((opt) => {
                                const active = themePref === opt.value;
                                return (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        onClick={() => handleThemeChange(opt.value)}
                                        className="h-10 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                                        style={{
                                            backgroundColor: active ? 'var(--accent)' : 'transparent',
                                            color: active
                                                ? 'var(--accent-on)'
                                                : 'var(--text-secondary)',
                                        }}
                                    >
                                        {opt.icon}
                                        <span>{opt.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </section>

                {/* General (Language) */}
                <section className="flex flex-col gap-2">
                    <span
                        className="text-[11px] font-bold uppercase tracking-widest px-1"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        {t.generalSettings}
                    </span>
                    <div
                        className="rounded-2xl border p-4 flex flex-col gap-3"
                        style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--border)',
                        }}
                    >
                        <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                            {t.languageSetting}
                        </span>
                        <div
                            className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
                            style={{
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border)',
                            }}
                        >
                            {(
                                [
                                    { code: 'ja' as Language, label: '日本語 (JA)' },
                                    { code: 'en' as Language, label: 'English (EN)' },
                                ]
                            ).map((opt) => {
                                const active = lang === opt.code;
                                return (
                                    <button
                                        key={opt.code}
                                        type="button"
                                        onClick={() => handleLanguageChange(opt.code)}
                                        className="h-10 rounded-lg text-xs font-bold transition-colors"
                                        style={{
                                            backgroundColor: active ? 'var(--accent)' : 'transparent',
                                            color: active
                                                ? 'var(--accent-on)'
                                                : 'var(--text-secondary)',
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </section>

                {/* Conversion Settings */}
                <section className="flex flex-col gap-2">
                    <span
                        className="text-[11px] font-bold uppercase tracking-widest px-1"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        {t.conversionSettings}
                    </span>
                    <div
                        className="rounded-2xl border overflow-hidden"
                        style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--border)',
                        }}
                    >
                        <div className="p-4 flex flex-col gap-2">
                            <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                                {t.fileSuffix}
                            </span>
                            <input
                                type="text"
                                value={suffix}
                                onChange={(e) => handleSuffixChange(e.target.value)}
                                placeholder={t.suffixPlaceholder}
                                className="h-11 rounded-xl border px-3 text-sm outline-none"
                                style={{
                                    backgroundColor: 'var(--surface-elevated)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--text)',
                                }}
                            />
                            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                                {t.suffixHint}
                            </span>
                        </div>

                        <div className="h-px mx-4" style={{ backgroundColor: 'var(--border)' }} />

                        <div className="p-4 flex flex-col gap-3">
                            <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                                {t.defaultMode}
                            </span>
                            <div
                                className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
                                style={{
                                    backgroundColor: 'var(--surface-elevated)',
                                    borderColor: 'var(--border)',
                                }}
                            >
                                {(['smart', 'standard', 'raster'] as ConversionMode[]).map((mode) => {
                                    const active = defaultMode === mode;
                                    return (
                                        <button
                                            key={mode}
                                            type="button"
                                            onClick={() => handleDefaultModeChange(mode)}
                                            className="h-10 rounded-lg text-xs font-bold transition-colors"
                                            style={{
                                                backgroundColor: active
                                                    ? 'var(--accent)'
                                                    : 'transparent',
                                                color: active
                                                    ? 'var(--accent-on)'
                                                    : 'var(--text-secondary)',
                                            }}
                                        >
                                            {mode === 'smart'
                                                ? t.modeSmartShort
                                                : mode === 'standard'
                                                  ? t.modeStandardShort
                                                  : t.modeRasterShort}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </section>

                {/* Data */}
                <section className="flex flex-col gap-2">
                    <span
                        className="text-[11px] font-bold uppercase tracking-widest px-1"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        {t.dataSettings}
                    </span>
                    <button
                        type="button"
                        onClick={() => navigateTo('history')}
                        className="rounded-2xl border p-4 flex items-center justify-between text-left"
                        style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--border)',
                        }}
                    >
                        <div className="flex items-center gap-3">
                            <Icons.History className="w-5 h-5" style={{ color: 'var(--accent)' }} />
                            <div>
                                <p className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                                    {t.conversionHistory}
                                </p>
                                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                                    {history.length} {t.historyCountSuffix}
                                </p>
                            </div>
                        </div>
                        <Icons.ChevronRight className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                    </button>
                </section>

                {/* About */}
                <section className="flex flex-col gap-2">
                    <span
                        className="text-[11px] font-bold uppercase tracking-widest px-1"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        {t.aboutApp}
                    </span>
                    <div
                        className="rounded-2xl border p-4 flex items-start gap-3"
                        style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--border)',
                        }}
                    >
                        <Icons.Shield
                            className="w-5 h-5 mt-0.5 shrink-0"
                            style={{ color: 'var(--success)' }}
                        />
                        <div>
                            <p className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                                {t.privacyTitle}
                            </p>
                            <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                {t.privacyDesc}
                            </p>
                        </div>
                    </div>
                </section>
            </main>

        </div>
    );
}
