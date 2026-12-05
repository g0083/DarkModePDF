import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PDFDocument } from 'pdf-lib';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Alert,
    Dimensions,
    Image,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { HorizontalPdfPreview } from '../components/HorizontalPdfPreview';
import PdfThumbnail from 'react-native-pdf-thumbnail';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '../components/ui/AppHeader';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { useAppTheme } from '../theme/ThemeContext';
import {
    iconSize,
    radius,
    spacing,
    TOOL_DEFINITIONS,
    type ToolType,
} from '../theme/tokens';
import {
    compressImages,
    convertPdfToImages,
    ImageExportDpi,
    ImageExportFormat,
    ImageMaxSize,
    invertPdfColors,
    invertPdfSmart,
    mergePdfs,
    protectPdf,
    rotatePdf,
    splitPdf,
    unlockPdf,
} from '../utils/pdfUtils';
import { SettingsStorage, writeImageManifest } from '../utils/settingsStorage';
import { getCompressionErrorKey, validateImageBatch } from '../shared/imageCompression';

const SCREEN_WIDTH = Dimensions.get('window').width;

export default function ToolScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();
    const params = useLocalSearchParams<{
        id?: string;
        sharedFileUri?: string;
        sharedFileName?: string;
    }>();

    const toolId = (params.id as ToolType) || 'darkmode';
    const tool = TOOL_DEFINITIONS[toolId] || TOOL_DEFINITIONS.darkmode;

    // Files state
    const [selectedFiles, setSelectedFiles] = useState<DocumentPicker.DocumentPickerAsset[]>([]);
    const [outputFilename, setOutputFilename] = useState<string>('');
    const [isProcessing, setIsProcessing] = useState<boolean>(false);
    const processingRef = useRef(false);
    const [status, setStatus] = useState<string>('');

    // Specific options
    const [conversionMode, setConversionMode] = useState<'smart' | 'standard' | 'raster'>('smart');
    const [passwordInput, setPasswordInput] = useState<string>('');
    const [showPassword, setShowPassword] = useState<boolean>(false);
    const [rotationAngle, setRotationAngle] = useState<90 | 180 | 270>(90);

    // PDF to Image options
    const [imageFormat, setImageFormat] = useState<ImageExportFormat>('jpeg');
    const [imageQuality, setImageQuality] = useState<number>(85);
    const [imageDpi, setImageDpi] = useState<ImageExportDpi>(200);
    const [imageMaxSize, setImageMaxSize] = useState<ImageMaxSize>(1000);

    // Split / Page selection state
    const [totalPages, setTotalPages] = useState<number>(0);
    const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
    const [thumbnails, setThumbnails] = useState<string[]>([]);
    const [isLoadingPages, setIsLoadingPages] = useState<boolean>(false);

    // Page preview modal state (used by split, pdf2image, and merge)
    const [previewModalPage, setPreviewModalPage] = useState<number | null>(null);
    const [previewModalFileUri, setPreviewModalFileUri] = useState<string | null>(null);
    const [previewModalFileKey, setPreviewModalFileKey] = useState<string | null>(null);
    const [highResPreviewUri, setHighResPreviewUri] = useState<string | null>(null);
    const [isLoadingHighRes, setIsLoadingHighRes] = useState<boolean>(false);

    // Batch Dark Mode full-screen horizontal preview modal
    const [batchPreviewFile, setBatchPreviewFile] = useState<DocumentPicker.DocumentPickerAsset | null>(null);

    // Per-file page selection metadata for Merge
    interface MergeFileMeta {
        totalPages: number;
        thumbnails: string[];
        selectedPages: Set<number>;
        expanded: boolean;
        loading: boolean;
    }
    const [mergeMeta, setMergeMeta] = useState<Record<string, MergeFileMeta>>({});
    const fileIdMapRef = useRef<WeakMap<DocumentPicker.DocumentPickerAsset, string>>(new WeakMap());
    const fileIdCounterRef = useRef<number>(0);
    const pdfLoadSeqRef = useRef<number>(0);
    const formatToolError = useCallback(
        (raw?: string) => {
            if (raw === 'FILE_SIZE_TOO_LARGE') {
                return t('fileSizeTooLarge', { defaultValue: 'File exceeds 30MB size limit.' });
            }
            if (raw === 'PDF_ENCRYPTED') {
                return t('pdfEncryptedError', {
                    defaultValue: 'This PDF is password-protected. Please unlock it first.',
                });
            }
            return raw || 'Operation failed';
        },
        [t]
    );
    const getFileKey = useCallback((file: DocumentPicker.DocumentPickerAsset) => {
        let id = fileIdMapRef.current.get(file);
        if (!id) {
            fileIdCounterRef.current += 1;
            id = `mfile_${fileIdCounterRef.current}`;
            fileIdMapRef.current.set(file, id);
        }
        return id;
    }, []);

    useEffect(() => {
        SettingsStorage.getDefaultMode().then(setConversionMode);

        if (params.sharedFileUri && params.sharedFileName) {
            const file: DocumentPicker.DocumentPickerAsset = {
                uri: params.sharedFileUri,
                name: params.sharedFileName,
                mimeType: 'application/pdf',
                size: 0,
                lastModified: Date.now(),
                file: null as any,
            };
            handleFilesSelected([file]);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [params.sharedFileUri, params.sharedFileName]);

    const updateOutputFilename = async (baseName: string) => {
        const cleanName = baseName.replace(/\.pdf$/i, '');
        const suffix = await SettingsStorage.getSuffix();

        switch (toolId) {
            case 'darkmode':
                setOutputFilename(`${cleanName}${suffix}.pdf`);
                break;
            case 'pdf2image':
            case 'imagecompress':
                setOutputFilename(cleanName.replace(/\.(jpe?g|png|webp)$/i, ''));
                break;
            case 'unlock':
                setOutputFilename(`${cleanName}_unlocked.pdf`);
                break;
            case 'protect':
                setOutputFilename(`${cleanName}_protected.pdf`);
                break;
            case 'merge':
                setOutputFilename(`merged_${Date.now()}.pdf`);
                break;
            case 'split':
                setOutputFilename(`${cleanName}_extracted.pdf`);
                break;
            case 'rotate':
                setOutputFilename(`${cleanName}_rotated.pdf`);
                break;
        }
    };

    const handleFilesSelected = async (
        files: DocumentPicker.DocumentPickerAsset[],
        replaceExisting: boolean = false
    ) => {
        if (files.length === 0 || processingRef.current) return;
        setStatus('');

        if (toolId === 'imagecompress') {
            const combined = (replaceExisting ? files : [...selectedFiles, ...files]).filter(
                (file, index, all) => all.findIndex((other) =>
                    other.name === file.name && other.size === file.size
                ) === index
            );
            try {
                validateImageBatch(combined.map((file) => file.size || 0));
            } catch (error) {
                Alert.alert(t('error'), t(getCompressionErrorKey((error as Error).message)));
                return;
            }
            setSelectedFiles(combined);
            if (replaceExisting || selectedFiles.length === 0) updateOutputFilename(combined[0].name);
        } else if (toolId === 'merge') {
            const uniqueFiles = files.map((f) => ({ ...f }));
            const combined = replaceExisting ? uniqueFiles : [...selectedFiles, ...uniqueFiles];
            setSelectedFiles(combined);
            updateOutputFilename('merged.pdf');
            uniqueFiles.forEach((f) => loadMergeFileInfo(getFileKey(f), f.uri));
        } else if (toolId === 'darkmode' && !replaceExisting && selectedFiles.length > 0 && files.length > 0) {
            const combined = [...selectedFiles, ...files];
            setSelectedFiles(combined);
            updateOutputFilename(combined[0].name);
        } else {
            setSelectedFiles(files);
            updateOutputFilename(files[0].name);

            if (toolId === 'split' || toolId === 'rotate' || toolId === 'pdf2image') {
                loadPdfInfo(files[0].uri);
            }
        }
    };

    const loadPdfInfo = async (uri: string) => {
        const seq = ++pdfLoadSeqRef.current;
        try {
            setIsLoadingPages(true);
            setThumbnails([]);
            const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
            if (seq !== pdfLoadSeqRef.current) return;
            const doc = await PDFDocument.load(base64, { ignoreEncryption: true });
            if (seq !== pdfLoadSeqRef.current) return;
            if ((doc as any).isEncrypted === true) {
                setIsLoadingPages(false);
                setTotalPages(0);
                Alert.alert(t('error'), formatToolError('PDF_ENCRYPTED'));
                return;
            }
            const count = doc.getPageCount();
            setTotalPages(count);

            if (toolId === 'split') {
                const initial = new Set<number>();
                if (count > 0) initial.add(1);
                setSelectedPages(initial);
            } else if (toolId === 'pdf2image') {
                const initial = new Set<number>();
                for (let i = 1; i <= count; i++) initial.add(i);
                setSelectedPages(initial);
            }

            setIsLoadingPages(false);

            try {
                const thumbs: string[] = [];
                const limit = Math.min(count, 50);
                for (let i = 0; i < limit; i++) {
                    if (seq !== pdfLoadSeqRef.current) return;
                    const thumb = await PdfThumbnail.generate(uri, i, 60);
                    if (seq !== pdfLoadSeqRef.current) return;
                    thumbs.push(thumb.uri);
                    if (i === 0 || (i + 1) % 3 === 0 || i === limit - 1) {
                        setThumbnails([...thumbs]);
                    }
                }
            } catch (thumbErr) {
                console.log('Thumbnail generation fallback to placeholder:', thumbErr);
            }
        } catch (e) {
            console.warn('Could not parse PDF pages:', e);
            if (seq === pdfLoadSeqRef.current) {
                setIsLoadingPages(false);
            }
        }
    };

    const loadMergeFileInfo = async (fileKey: string, uri: string) => {
        setMergeMeta((prev) => ({
            ...prev,
            [fileKey]: {
                totalPages: 0,
                thumbnails: [],
                selectedPages: new Set(),
                expanded: true,
                loading: true,
            },
        }));
        try {
            const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
            const doc = await PDFDocument.load(base64, { ignoreEncryption: true });
            if ((doc as any).isEncrypted === true) {
                setMergeMeta((prev) =>
                    prev[fileKey] ? { ...prev, [fileKey]: { ...prev[fileKey], loading: false } } : prev
                );
                Alert.alert(t('error'), t('pdfEncryptedError', { defaultValue: 'This PDF is password-protected. Please unlock it first.' }));
                return;
            }
            const count = doc.getPageCount();
            const allPages = new Set<number>();
            for (let i = 1; i <= count; i++) allPages.add(i);

            setMergeMeta((prev) => ({
                ...prev,
                [fileKey]: {
                    ...(prev[fileKey] || { thumbnails: [], expanded: true }),
                    totalPages: count,
                    selectedPages: allPages,
                    loading: false,
                },
            }));

            const thumbs: string[] = [];
            const limit = Math.min(count, 40);
            for (let i = 0; i < limit; i++) {
                try {
                    const thumb = await PdfThumbnail.generate(uri, i, 55);
                    thumbs.push(thumb.uri);
                    if (i === 0 || (i + 1) % 3 === 0 || i === limit - 1) {
                        const snapshot = [...thumbs];
                        setMergeMeta((prev) =>
                            prev[fileKey] ? { ...prev, [fileKey]: { ...prev[fileKey], thumbnails: snapshot } } : prev
                        );
                    }
                } catch {
                    thumbs.push('');
                }
            }
        } catch (e) {
            console.warn('Could not parse merge PDF pages:', e);
            setMergeMeta((prev) =>
                prev[fileKey] ? { ...prev, [fileKey]: { ...prev[fileKey], loading: false } } : prev
            );
        }
    };

    const toggleMergeExpand = (uri: string) => {
        setMergeMeta((prev) =>
            prev[uri] ? { ...prev, [uri]: { ...prev[uri], expanded: !prev[uri].expanded } } : prev
        );
    };

    const toggleMergePageSelection = (uri: string, pageNum: number) => {
        setMergeMeta((prev) => {
            const cur = prev[uri];
            if (!cur) return prev;
            const next = new Set(cur.selectedPages);
            if (next.has(pageNum)) next.delete(pageNum);
            else next.add(pageNum);
            return { ...prev, [uri]: { ...cur, selectedPages: next } };
        });
    };

    const setAllMergePages = (uri: string, selectAll: boolean) => {
        setMergeMeta((prev) => {
            const cur = prev[uri];
            if (!cur) return prev;
            const next = new Set<number>();
            if (selectAll) {
                for (let i = 1; i <= cur.totalPages; i++) next.add(i);
            }
            return { ...prev, [uri]: { ...cur, selectedPages: next } };
        });
    };

    const openPagePreview = async (
        pageNum: number,
        fileKeyOverride?: string,
        fileUriOverride?: string
    ) => {
        const targetUri = fileUriOverride || selectedFiles[0]?.uri;
        if (!targetUri) return;
        setPreviewModalFileUri(targetUri);
        setPreviewModalFileKey(fileKeyOverride || null);
        setPreviewModalPage(pageNum);
        const initialThumb = fileKeyOverride
            ? mergeMeta[fileKeyOverride]?.thumbnails[pageNum - 1] || null
            : thumbnails[pageNum - 1] || null;
        setHighResPreviewUri(initialThumb);
        setIsLoadingHighRes(true);
        try {
            const highRes = await PdfThumbnail.generate(targetUri, pageNum - 1, 85);
            setHighResPreviewUri(highRes.uri);
        } catch (err) {
            console.log('High-res preview generation error:', err);
        } finally {
            setIsLoadingHighRes(false);
        }
    };

    const adjustQuality = (delta: number) => {
        setImageQuality((prev) => Math.min(100, Math.max(10, prev + delta)));
    };

    const pickDocument = async (replaceExisting: boolean = false) => {
        if (isProcessing || processingRef.current) return;
        try {
            const isMultiple =
                toolId === 'merge' || toolId === 'darkmode' || toolId === 'imagecompress';
            const result = await DocumentPicker.getDocumentAsync({
                type: toolId === 'imagecompress' ? ['image/jpeg', 'image/png', 'image/webp'] : 'application/pdf',
                copyToCacheDirectory: true,
                multiple: isMultiple,
            });

            if (!result.canceled && result.assets && result.assets.length > 0) {
                handleFilesSelected(result.assets, replaceExisting);
            }
        } catch (err) {
            console.error(err);
            Alert.alert(t('error'), t('errorPickingFile'));
        }
    };

    const removeFile = (index: number) => {
        const removed = selectedFiles[index];
        if (removed) {
            const key = getFileKey(removed);
            setMergeMeta((prev) => {
                if (!(key in prev)) return prev;
                const copy = { ...prev };
                delete copy[key];
                return copy;
            });
        }
        const next = selectedFiles.filter((_, i) => i !== index);
        setSelectedFiles(next);
        if (next.length > 0) {
            updateOutputFilename(next[0].name);
        } else {
            setOutputFilename('');
            setTotalPages(0);
            setSelectedPages(new Set());
            setThumbnails([]);
        }
    };

    const moveFile = (index: number, direction: 'up' | 'down') => {
        if (direction === 'up' && index === 0) return;
        if (direction === 'down' && index === selectedFiles.length - 1) return;

        const target = direction === 'up' ? index - 1 : index + 1;
        const copy = [...selectedFiles];
        const [moved] = copy.splice(index, 1);
        copy.splice(target, 0, moved);
        setSelectedFiles(copy);
    };

    const togglePageSelection = (pageNum: number) => {
        const next = new Set(selectedPages);
        if (next.has(pageNum)) {
            next.delete(pageNum);
        } else {
            next.add(pageNum);
        }
        setSelectedPages(next);
    };

    const selectAllPages = () => {
        const next = new Set<number>();
        for (let i = 1; i <= totalPages; i++) next.add(i);
        setSelectedPages(next);
    };

    const deselectAllPages = () => {
        setSelectedPages(new Set());
    };

    const handleExecute = async () => {
        if (processingRef.current || isProcessing) return;
        processingRef.current = true;
        try {
            await executeTool();
        } finally {
            processingRef.current = false;
        }
    };

    const executeTool = async () => {
        if (selectedFiles.length === 0) {
            Alert.alert(t('error'), t('noFileSelected'));
            return;
        }

        setIsProcessing(true);
        setStatus(t('processing'));

        try {
            let result: { success: boolean; uri?: string; error?: string };
            const firstFile = selectedFiles[0];
            const targetOutputName = outputFilename || `output_${Date.now()}.pdf`;

            const progressCb = (cur: number, total: number) => {
                setStatus(`${t('processing')} (${cur}/${total})`);
            };

            switch (toolId) {
                case 'darkmode':
                    if (selectedFiles.length > 1) {
                        await executeBatchDarkMode();
                        return;
                    }
                    result = await (conversionMode === 'smart'
                        ? invertPdfSmart(firstFile.uri, targetOutputName, progressCb)
                        : invertPdfColors(
                              firstFile.uri,
                              targetOutputName,
                              conversionMode === 'raster',
                              progressCb
                          ));
                    break;

                case 'imagecompress': {
                    const imgResult = await compressImages(
                        selectedFiles.map((file) => file.uri),
                        imageFormat,
                        imageQuality,
                        imageMaxSize,
                        outputFilename || selectedFiles[0].name,
                        progressCb
                    );

                    if (imgResult.success && imgResult.images && imgResult.images.length > 0) {
                        setStatus(t('conversionComplete'));
                        const manifestUri = await writeImageManifest(imgResult.images);

                        await SettingsStorage.addToHistory({
                            filename:
                                imgResult.images.length === 1
                                    ? imgResult.images[0].filename
                                    : `${outputFilename || selectedFiles[0].name} (${imgResult.images.length})`,
                            date: Date.now(),
                            mode: conversionMode,
                            path: imgResult.images[0].uri,
                            tool: 'imagecompress',
                            size: imgResult.images.reduce((sum, image) => sum + (image.size || 0), 0),
                            fileType: 'image',
                            imagesManifestPath: manifestUri,
                            imageCount: imgResult.images.length,
                            format: imageFormat,
                            quality: imageQuality,
                        }).catch(console.error);

                        setTimeout(() => {
                            setIsProcessing(false);
                            router.push({
                                pathname: '/image-result' as any,
                                params: {
                                    manifestUri,
                                    format: imageFormat,
                                    quality: String(imageQuality),
                                    tool: 'imagecompress',
                                },
                            });
                        }, 100);
                    } else {
                        const errMsg = t(getCompressionErrorKey(imgResult.error || ''));
                        setStatus(t('error') + ': ' + errMsg);
                        Alert.alert(t('error'), errMsg);
                        setIsProcessing(false);
                    }
                    return;
                }

                case 'pdf2image': {
                    if (selectedPages.size === 0) {
                        Alert.alert(t('error'), t('selectPagesToConvert'));
                        setIsProcessing(false);
                        return;
                    }
                    const pagesToConvert = Array.from(selectedPages).sort((a, b) => a - b);
                    const imgResult = await convertPdfToImages(
                        firstFile.uri,
                        pagesToConvert,
                        imageFormat,
                        imageQuality,
                        outputFilename || firstFile.name,
                        progressCb,
                        imageDpi
                    );

                    if (imgResult.success && imgResult.images && imgResult.images.length > 0) {
                        setStatus(t('conversionComplete'));

                        const manifestUri = await writeImageManifest(imgResult.images);

                        await SettingsStorage.addToHistory({
                            filename:
                                imgResult.images.length === 1
                                    ? imgResult.images[0].filename
                                    : `${outputFilename || firstFile.name} (${imgResult.images.length})`,
                            date: Date.now(),
                            mode: conversionMode,
                            path: imgResult.images[0].uri,
                            tool: 'pdf2image',
                            fileType: 'image',
                            imagesManifestPath: manifestUri,
                            imageCount: imgResult.images.length,
                            format: imageFormat,
                            quality: imageQuality,
                        }).catch(console.error);

                        setTimeout(() => {
                            setIsProcessing(false);
                            router.push({
                                pathname: '/image-result' as any,
                                params: {
                                    manifestUri,
                                    format: imageFormat,
                                    quality: String(imageQuality),
                                },
                            });
                        }, 100);
                    } else {
                        const errMsg = imgResult.error || 'Image conversion failed';
                        setStatus(t('error') + ': ' + errMsg);
                        Alert.alert(t('error'), errMsg);
                        setIsProcessing(false);
                    }
                    return;
                }

                case 'unlock':
                    result = await unlockPdf(firstFile.uri, passwordInput, targetOutputName);
                    break;

                case 'protect':
                    if (!passwordInput) {
                        Alert.alert(t('error'), t('enterPassword'));
                        setIsProcessing(false);
                        return;
                    }
                    result = await protectPdf(firstFile.uri, passwordInput, targetOutputName);
                    break;

                case 'merge':
                    if (selectedFiles.length < 2) {
                        Alert.alert(t('error'), 'Please select at least 2 PDF files to merge');
                        setIsProcessing(false);
                        return;
                    }
                    const perFilePages = selectedFiles.map((f) => {
                        const meta = mergeMeta[getFileKey(f)];
                        if (!meta || meta.totalPages === 0) return undefined;
                        return Array.from(meta.selectedPages).sort((a, b) => a - b);
                    });
                    result = await mergePdfs(
                        selectedFiles.map((f) => f.uri),
                        targetOutputName,
                        progressCb,
                        perFilePages
                    );
                    break;

                case 'split': {
                    if (selectedPages.size === 0) {
                        Alert.alert(t('error'), t('selectPagesToConvert'));
                        setIsProcessing(false);
                        return;
                    }
                    const sortedPages = Array.from(selectedPages).sort((a, b) => a - b);
                    const rangeStr = sortedPages.join(',');
                    result = await splitPdf(firstFile.uri, rangeStr, targetOutputName);
                    break;
                }

                case 'rotate':
                    result = await rotatePdf(firstFile.uri, rotationAngle, targetOutputName);
                    break;

                default:
                    result = { success: false, error: 'Unknown tool' };
            }

            if (result.success && result.uri) {
                setStatus(t('conversionComplete'));

                SettingsStorage.addToHistory({
                    filename: targetOutputName,
                    date: Date.now(),
                    mode: conversionMode,
                    path: result.uri,
                    tool: toolId,
                    fileType: 'pdf',
                }).catch(console.error);

                setTimeout(() => {
                    setIsProcessing(false);
                    router.push({
                        pathname: '/result',
                        params: {
                            uri: result.uri,
                            filename: targetOutputName,
                        },
                    });
                }, 100);
            } else {
                const friendlyErr = formatToolError(result.error);
                setStatus(t('error') + ': ' + friendlyErr);
                Alert.alert(t('error'), friendlyErr);
                setIsProcessing(false);
            }
        } catch (e) {
            console.error(e);
            const msg = (e as any).message || 'Unexpected error';
            setStatus(t('error') + ': ' + msg);
            Alert.alert(t('error'), msg);
            setIsProcessing(false);
        }
    };

    const executeBatchDarkMode = async () => {
        const total = selectedFiles.length;
        let successCount = 0;
        let failedCount = 0;
        const suffix = await SettingsStorage.getSuffix();
        const results: any[] = [];

        for (let i = 0; i < total; i++) {
            const file = selectedFiles[i];
            setStatus(t('processingBatch', { current: i + 1, total }));
            try {
                const outName = file.name.replace(/\.pdf$/i, '') + suffix + '.pdf';
                const res = await (conversionMode === 'smart'
                    ? invertPdfSmart(file.uri, outName)
                    : invertPdfColors(file.uri, outName, conversionMode === 'raster'));
                if (res.success && res.uri) {
                    successCount++;
                    results.push({ filename: outName, uri: res.uri, success: true });
                    await SettingsStorage.addToHistory({
                        filename: outName,
                        date: Date.now(),
                        mode: conversionMode,
                        path: res.uri,
                        tool: 'darkmode',
                        fileType: 'pdf',
                    }).catch(console.error);
                } else {
                    failedCount++;
                    results.push({ filename: outName, success: false, error: res.error });
                }
            } catch (err) {
                failedCount++;
                results.push({ filename: file.name, success: false, error: (err as any).message });
            }
        }

        setTimeout(() => {
            setIsProcessing(false);
            router.push({
                pathname: '/batch-result',
                params: {
                    successCount: successCount.toString(),
                    failedCount: failedCount.toString(),
                    results: JSON.stringify(results),
                },
            });
        }, 100);
    };

    const handleBack = useCallback(() => {
        if (batchPreviewFile !== null) {
            setBatchPreviewFile(null);
            return;
        }
        if (previewModalPage !== null) {
            setPreviewModalPage(null);
            setPreviewModalFileUri(null);
            return;
        }
        if (isProcessing) {
            return;
        }
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    }, [batchPreviewFile, previewModalPage, isProcessing, router]);

    useAndroidBackHandler(
        useCallback(() => {
            handleBack();
            return true;
        }, [handleBack])
    );

    const firstFile = selectedFiles[0];

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <AppHeader
                title={t(tool.titleKey)}
                onBack={handleBack}
                backLabel={t('back')}
                backAccessibilityLabel={t('back')}
                rightSlot={
                    <View
                        style={[
                            styles.headerToolPill,
                            {
                                backgroundColor: theme.accentSoft,
                                borderColor: theme.accentBorder,
                            },
                        ]}
                    >
                        <Ionicons name={tool.icon} size={18} color={theme.accent} />
                    </View>
                }
            />

            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <ScrollView
                    contentContainerStyle={[
                        styles.scrollContent,
                        { paddingBottom: Math.max(insets.bottom, spacing.xxl) + spacing.lg },
                    ]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    <Text style={[styles.toolDescription, { color: theme.textSecondary }]}>
                        {t(tool.descKey)}
                    </Text>

                    {selectedFiles.length === 0 ? (
                        <Pressable
                            style={({ pressed }) => [
                                styles.emptyPickerCard,
                                {
                                    backgroundColor: pressed
                                        ? theme.surfacePressed
                                        : theme.surface,
                                    borderColor: theme.accentBorder,
                                },
                            ]}
                            onPress={() => pickDocument(false)}
                            accessibilityRole="button"
                        >
                            <View
                                style={[
                                    styles.emptyPickerIcon,
                                    {
                                        backgroundColor: theme.accentSoft,
                                        borderColor: theme.accentBorder,
                                    },
                                ]}
                            >
                                <Ionicons
                                    name="cloud-upload-outline"
                                    size={32}
                                    color={theme.accent}
                                />
                            </View>
                            <Text style={[styles.emptyPickerTitle, { color: theme.text }]}>
                                {toolId === 'imagecompress'
                                    ? t('selectImages')
                                    : toolId === 'merge'
                                      ? t('selectPdfMulti')
                                      : t('selectPdf')}
                            </Text>
                            <Text
                                style={[styles.emptyPickerSubtitle, { color: theme.textSecondary }]}
                            >
                                {toolId === 'imagecompress'
                                    ? t('selectImagesHint')
                                    : toolId === 'merge'
                                      ? '2つ以上のPDFを選択して結合'
                                      : 'タップして端末内のPDFファイルを選択'}
                            </Text>
                        </Pressable>
                    ) : (
                        <View style={styles.activeContentContainer} pointerEvents={isProcessing ? 'none' : 'auto'}>
                            {toolId === 'merge' ? (
                                <View style={styles.sectionStack}>
                                    <View style={styles.sectionHeaderRow}>
                                        <Text
                                            style={[styles.sectionKicker, { color: theme.textMuted }]}
                                        >
                                            結合するファイル ({selectedFiles.length}件)
                                        </Text>
                                        <Pressable
                                            style={({ pressed }) => [
                                                styles.addMoreButton,
                                                {
                                                    backgroundColor: pressed
                                                        ? theme.surfacePressed
                                                        : theme.accentSoft,
                                                    borderColor: theme.accentBorder,
                                                },
                                            ]}
                                            onPress={() => pickDocument(false)}
                                            accessibilityRole="button"
                                        >
                                            <Ionicons name="add" size={16} color={theme.accent} />
                                            <Text
                                                style={[
                                                    styles.addMoreText,
                                                    { color: theme.accent },
                                                ]}
                                            >
                                                追加
                                            </Text>
                                        </Pressable>
                                    </View>

                                    {selectedFiles.map((file, idx) => (
                                        <View
                                            key={getFileKey(file)}
                                            style={[
                                                styles.mergeItemCard,
                                                {
                                                    backgroundColor: theme.surface,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                        >
                                            <View style={styles.mergeItemTopRow}>
                                            <View
                                                style={[
                                                    styles.orderBadge,
                                                    { backgroundColor: theme.accent },
                                                ]}
                                            >
                                                <Text
                                                    style={[
                                                        styles.orderText,
                                                        { color: theme.accentOnColor },
                                                    ]}
                                                >
                                                    {idx + 1}
                                                </Text>
                                            </View>
                                            <View style={styles.mergeItemMeta}>
                                                <Text
                                                    style={[
                                                        styles.mergeItemName,
                                                        { color: theme.text },
                                                    ]}
                                                    numberOfLines={1}
                                                >
                                                    {file.name}
                                                </Text>
                                                {file.size != null && file.size > 0 && (
                                                    <Text
                                                        style={[
                                                            styles.mergeItemSize,
                                                            { color: theme.textMuted },
                                                        ]}
                                                    >
                                                        {(file.size / (1024 * 1024)).toFixed(2)} MB
                                                    </Text>
                                                )}
                                            </View>
                                            <View style={styles.orderActions}>
                                                <Pressable
                                                    onPress={() => moveFile(idx, 'up')}
                                                    disabled={idx === 0}
                                                    style={[
                                                        styles.smallIconBtn,
                                                        { backgroundColor: theme.surfaceElevated },
                                                        idx === 0 && { opacity: 0.3 },
                                                    ]}
                                                    accessibilityRole="button"
                                                >
                                                    <Ionicons
                                                        name="chevron-up"
                                                        size={16}
                                                        color={theme.text}
                                                    />
                                                </Pressable>
                                                <Pressable
                                                    onPress={() => moveFile(idx, 'down')}
                                                    disabled={idx === selectedFiles.length - 1}
                                                    style={[
                                                        styles.smallIconBtn,
                                                        { backgroundColor: theme.surfaceElevated },
                                                        idx === selectedFiles.length - 1 && {
                                                            opacity: 0.3,
                                                        },
                                                    ]}
                                                    accessibilityRole="button"
                                                >
                                                    <Ionicons
                                                        name="chevron-down"
                                                        size={16}
                                                        color={theme.text}
                                                    />
                                                </Pressable>
                                                <Pressable
                                                    onPress={() => removeFile(idx)}
                                                    style={[
                                                        styles.smallIconBtn,
                                                        { backgroundColor: theme.dangerSoft },
                                                    ]}
                                                    accessibilityRole="button"
                                                >
                                                    <Ionicons
                                                        name="close"
                                                        size={16}
                                                        color={theme.danger}
                                                    />
                                                </Pressable>
                                            </View>
                                            </View>
                                            {(() => {
                                                const fileKey = getFileKey(file);
                                                const meta = mergeMeta[fileKey];
                                                if (!meta) return null;
                                                return (
                                                    <View
                                                        style={[
                                                            styles.mergePagesSection,
                                                            { borderTopColor: theme.border },
                                                        ]}
                                                    >
                                                        <View style={styles.mergePagesHeader}>
                                                            <Text
                                                                style={[
                                                                    styles.mergePagesCount,
                                                                    { color: theme.textSecondary },
                                                                ]}
                                                            >
                                                                {meta.loading
                                                                    ? 'ページを読み込み中...'
                                                                    : `全 ${meta.totalPages} ページ中 ${meta.selectedPages.size} ページ選択中`}
                                                            </Text>
                                                            <Pressable
                                                                onPress={() => toggleMergeExpand(fileKey)}
                                                                style={[
                                                                    styles.mergeToggleBtn,
                                                                    {
                                                                        backgroundColor: theme.surfaceElevated,
                                                                        borderColor: theme.border,
                                                                    },
                                                                ]}
                                                                accessibilityRole="button"
                                                            >
                                                                <Text
                                                                    style={[
                                                                        styles.mergeToggleText,
                                                                        { color: theme.accent },
                                                                    ]}
                                                                >
                                                                    {meta.expanded ? '閉じる' : 'ページ選択'}
                                                                </Text>
                                                            </Pressable>
                                                        </View>
                                                        {meta.expanded && !meta.loading && meta.totalPages > 0 && (
                                                            <>
                                                                <View style={styles.splitControlsRow}>
                                                                    <Pressable
                                                                        style={[
                                                                            styles.quickSelectBtn,
                                                                            {
                                                                                backgroundColor: theme.surfaceElevated,
                                                                                borderColor: theme.border,
                                                                            },
                                                                        ]}
                                                                        onPress={() => setAllMergePages(fileKey, true)}
                                                                        accessibilityRole="button"
                                                                    >
                                                                        <Text style={[styles.quickSelectText, { color: theme.text }]}>
                                                                            すべて選択
                                                                        </Text>
                                                                    </Pressable>
                                                                    <Pressable
                                                                        style={[
                                                                            styles.quickSelectBtn,
                                                                            {
                                                                                backgroundColor: theme.surfaceElevated,
                                                                                borderColor: theme.border,
                                                                            },
                                                                        ]}
                                                                        onPress={() => setAllMergePages(fileKey, false)}
                                                                        accessibilityRole="button"
                                                                    >
                                                                        <Text style={[styles.quickSelectText, { color: theme.text }]}>
                                                                            選択解除
                                                                        </Text>
                                                                    </Pressable>
                                                                </View>
                                                                <View style={styles.mergePageGrid}>
                                                                    {Array.from({ length: meta.totalPages }).map((_, pIdx) => {
                                                                        const pageNum = pIdx + 1;
                                                                        const isSel = meta.selectedPages.has(pageNum);
                                                                        const tUri = meta.thumbnails[pIdx];
                                                                        return (
                                                                            <Pressable
                                                                                key={`${file.uri}_p_${pageNum}`}
                                                                                style={[
                                                                                    styles.mergePageTile,
                                                                                    {
                                                                                        backgroundColor: theme.surfaceElevated,
                                                                                        borderColor: isSel
                                                                                            ? theme.accent
                                                                                            : theme.border,
                                                                                    },
                                                                                ]}
                                                                                onPress={() =>
                                                                                    toggleMergePageSelection(fileKey, pageNum)
                                                                                }
                                                                                accessibilityRole="button"
                                                                            >
                                                                                {tUri ? (
                                                                                    <Image
                                                                                        source={{ uri: tUri }}
                                                                                        style={styles.pageThumbnail}
                                                                                        resizeMode="cover"
                                                                                    />
                                                                                ) : (
                                                                                    <View style={styles.pagePlaceholder}>
                                                                                        <Ionicons
                                                                                            name="document-outline"
                                                                                            size={22}
                                                                                            color={theme.textMuted}
                                                                                        />
                                                                                    </View>
                                                                                )}
                                                                                <Pressable
                                                                                    style={styles.previewExpandBadge}
                                                                                    onPress={() =>
                                                                                        openPagePreview(pageNum, fileKey, file.uri)
                                                                                    }
                                                                                    hitSlop={6}
                                                                                    accessibilityRole="button"
                                                                                >
                                                                                    <Ionicons
                                                                                        name="expand-outline"
                                                                                        size={11}
                                                                                        color="#FFFFFF"
                                                                                    />
                                                                                </Pressable>
                                                                                <View style={styles.pageNumberBadge}>
                                                                                    <Text style={styles.pageNumberText}>
                                                                                        {pageNum}
                                                                                    </Text>
                                                                                </View>
                                                                                {isSel && (
                                                                                    <View
                                                                                        style={[
                                                                                            styles.checkedBadge,
                                                                                            { backgroundColor: theme.accent },
                                                                                        ]}
                                                                                    >
                                                                                        <Ionicons
                                                                                            name="checkmark"
                                                                                            size={12}
                                                                                            color={theme.accentOnColor}
                                                                                        />
                                                                                    </View>
                                                                                )}
                                                                            </Pressable>
                                                                        );
                                                                    })}
                                                                </View>
                                                            </>
                                                        )}
                                                    </View>
                                                );
                                            })()}
                                        </View>
                                    ))}
                                </View>
                            ) : toolId === 'split' || toolId === 'pdf2image' ? (
                                <View style={styles.sectionStack}>
                                    <View
                                        style={[
                                            styles.fileHeaderBanner,
                                            {
                                                backgroundColor: theme.surface,
                                                borderColor: theme.border,
                                            },
                                        ]}
                                    >
                                        <View style={styles.flex}>
                                            <Text
                                                style={[
                                                    styles.bannerFileName,
                                                    { color: theme.text },
                                                ]}
                                                numberOfLines={1}
                                            >
                                                {firstFile.name}
                                            </Text>
                                            <Text
                                                style={[
                                                    styles.bannerMeta,
                                                    { color: theme.textSecondary },
                                                ]}
                                            >
                                                全 {totalPages} ページ中 {selectedPages.size}{' '}
                                                ページ選択中
                                            </Text>
                                        </View>
                                        <Pressable
                                            style={({ pressed }) => [
                                                styles.changeFileSmallBtn,
                                                {
                                                    backgroundColor: pressed
                                                        ? theme.surfacePressed
                                                        : theme.surfaceElevated,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                            onPress={() => pickDocument(true)}
                                            accessibilityRole="button"
                                        >
                                            <Text
                                                style={[
                                                    styles.changeFileSmallText,
                                                    { color: theme.text },
                                                ]}
                                            >
                                                {t('changeFile')}
                                            </Text>
                                        </Pressable>
                                    </View>

                                    <View style={styles.splitControlsRow}>
                                        <Pressable
                                            style={({ pressed }) => [
                                                styles.quickSelectBtn,
                                                {
                                                    backgroundColor: pressed
                                                        ? theme.surfacePressed
                                                        : theme.surface,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                            onPress={selectAllPages}
                                            accessibilityRole="button"
                                        >
                                            <Ionicons
                                                name="checkbox-outline"
                                                size={16}
                                                color={theme.accent}
                                            />
                                            <Text
                                                style={[
                                                    styles.quickSelectText,
                                                    { color: theme.text },
                                                ]}
                                            >
                                                すべて選択
                                            </Text>
                                        </Pressable>
                                        <Pressable
                                            style={({ pressed }) => [
                                                styles.quickSelectBtn,
                                                {
                                                    backgroundColor: pressed
                                                        ? theme.surfacePressed
                                                        : theme.surface,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                            onPress={deselectAllPages}
                                            accessibilityRole="button"
                                        >
                                            <Ionicons
                                                name="square-outline"
                                                size={16}
                                                color={theme.textMuted}
                                            />
                                            <Text
                                                style={[
                                                    styles.quickSelectText,
                                                    { color: theme.text },
                                                ]}
                                            >
                                                選択解除
                                            </Text>
                                        </Pressable>
                                    </View>

                                    {isLoadingPages ? (
                                        <View style={styles.pageLoadingBox}>
                                            <ActivityIndicator size="small" color={theme.accent} />
                                            <Text
                                                style={[
                                                    styles.pageLoadingText,
                                                    { color: theme.textSecondary },
                                                ]}
                                            >
                                                ページを読み込み中...
                                            </Text>
                                        </View>
                                    ) : (
                                        <View style={styles.pageGrid}>
                                            {Array.from({ length: totalPages }).map((_, idx) => {
                                                const pageNum = idx + 1;
                                                const isSelected = selectedPages.has(pageNum);
                                                const thumbUri = thumbnails[idx];

                                                return (
                                                    <Pressable
                                                        key={pageNum}
                                                        style={[
                                                            styles.pageGridItem,
                                                            {
                                                                backgroundColor: theme.surface,
                                                                borderColor: isSelected
                                                                    ? theme.accent
                                                                    : theme.border,
                                                            },
                                                        ]}
                                                        onPress={() => togglePageSelection(pageNum)}
                                                        accessibilityRole="button"
                                                    >
                                                        {thumbUri ? (
                                                            <Image
                                                                source={{ uri: thumbUri }}
                                                                style={styles.pageThumbnail}
                                                                resizeMode="cover"
                                                            />
                                                        ) : (
                                                            <View style={styles.pagePlaceholder}>
                                                                <Ionicons
                                                                    name="document-outline"
                                                                    size={28}
                                                                    color={
                                                                        isSelected
                                                                            ? theme.accent
                                                                            : theme.textMuted
                                                                    }
                                                                />
                                                            </View>
                                                        )}
                                                        <Pressable
                                                            style={styles.previewExpandBadge}
                                                            onPress={() => openPagePreview(pageNum)}
                                                            hitSlop={6}
                                                            accessibilityRole="button"
                                                        >
                                                            <Ionicons
                                                                name="expand-outline"
                                                                size={12}
                                                                color="#FFFFFF"
                                                            />
                                                        </Pressable>
                                                        <View style={styles.pageNumberBadge}>
                                                            <Text style={styles.pageNumberText}>
                                                                {pageNum}
                                                            </Text>
                                                        </View>
                                                        {isSelected && (
                                                            <View
                                                                style={[
                                                                    styles.checkedBadge,
                                                                    {
                                                                        backgroundColor:
                                                                            theme.accent,
                                                                    },
                                                                ]}
                                                            >
                                                                <Ionicons
                                                                    name="checkmark"
                                                                    size={13}
                                                                    color={theme.accentOnColor}
                                                                />
                                                            </View>
                                                        )}
                                                    </Pressable>
                                                );
                                            })}
                                        </View>
                                    )}

                                    {toolId === 'pdf2image' && (
                                        <>
                                            <View style={styles.optionBlock}>
                                                <Text
                                                    style={[
                                                        styles.optionHeading,
                                                        { color: theme.textMuted },
                                                    ]}
                                                >
                                                    {t('imageFormatLabel')}
                                                </Text>
                                                <View
                                                    style={[
                                                        styles.segmentedControl,
                                                        {
                                                            backgroundColor: theme.surface,
                                                            borderColor: theme.border,
                                                        },
                                                    ]}
                                                >
                                                    {(
                                                        ['jpeg', 'png', 'webp'] as ImageExportFormat[]
                                                    ).map((fmt) => {
                                                        const active = imageFormat === fmt;
                                                        return (
                                                            <Pressable
                                                                key={fmt}
                                                                style={[
                                                                    styles.segmentItem,
                                                                    active && {
                                                                        backgroundColor:
                                                                            theme.accent,
                                                                    },
                                                                ]}
                                                                onPress={() => setImageFormat(fmt)}
                                                                accessibilityRole="button"
                                                            >
                                                                <Text
                                                                    style={[
                                                                        styles.segmentText,
                                                                        {
                                                                            color: active
                                                                                ? theme.accentOnColor
                                                                                : theme.textSecondary,
                                                                            fontWeight: active
                                                                                ? '700'
                                                                                : '600',
                                                                        },
                                                                    ]}
                                                                >
                                                                    {fmt.toUpperCase()}
                                                                </Text>
                                                            </Pressable>
                                                        );
                                                    })}
                                                </View>
                                                <Text
                                                    style={[
                                                        styles.fieldHint,
                                                        { color: theme.textMuted },
                                                    ]}
                                                >
                                                    {imageFormat === 'jpeg'
                                                        ? t('imageFormatJpegHint')
                                                        : imageFormat === 'png'
                                                          ? t('imageFormatPngHint')
                                                          : t('imageFormatWebpHint')}
                                                </Text>
                                            </View>

                                            <View style={styles.optionBlock}>
                                                <View style={styles.qualityHeaderRow}>
                                                    <Text
                                                        style={[
                                                            styles.optionHeading,
                                                            {
                                                                color: theme.textMuted,
                                                                marginBottom: 0,
                                                            },
                                                        ]}
                                                    >
                                                        {t('imageResolutionLabel')}
                                                    </Text>
                                                    <View
                                                        style={[
                                                            styles.valuePill,
                                                            {
                                                                backgroundColor: theme.accentSoft,
                                                                borderColor: theme.accentBorder,
                                                            },
                                                        ]}
                                                    >
                                                        <Text
                                                            style={[
                                                                styles.valuePillText,
                                                                { color: theme.accent },
                                                            ]}
                                                        >
                                                            {imageDpi} DPI
                                                        </Text>
                                                    </View>
                                                </View>
                                                <View
                                                    style={[
                                                        styles.segmentedControl,
                                                        {
                                                            backgroundColor: theme.surface,
                                                            borderColor: theme.border,
                                                        },
                                                    ]}
                                                >
                                                    {[
                                                        {
                                                            label: `${t('dpiLow')}\n100`,
                                                            value: 100 as ImageExportDpi,
                                                        },
                                                        {
                                                            label: `${t('dpiStandard')}\n150`,
                                                            value: 150 as ImageExportDpi,
                                                        },
                                                        {
                                                            label: `${t('dpiHigh')}\n200`,
                                                            value: 200 as ImageExportDpi,
                                                        },
                                                        {
                                                            label: `${t('dpiPrint')}\n300`,
                                                            value: 300 as ImageExportDpi,
                                                        },
                                                    ].map((preset) => {
                                                        const active = imageDpi === preset.value;
                                                        return (
                                                            <Pressable
                                                                key={preset.value}
                                                                style={[
                                                                    styles.segmentItem,
                                                                    active && {
                                                                        backgroundColor:
                                                                            theme.accent,
                                                                    },
                                                                ]}
                                                                onPress={() =>
                                                                    setImageDpi(preset.value)
                                                                }
                                                                accessibilityRole="button"
                                                            >
                                                                <Text
                                                                    style={[
                                                                        styles.presetText,
                                                                        {
                                                                            textAlign: 'center',
                                                                            color: active
                                                                                ? theme.accentOnColor
                                                                                : theme.textSecondary,
                                                                            fontWeight: active
                                                                                ? '700'
                                                                                : '600',
                                                                        },
                                                                    ]}
                                                                >
                                                                    {preset.label}
                                                                </Text>
                                                            </Pressable>
                                                        );
                                                    })}
                                                </View>
                                                <Text
                                                    style={[
                                                        styles.fieldHint,
                                                        { color: theme.textMuted },
                                                    ]}
                                                >
                                                    {imageDpi === 100
                                                        ? t('dpiHint100')
                                                        : imageDpi === 150
                                                          ? t('dpiHint150')
                                                          : imageDpi === 200
                                                            ? t('dpiHint200')
                                                            : t('dpiHint300')}
                                                </Text>
                                            </View>

                                            <View style={styles.optionBlock}>
                                                <View style={styles.qualityHeaderRow}>
                                                    <Text
                                                        style={[
                                                            styles.optionHeading,
                                                            {
                                                                color: theme.textMuted,
                                                                marginBottom: 0,
                                                            },
                                                        ]}
                                                    >
                                                        {t('imageQualityLabel')}
                                                    </Text>
                                                    {imageFormat !== 'png' && (
                                                        <View
                                                            style={[
                                                                styles.valuePill,
                                                                {
                                                                    backgroundColor:
                                                                        theme.accentSoft,
                                                                    borderColor: theme.accentBorder,
                                                                },
                                                            ]}
                                                        >
                                                            <Text
                                                                style={[
                                                                    styles.valuePillText,
                                                                    { color: theme.accent },
                                                                ]}
                                                            >
                                                                {imageQuality}%
                                                            </Text>
                                                        </View>
                                                    )}
                                                </View>

                                                {imageFormat === 'png' ? (
                                                    <View
                                                        style={[
                                                            styles.losslessInfoBox,
                                                            {
                                                                backgroundColor: theme.surface,
                                                                borderColor: theme.border,
                                                            },
                                                        ]}
                                                    >
                                                        <Ionicons
                                                            name="information-circle-outline"
                                                            size={18}
                                                            color={theme.accent}
                                                        />
                                                        <Text
                                                            style={[
                                                                styles.losslessInfoText,
                                                                { color: theme.textSecondary },
                                                            ]}
                                                        >
                                                            {t('pngLosslessNote')}
                                                        </Text>
                                                    </View>
                                                ) : (
                                                    <View style={styles.qualityPanel}>
                                                        <View
                                                            style={[
                                                                styles.segmentedControl,
                                                                {
                                                                    backgroundColor: theme.surface,
                                                                    borderColor: theme.border,
                                                                },
                                                            ]}
                                                        >
                                                            {[
                                                                {
                                                                    label: `${t('qualityLow')}\n50%`,
                                                                    value: 50,
                                                                },
                                                                {
                                                                    label: `${t('qualityMedium')}\n75%`,
                                                                    value: 75,
                                                                },
                                                                {
                                                                    label: `${t('qualityHigh')}\n90%`,
                                                                    value: 90,
                                                                },
                                                                {
                                                                    label: `${t('qualityMax')}\n100%`,
                                                                    value: 100,
                                                                },
                                                            ].map((preset) => {
                                                                const active =
                                                                    imageQuality === preset.value;
                                                                return (
                                                                    <Pressable
                                                                        key={preset.value}
                                                                        style={[
                                                                            styles.segmentItem,
                                                                            active && {
                                                                                backgroundColor:
                                                                                    theme.accent,
                                                                            },
                                                                        ]}
                                                                        onPress={() =>
                                                                            setImageQuality(
                                                                                preset.value
                                                                            )
                                                                        }
                                                                        accessibilityRole="button"
                                                                    >
                                                                        <Text
                                                                            style={[
                                                                                styles.presetText,
                                                                                {
                                                                                    textAlign:
                                                                                        'center',
                                                                                    color: active
                                                                                        ? theme.accentOnColor
                                                                                        : theme.textSecondary,
                                                                                    fontWeight:
                                                                                        active
                                                                                            ? '700'
                                                                                            : '600',
                                                                                },
                                                                            ]}
                                                                        >
                                                                            {preset.label}
                                                                        </Text>
                                                                    </Pressable>
                                                                );
                                                            })}
                                                        </View>

                                                        <View
                                                            style={[
                                                                styles.qualityStepperRow,
                                                                {
                                                                    backgroundColor: theme.surface,
                                                                    borderColor: theme.border,
                                                                },
                                                            ]}
                                                        >
                                                            <Pressable
                                                                style={[
                                                                    styles.stepperBtn,
                                                                    {
                                                                        backgroundColor:
                                                                            theme.surfaceElevated,
                                                                    },
                                                                    imageQuality <= 10 && {
                                                                        opacity: 0.35,
                                                                    },
                                                                ]}
                                                                onPress={() => adjustQuality(-5)}
                                                                disabled={imageQuality <= 10}
                                                                accessibilityRole="button"
                                                            >
                                                                <Ionicons
                                                                    name="remove"
                                                                    size={18}
                                                                    color={theme.text}
                                                                />
                                                            </Pressable>
                                                            <View
                                                                style={[
                                                                    styles.qualityBarTrack,
                                                                    {
                                                                        backgroundColor:
                                                                            theme.surfaceElevated,
                                                                    },
                                                                ]}
                                                            >
                                                                <View
                                                                    style={[
                                                                        styles.qualityBarFill,
                                                                        {
                                                                            width: `${imageQuality}%`,
                                                                            backgroundColor:
                                                                                theme.accent,
                                                                        },
                                                                    ]}
                                                                />
                                                            </View>
                                                            <Pressable
                                                                style={[
                                                                    styles.stepperBtn,
                                                                    {
                                                                        backgroundColor:
                                                                            theme.surfaceElevated,
                                                                    },
                                                                    imageQuality >= 100 && {
                                                                        opacity: 0.35,
                                                                    },
                                                                ]}
                                                                onPress={() => adjustQuality(5)}
                                                                disabled={imageQuality >= 100}
                                                                accessibilityRole="button"
                                                            >
                                                                <Ionicons
                                                                    name="add"
                                                                    size={18}
                                                                    color={theme.text}
                                                                />
                                                            </Pressable>
                                                        </View>
                                                    </View>
                                                )}
                                            </View>
                                        </>
                                    )}
                                </View>
                            ) : toolId === 'imagecompress' ? (
                                <View style={styles.sectionStack}>
                                    <View
                                        style={[
                                            styles.fileHeaderBanner,
                                            {
                                                backgroundColor: theme.surface,
                                                borderColor: theme.border,
                                            },
                                        ]}
                                    >
                                        <View style={styles.flex}>
                                            <Text
                                                style={[styles.bannerFileName, { color: theme.text }]}
                                                numberOfLines={1}
                                            >
                                                {selectedFiles.length > 1
                                                    ? t('filesSelected', { count: selectedFiles.length })
                                                    : firstFile.name}
                                            </Text>
                                        </View>
                                        <Pressable
                                            style={({ pressed }) => [
                                                styles.changeFileSmallBtn,
                                                {
                                                    backgroundColor: pressed
                                                        ? theme.surfacePressed
                                                        : theme.surfaceElevated,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                            onPress={() => pickDocument(false)}
                                            accessibilityRole="button"
                                        >
                                            <Text
                                                style={[
                                                    styles.changeFileSmallText,
                                                    { color: theme.text },
                                                ]}
                                            >
                                                {t('addMoreImages')}
                                            </Text>
                                        </Pressable>
                                    </View>

                                    <Text style={[styles.fieldHint, { color: theme.textMuted }]}>
                                        {t('compressionHint')}
                                    </Text>
                                    <View style={styles.optionBlock}>
                                        {selectedFiles.map((file, idx) => (
                                            <View
                                                key={`${file.uri}-${idx}`}
                                                style={[
                                                    styles.mergeItemCard,
                                                    {
                                                        backgroundColor: theme.surface,
                                                        borderColor: theme.border,
                                                    },
                                                ]}
                                            >
                                                <View style={styles.mergeItemTopRow}>
                                                    <View
                                                        style={[
                                                            styles.orderBadge,
                                                            { backgroundColor: theme.accentSoft },
                                                        ]}
                                                    >
                                                        <Text
                                                            style={[
                                                                styles.orderText,
                                                                { color: theme.accent },
                                                            ]}
                                                        >
                                                            {idx + 1}
                                                        </Text>
                                                    </View>
                                                    <View style={styles.mergeItemMeta}>
                                                        <Text
                                                            style={[
                                                                styles.mergeItemName,
                                                                { color: theme.text },
                                                            ]}
                                                            numberOfLines={1}
                                                        >
                                                            {file.name}
                                                        </Text>
                                                        {!!file.size && (
                                                            <Text
                                                                style={[
                                                                    styles.mergeItemSize,
                                                                    { color: theme.textMuted },
                                                                ]}
                                                            >
                                                                {`${(file.size / (1024 * 1024)).toFixed(2)} MB`}
                                                            </Text>
                                                        )}
                                                    </View>
                                                    <Pressable
                                                        onPress={() => removeFile(idx)}
                                                        disabled={isProcessing}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={t('deleteItem') + ' ' + file.name}
                                                        hitSlop={8}
                                                        style={[styles.smallIconBtn, { backgroundColor: theme.surfaceElevated }]}
                                                    >
                                                        <Ionicons name="close" size={18} color={theme.textMuted} />
                                                    </Pressable>
                                                </View>
                                            </View>
                                        ))}
                                    </View>

                                    {/* Output format - same control as PDF to Image */}
                                    <View style={styles.optionBlock}>
                                        <Text
                                            style={[styles.optionHeading, { color: theme.textMuted }]}
                                        >
                                            {t('imageFormatLabel')}
                                        </Text>
                                        <View
                                            style={[
                                                styles.segmentedControl,
                                                {
                                                    backgroundColor: theme.surface,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                        >
                                            {(['jpeg', 'png', 'webp'] as ImageExportFormat[]).map(
                                                (fmt) => {
                                                    const active = imageFormat === fmt;
                                                    return (
                                                        <Pressable
                                                            key={fmt}
                                                            style={[
                                                                styles.segmentItem,
                                                                active && {
                                                                    backgroundColor: theme.accent,
                                                                },
                                                            ]}
                                                            onPress={() => setImageFormat(fmt)}
                                                            accessibilityRole="button"
                                                        >
                                                            <Text
                                                                style={[
                                                                    styles.segmentText,
                                                                    {
                                                                        color: active
                                                                            ? theme.accentOnColor
                                                                            : theme.textSecondary,
                                                                        fontWeight: active ? '700' : '600',
                                                                    },
                                                                ]}
                                                            >
                                                                {fmt.toUpperCase()}
                                                            </Text>
                                                        </Pressable>
                                                    );
                                                }
                                            )}
                                        </View>
                                        <Text
                                            style={[styles.fieldHint, { color: theme.textMuted }]}
                                        >
                                            {imageFormat === 'jpeg'
                                                ? t('imageFormatJpegHint')
                                                : imageFormat === 'png'
                                                  ? t('imageFormatPngHint')
                                                  : t('imageFormatWebpHint')}
                                        </Text>
                                    </View>

                                    {/* Max resolution */}
                                    <View style={styles.optionBlock}>
                                        <View style={styles.qualityHeaderRow}>
                                            <Text
                                                style={[
                                                    styles.optionHeading,
                                                    { color: theme.textMuted, marginBottom: 0 },
                                                ]}
                                            >
                                                {t('imageMaxSizeLabel')}
                                            </Text>
                                            <View
                                                style={[
                                                    styles.valuePill,
                                                    {
                                                        backgroundColor: theme.accentSoft,
                                                        borderColor: theme.accentBorder,
                                                    },
                                                ]}
                                            >
                                                <Text
                                                    style={[
                                                        styles.valuePillText,
                                                        { color: theme.accent },
                                                    ]}
                                                >
                                                    {imageMaxSize === 0
                                                        ? t('maxSizeOriginal')
                                                        : `${imageMaxSize} px`}
                                                </Text>
                                            </View>
                                        </View>
                                        <View
                                            style={[
                                                styles.segmentedControl,
                                                {
                                                    backgroundColor: theme.surface,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                        >
                                            {([0, 500, 1000, 2000] as ImageMaxSize[]).map((size) => {
                                                const active = imageMaxSize === size;
                                                return (
                                                    <Pressable
                                                        key={size}
                                                        style={[
                                                            styles.segmentItem,
                                                            active && {
                                                                backgroundColor: theme.accent,
                                                            },
                                                        ]}
                                                        onPress={() => setImageMaxSize(size)}
                                                        accessibilityRole="button"
                                                    >
                                                        <Text
                                                            style={[
                                                                styles.presetText,
                                                                {
                                                                    textAlign: 'center',
                                                                    color: active
                                                                        ? theme.accentOnColor
                                                                        : theme.textSecondary,
                                                                    fontWeight: active ? '700' : '600',
                                                                },
                                                            ]}
                                                        >
                                                            {size === 0
                                                                ? t('maxSizeOriginal')
                                                                : `${size}`}
                                                        </Text>
                                                    </Pressable>
                                                );
                                            })}
                                        </View>
                                        <Text
                                            style={[styles.fieldHint, { color: theme.textMuted }]}
                                        >
                                            {imageMaxSize === 0
                                                ? t('maxSizeOriginalHint')
                                                : t('maxSizeHint', { size: `${imageMaxSize} px` })}
                                        </Text>
                                    </View>

                                    {/* Quality - same control as PDF to Image */}
                                    <View style={styles.optionBlock}>
                                        <View style={styles.qualityHeaderRow}>
                                            <Text
                                                style={[
                                                    styles.optionHeading,
                                                    { color: theme.textMuted, marginBottom: 0 },
                                                ]}
                                            >
                                                {t('imageQualityLabel')}
                                            </Text>
                                            {imageFormat !== 'png' && (
                                                <View
                                                    style={[
                                                        styles.valuePill,
                                                        {
                                                            backgroundColor: theme.accentSoft,
                                                            borderColor: theme.accentBorder,
                                                        },
                                                    ]}
                                                >
                                                    <Text
                                                        style={[
                                                            styles.valuePillText,
                                                            { color: theme.accent },
                                                        ]}
                                                    >
                                                        {imageQuality}%
                                                    </Text>
                                                </View>
                                            )}
                                        </View>
                                        {imageFormat === 'png' ? (
                                            <View
                                                style={[
                                                    styles.losslessInfoBox,
                                                    {
                                                        backgroundColor: theme.surface,
                                                        borderColor: theme.border,
                                                    },
                                                ]}
                                            >
                                                <Ionicons
                                                    name="information-circle-outline"
                                                    size={18}
                                                    color={theme.accent}
                                                />
                                                <Text
                                                    style={[
                                                        styles.losslessInfoText,
                                                        { color: theme.textSecondary },
                                                    ]}
                                                >
                                                    {t('pngLosslessNote')}
                                                </Text>
                                            </View>
                                        ) : (
                                            <View style={styles.qualityPanel}>
                                                <View
                                                    style={[
                                                        styles.segmentedControl,
                                                        {
                                                            backgroundColor: theme.surface,
                                                            borderColor: theme.border,
                                                        },
                                                    ]}
                                                >
                                                    {[
                                                        { label: `${t('qualityLow')}\n50%`, value: 50 },
                                                        { label: `${t('qualityMedium')}\n75%`, value: 75 },
                                                        { label: `${t('qualityHigh')}\n90%`, value: 90 },
                                                        { label: `${t('qualityMax')}\n100%`, value: 100 },
                                                    ].map((preset) => {
                                                        const active = imageQuality === preset.value;
                                                        return (
                                                            <Pressable
                                                                key={preset.value}
                                                                style={[
                                                                    styles.segmentItem,
                                                                    active && {
                                                                        backgroundColor: theme.accent,
                                                                    },
                                                                ]}
                                                                onPress={() => setImageQuality(preset.value)}
                                                                accessibilityRole="button"
                                                            >
                                                                <Text
                                                                    style={[
                                                                        styles.presetText,
                                                                        {
                                                                            textAlign: 'center',
                                                                            color: active
                                                                                ? theme.accentOnColor
                                                                                : theme.textSecondary,
                                                                            fontWeight: active ? '700' : '600',
                                                                        },
                                                                    ]}
                                                                >
                                                                    {preset.label}
                                                                </Text>
                                                            </Pressable>
                                                        );
                                                    })}
                                                </View>
                                                <View
                                                    style={[
                                                        styles.qualityStepperRow,
                                                        {
                                                            backgroundColor: theme.surface,
                                                            borderColor: theme.border,
                                                        },
                                                    ]}
                                                >
                                                    <Pressable
                                                        style={[
                                                            styles.stepperBtn,
                                                            { backgroundColor: theme.surfaceElevated },
                                                            imageQuality <= 10 && { opacity: 0.35 },
                                                        ]}
                                                        onPress={() => adjustQuality(-5)}
                                                        disabled={imageQuality <= 10}
                                                        accessibilityRole="button"
                                                    >
                                                        <Ionicons name="remove" size={18} color={theme.text} />
                                                    </Pressable>
                                                    <View
                                                        style={[
                                                            styles.qualityBarTrack,
                                                            { backgroundColor: theme.surfaceElevated },
                                                        ]}
                                                    >
                                                        <View
                                                            style={[
                                                                styles.qualityBarFill,
                                                                {
                                                                    width: `${imageQuality}%`,
                                                                    backgroundColor: theme.accent,
                                                                },
                                                            ]}
                                                        />
                                                    </View>
                                                    <Pressable
                                                        style={[
                                                            styles.stepperBtn,
                                                            { backgroundColor: theme.surfaceElevated },
                                                            imageQuality >= 100 && { opacity: 0.35 },
                                                        ]}
                                                        onPress={() => adjustQuality(5)}
                                                        disabled={imageQuality >= 100}
                                                        accessibilityRole="button"
                                                    >
                                                        <Ionicons name="add" size={18} color={theme.text} />
                                                    </Pressable>
                                                </View>
                                            </View>
                                        )}
                                    </View>
                                </View>
                            ) : (
                                <View style={styles.sectionStack}>
                                    <View
                                        style={[
                                            styles.fileHeaderBanner,
                                            {
                                                backgroundColor: theme.surface,
                                                borderColor: theme.border,
                                            },
                                        ]}
                                    >
                                        <View style={styles.flex}>
                                            <Text
                                                style={[
                                                    styles.bannerFileName,
                                                    { color: theme.text },
                                                ]}
                                                numberOfLines={1}
                                            >
                                                {selectedFiles.length > 1
                                                    ? t('filesSelected', {
                                                          count: selectedFiles.length,
                                                      })
                                                    : firstFile.name}
                                            </Text>
                                            {selectedFiles.length === 1 &&
                                                firstFile.size != null &&
                                                firstFile.size > 0 && (
                                                    <Text
                                                        style={[
                                                            styles.bannerMeta,
                                                            { color: theme.textMuted },
                                                        ]}
                                                    >
                                                        {(firstFile.size / (1024 * 1024)).toFixed(
                                                            2
                                                        )}{' '}
                                                        MB
                                                    </Text>
                                                )}
                                        </View>
                                        <Pressable
                                            style={({ pressed }) => [
                                                styles.changeFileSmallBtn,
                                                {
                                                    backgroundColor: pressed
                                                        ? theme.surfacePressed
                                                        : theme.surfaceElevated,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                            onPress={() => pickDocument(false)}
                                            accessibilityRole="button"
                                        >
                                            <Text
                                                style={[
                                                    styles.changeFileSmallText,
                                                    { color: theme.text },
                                                ]}
                                            >
                                                {t('changeFile')}
                                            </Text>
                                        </Pressable>
                                    </View>

                                    {toolId === 'darkmode' && selectedFiles.length > 1 ? (
                                        <View style={styles.batchListSection}>
                                            <View style={styles.sectionHeaderRow}>
                                                <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                                                    {t('filesSelected', { count: selectedFiles.length })}
                                                </Text>
                                                <Pressable
                                                    style={({ pressed }) => [
                                                        styles.addMoreButton,
                                                        {
                                                            backgroundColor: pressed
                                                                ? theme.surfacePressed
                                                                : theme.accentSoft,
                                                            borderColor: theme.accentBorder,
                                                        },
                                                    ]}
                                                    onPress={() => pickDocument(false)}
                                                    accessibilityRole="button"
                                                >
                                                    <Ionicons name="add" size={16} color={theme.accent} />
                                                    <Text style={[styles.addMoreText, { color: theme.accent }]}>
                                                        追加
                                                    </Text>
                                                </Pressable>
                                            </View>
                                            {selectedFiles.map((file, idx) => (
                                                <View
                                                    key={`${file.uri}-${idx}`}
                                                    style={[
                                                        styles.batchFileCard,
                                                        {
                                                            backgroundColor: theme.surface,
                                                            borderColor: theme.border,
                                                        },
                                                    ]}
                                                >
                                                    <Pressable
                                                        style={styles.batchFileMain}
                                                        onPress={() => setBatchPreviewFile(file)}
                                                        accessibilityRole="button"
                                                    >
                                                        <View
                                                            style={[
                                                                styles.batchFileIcon,
                                                                { backgroundColor: theme.accentSoft },
                                                            ]}
                                                        >
                                                            <Ionicons
                                                                name="document-text-outline"
                                                                size={18}
                                                                color={theme.accent}
                                                            />
                                                        </View>
                                                        <View style={styles.flex}>
                                                            <Text
                                                                style={[styles.mergeItemName, { color: theme.text }]}
                                                                numberOfLines={1}
                                                            >
                                                                {file.name}
                                                            </Text>
                                                            <Text
                                                                style={[styles.mergeItemSize, { color: theme.textMuted }]}
                                                            >
                                                                {t('tapToPreview')}
                                                            </Text>
                                                        </View>
                                                    </Pressable>
                                                    <Pressable
                                                        onPress={() => removeFile(idx)}
                                                        style={[
                                                            styles.smallIconBtn,
                                                            { backgroundColor: theme.dangerSoft },
                                                        ]}
                                                        accessibilityRole="button"
                                                    >
                                                        <Ionicons name="close" size={16} color={theme.danger} />
                                                    </Pressable>
                                                </View>
                                            ))}
                                        </View>
                                    ) : toolId === 'rotate' ? (
                                        <HorizontalPdfPreview
                                            uri={firstFile.uri}
                                            height={300}
                                            rotationDeg={rotationAngle}
                                            thumbnails={thumbnails}
                                            totalPages={totalPages}
                                            isLoadingPages={isLoadingPages}
                                        />
                                    ) : (
                                        <HorizontalPdfPreview
                                            uri={firstFile.uri}
                                            height={300}
                                            password={toolId === 'unlock' ? passwordInput : undefined}
                                        />
                                    )}

                                    {toolId === 'darkmode' && (
                                        <View style={styles.optionBlock}>
                                            <Text
                                                style={[
                                                    styles.optionHeading,
                                                    { color: theme.textMuted },
                                                ]}
                                            >
                                                {t('conversionMode')}
                                            </Text>
                                            <View
                                                style={[
                                                    styles.segmentedControl,
                                                    {
                                                        backgroundColor: theme.surface,
                                                        borderColor: theme.border,
                                                    },
                                                ]}
                                            >
                                                {(['smart', 'standard', 'raster'] as const).map(
                                                    (mode) => {
                                                        const active = conversionMode === mode;
                                                        return (
                                                            <Pressable
                                                                key={mode}
                                                                style={[
                                                                    styles.segmentItem,
                                                                    active && {
                                                                        backgroundColor:
                                                                            theme.accent,
                                                                    },
                                                                ]}
                                                                onPress={() =>
                                                                    setConversionMode(mode)
                                                                }
                                                                accessibilityRole="button"
                                                            >
                                                                <Text
                                                                    style={[
                                                                        styles.segmentText,
                                                                        {
                                                                            color: active
                                                                                ? theme.accentOnColor
                                                                                : theme.textSecondary,
                                                                            fontWeight: active
                                                                                ? '700'
                                                                                : '600',
                                                                        },
                                                                    ]}
                                                                >
                                                                    {mode === 'smart'
                                                                        ? t('modeSmartShort')
                                                                        : mode === 'standard'
                                                                          ? t('modeStandardShort')
                                                                          : t('modeRasterShort')}
                                                                </Text>
                                                            </Pressable>
                                                        );
                                                    }
                                                )}
                                            </View>
                                            <Text
                                                style={[
                                                    styles.fieldHint,
                                                    { color: theme.textMuted },
                                                ]}
                                            >
                                                {conversionMode === 'smart'
                                                    ? t('modeSmartHint')
                                                    : conversionMode === 'standard'
                                                      ? t('modeStandardHint')
                                                      : t('modeRasterHint')}
                                            </Text>
                                        </View>
                                    )}

                                    {toolId === 'rotate' && (
                                        <View style={styles.optionBlock}>
                                            <Text
                                                style={[
                                                    styles.optionHeading,
                                                    { color: theme.textMuted },
                                                ]}
                                            >
                                                {t('rotationLabel')}
                                            </Text>
                                            <View
                                                style={[
                                                    styles.segmentedControl,
                                                    {
                                                        backgroundColor: theme.surface,
                                                        borderColor: theme.border,
                                                    },
                                                ]}
                                            >
                                                {([90, 180, 270] as const).map((deg) => {
                                                    const active = rotationAngle === deg;
                                                    return (
                                                        <Pressable
                                                            key={deg}
                                                            style={[
                                                                styles.segmentItem,
                                                                active && {
                                                                    backgroundColor: theme.accent,
                                                                },
                                                            ]}
                                                            onPress={() => setRotationAngle(deg)}
                                                            accessibilityRole="button"
                                                        >
                                                            <Text
                                                                style={[
                                                                    styles.segmentText,
                                                                    {
                                                                        color: active
                                                                            ? theme.accentOnColor
                                                                            : theme.textSecondary,
                                                                        fontWeight: active
                                                                            ? '700'
                                                                            : '600',
                                                                    },
                                                                ]}
                                                            >
                                                                +{deg}°
                                                            </Text>
                                                        </Pressable>
                                                    );
                                                })}
                                            </View>
                                        </View>
                                    )}

                                    {(toolId === 'unlock' || toolId === 'protect') && (
                                        <View style={styles.optionBlock}>
                                            <Text
                                                style={[
                                                    styles.optionHeading,
                                                    { color: theme.textMuted },
                                                ]}
                                            >
                                                {t('passwordLabel')}
                                            </Text>
                                            <View
                                                style={[
                                                    styles.inputWithIcon,
                                                    {
                                                        backgroundColor: theme.surface,
                                                        borderColor: theme.border,
                                                    },
                                                ]}
                                            >
                                                <Ionicons
                                                    name="key-outline"
                                                    size={18}
                                                    color={theme.textMuted}
                                                    style={{ marginRight: 10 }}
                                                />
                                                <TextInput
                                                    style={[
                                                        styles.inputInner,
                                                        { color: theme.text },
                                                    ]}
                                                    value={passwordInput}
                                                    onChangeText={setPasswordInput}
                                                    placeholder={t('passwordPlaceholder')}
                                                    placeholderTextColor={theme.textMuted}
                                                    secureTextEntry={!showPassword}
                                                    autoCapitalize="none"
                                                />
                                                <Pressable
                                                    onPress={() => setShowPassword(!showPassword)}
                                                    style={{ padding: 6 }}
                                                    accessibilityRole="button"
                                                >
                                                    <Ionicons
                                                        name={
                                                            showPassword
                                                                ? 'eye-off-outline'
                                                                : 'eye-outline'
                                                        }
                                                        size={20}
                                                        color={theme.textMuted}
                                                    />
                                                </Pressable>
                                            </View>
                                        </View>
                                    )}
                                </View>
                            )}

                            {/* Output Filename Field (hidden in Batch Dark Mode where per-file suffix is used) */}
                            {!(toolId === 'darkmode' && selectedFiles.length > 1) && (
                            <View style={styles.optionBlock}>
                                <Text style={[styles.optionHeading, { color: theme.textMuted }]}>
                                    {toolId === 'pdf2image' || toolId === 'imagecompress'
                                        ? t('outputFilePrefix')
                                        : t('outputFilename')}
                                </Text>
                                <View
                                    style={[
                                        styles.inputWithIcon,
                                        {
                                            backgroundColor: theme.surface,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    <Ionicons
                                        name="pencil-outline"
                                        size={18}
                                        color={theme.textMuted}
                                        style={{ marginRight: 10 }}
                                    />
                                    <TextInput
                                        style={[styles.inputInner, { color: theme.text }]}
                                        value={outputFilename}
                                        onChangeText={setOutputFilename}
                                        placeholder={
                                            toolId === 'pdf2image' || toolId === 'imagecompress'
                                                ? 'image'
                                                : 'output.pdf'
                                        }
                                        placeholderTextColor={theme.textMuted}
                                        autoCapitalize="none"
                                    />
                                </View>
                                {(toolId === 'pdf2image' || toolId === 'imagecompress') && (
                                    <Text style={[styles.fieldHint, { color: theme.textMuted }]}>
                                        {t('outputFilePrefixHint', {
                                            example:
                                                toolId === 'imagecompress'
                                                    ? `${(outputFilename || 'image').replace(/\.(jpe?g|png|webp)$/i, '')}_1.${imageFormat === 'jpeg' ? 'jpg' : imageFormat}`
                                                    : `${(outputFilename || 'page').replace(/\.(pdf|jpe?g|png|webp)$/i, '')}_p${Array.from(selectedPages).sort((a, b) => a - b)[0] || 1}.${imageFormat === 'jpeg' ? 'jpg' : imageFormat}`,
                                        })}
                                    </Text>
                                )}
                            </View>

                            )}

                            {/* Primary Action Button */}
                            <Pressable
                                style={({ pressed }) => [
                                    styles.executeButton,
                                    {
                                        backgroundColor: theme.accent,
                                        opacity: isProcessing || pressed ? 0.8 : 1,
                                    },
                                ]}
                                onPress={handleExecute}
                                disabled={isProcessing}
                                accessibilityRole="button"
                            >
                                {isProcessing ? (
                                    <View style={styles.buttonInnerRow}>
                                        <ActivityIndicator
                                            size="small"
                                            color={theme.accentOnColor}
                                        />
                                        <Text
                                            style={[
                                                styles.executeButtonText,
                                                { color: theme.accentOnColor },
                                            ]}
                                        >
                                            {status || t('processing')}
                                        </Text>
                                    </View>
                                ) : (
                                    <View style={styles.buttonInnerRow}>
                                        <Ionicons
                                            name={tool.icon}
                                            size={iconSize.md}
                                            color={theme.accentOnColor}
                                        />
                                        <Text
                                            style={[
                                                styles.executeButtonText,
                                                { color: theme.accentOnColor },
                                            ]}
                                        >
                                            {toolId === 'split'
                                                ? `選択した ${selectedPages.size} ページを抽出`
                                                : toolId === 'imagecompress'
                                                  ? t('compressImages')
                                                  : toolId === 'pdf2image'
                                                    ? t('convertSelectedPagesToImages', {
                                                          count: selectedPages.size,
                                                      })
                                                  : selectedFiles.length > 1 &&
                                                      toolId === 'darkmode'
                                                    ? t('convertAll', {
                                                          count: selectedFiles.length,
                                                      })
                                                    : t(tool.actionTextKey)}
                                        </Text>
                                    </View>
                                )}
                            </Pressable>

                            {status ? (
                                <Text style={[styles.statusLabel, { color: theme.textSecondary }]}>
                                    {status}
                                </Text>
                            ) : null}
                        </View>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>

            {/* Large Page Preview Modal */}
            <Modal
                visible={previewModalPage !== null}
                transparent={true}
                animationType="fade"
                onRequestClose={() => { setPreviewModalPage(null); setPreviewModalFileKey(null); setPreviewModalFileUri(null); }}
            >
                <View
                    style={[
                        styles.previewModalBackdrop,
                        { backgroundColor: theme.viewerBackground },
                    ]}
                >
                    <View
                        style={[styles.previewModalHeader, { paddingTop: Math.max(insets.top, 16) }]}
                    >
                        <Text style={styles.previewModalTitle}>
                            {previewModalPage !== null
                                ? t('pagePreviewTitle', { page: previewModalPage })
                                : ''}
                        </Text>
                        <Pressable
                            style={styles.previewModalCloseBtn}
                            onPress={() => { setPreviewModalPage(null); setPreviewModalFileKey(null); setPreviewModalFileUri(null); }}
                            accessibilityRole="button"
                        >
                            <Ionicons name="close" size={22} color="#FFFFFF" />
                        </Pressable>
                    </View>

                    <View style={styles.previewModalBody}>
                        {highResPreviewUri ? (
                            <Image
                                source={{ uri: highResPreviewUri }}
                                style={styles.previewModalImage}
                                resizeMode="contain"
                            />
                        ) : (
                            <ActivityIndicator size="large" color={theme.accent} />
                        )}
                        {isLoadingHighRes && highResPreviewUri && (
                            <View style={styles.previewModalSpinnerBadge}>
                                <ActivityIndicator size="small" color="#FFFFFF" />
                            </View>
                        )}
                    </View>

                    {previewModalPage !== null && (
                        <View
                            style={[
                                styles.previewModalFooter,
                                { paddingBottom: Math.max(insets.bottom, 20) },
                            ]}
                        >
                            <Pressable
                                style={[
                                    styles.previewNavBtn,
                                    previewModalPage <= 1 && { opacity: 0.3 },
                                ]}
                                disabled={previewModalPage <= 1}
                                onPress={() => openPagePreview(previewModalPage - 1, previewModalFileKey || undefined, previewModalFileUri || undefined)}
                                accessibilityRole="button"
                            >
                                <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                            </Pressable>

                            <Pressable
                                style={[
                                    styles.previewToggleSelectBtn,
                                    (toolId === 'merge' && previewModalFileKey
                                        ? mergeMeta[previewModalFileKey]?.selectedPages.has(previewModalPage)
                                        : selectedPages.has(previewModalPage))
                                        ? { backgroundColor: '#1C1C21', borderColor: '#3A3A44' }
                                        : {
                                              backgroundColor: theme.accent,
                                              borderColor: theme.accent,
                                          },
                                ]}
                                onPress={() => {
                                    if (toolId === 'merge' && previewModalFileKey) {
                                        toggleMergePageSelection(previewModalFileKey, previewModalPage);
                                    } else {
                                        togglePageSelection(previewModalPage);
                                    }
                                }}
                                accessibilityRole="button"
                            >
                                <Ionicons
                                    name={
                                        (toolId === 'merge' && previewModalFileKey
                                            ? mergeMeta[previewModalFileKey]?.selectedPages.has(previewModalPage)
                                            : selectedPages.has(previewModalPage))
                                            ? 'close-circle-outline'
                                            : 'checkmark-circle-outline'
                                    }
                                    size={18}
                                    color="#FFFFFF"
                                />
                                <Text style={styles.previewToggleSelectText}>
                                    {(toolId === 'merge' && previewModalFileKey
                                        ? mergeMeta[previewModalFileKey]?.selectedPages.has(previewModalPage)
                                        : selectedPages.has(previewModalPage))
                                        ? t('deselectThisPage')
                                        : t('selectThisPage')}
                                </Text>
                            </Pressable>

                            <Pressable
                                style={[
                                    styles.previewNavBtn,
                                    previewModalPage >= (toolId === 'merge' && previewModalFileKey ? (mergeMeta[previewModalFileKey]?.totalPages || 0) : totalPages) && { opacity: 0.3 },
                                ]}
                                disabled={previewModalPage >= (toolId === 'merge' && previewModalFileKey ? (mergeMeta[previewModalFileKey]?.totalPages || 0) : totalPages)}
                                onPress={() => openPagePreview(previewModalPage + 1, previewModalFileKey || undefined, previewModalFileUri || undefined)}
                                accessibilityRole="button"
                            >
                                <Ionicons name="chevron-forward" size={22} color="#FFFFFF" />
                            </Pressable>
                        </View>
                    )}
                </View>
            </Modal>
            {/* Batch Dark Mode Full-Screen Horizontal Preview Modal */}
            <Modal
                visible={batchPreviewFile !== null}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setBatchPreviewFile(null)}
            >
                <View
                    style={[
                        styles.previewModalBackdrop,
                        { backgroundColor: theme.viewerBackground },
                    ]}
                >
                    <View
                        style={[styles.previewModalHeader, { paddingTop: Math.max(insets.top, 16) }]}
                    >
                        <Text style={[styles.previewModalTitle, { flex: 1 }]} numberOfLines={1}>
                            {batchPreviewFile?.name || ''}
                        </Text>
                        <Pressable
                            style={styles.previewModalCloseBtn}
                            onPress={() => setBatchPreviewFile(null)}
                            accessibilityRole="button"
                        >
                            <Ionicons name="close" size={22} color="#FFFFFF" />
                        </Pressable>
                    </View>
                    <View style={styles.batchModalBody}>
                        {batchPreviewFile && (
                            <HorizontalPdfPreview
                                uri={batchPreviewFile.uri}
                                height={Dimensions.get('window').height - 140}
                            />
                        )}
                    </View>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    flex: {
        flex: 1,
    },
    headerToolPill: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    scrollContent: {
        padding: spacing.lg,
    },
    toolDescription: {
        fontSize: 13,
        lineHeight: 19,
        marginBottom: spacing.lg,
    },
    emptyPickerCard: {
        borderRadius: radius.xl,
        borderWidth: 1.5,
        borderStyle: 'dashed',
        paddingVertical: 44,
        paddingHorizontal: spacing.xl,
        alignItems: 'center',
        justifyContent: 'center',
    },
    emptyPickerIcon: {
        width: 64,
        height: 64,
        borderRadius: radius.lg,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: spacing.lg,
    },
    emptyPickerTitle: {
        fontSize: 17,
        fontWeight: '700',
        marginBottom: 6,
    },
    emptyPickerSubtitle: {
        fontSize: 13,
        textAlign: 'center',
    },
    activeContentContainer: {
        gap: spacing.lg,
    },
    sectionStack: {
        gap: spacing.md,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    sectionKicker: {
        fontSize: 11,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 0.8,
    },
    addMoreButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 12,
        minHeight: 36,
        borderRadius: radius.md,
        borderWidth: 1,
    },
    addMoreText: {
        fontSize: 13,
        fontWeight: '700',
    },
    mergeItemCard: {
        flexDirection: 'column',
        padding: spacing.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        gap: spacing.md,
    },
    mergeItemTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
    },
    mergePagesSection: {
        borderTopWidth: 1,
        paddingTop: spacing.sm,
        gap: spacing.sm,
    },
    mergePagesHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: spacing.sm,
    },
    mergePagesCount: {
        fontSize: 12,
        fontWeight: '600',
    },
    mergeToggleBtn: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: radius.sm,
        borderWidth: 1,
    },
    mergeToggleText: {
        fontSize: 11,
        fontWeight: '700',
    },
    mergePageGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    mergePageTile: {
        width: (SCREEN_WIDTH - 32 - 24 - 16) / 3,
        height: ((SCREEN_WIDTH - 32 - 24 - 16) / 3) * 1.28,
        borderRadius: radius.sm,
        borderWidth: 2,
        overflow: 'hidden',
        position: 'relative',
    },
    batchListSection: {
        gap: spacing.sm,
    },
    batchFileCard: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: spacing.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        gap: spacing.sm,
    },
    batchFileMain: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
    },
    batchFileIcon: {
        width: 38,
        height: 38,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
    },
    batchModalBody: {
        flex: 1,
        paddingHorizontal: spacing.md,
        paddingBottom: spacing.lg,
    },
    orderBadge: {
        width: 28,
        height: 28,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
    },
    orderText: {
        fontSize: 12,
        fontWeight: '800',
    },
    mergeItemMeta: {
        flex: 1,
    },
    mergeItemName: {
        fontSize: 14,
        fontWeight: '600',
    },
    mergeItemSize: {
        fontSize: 11,
        marginTop: 2,
    },
    orderActions: {
        flexDirection: 'row',
        gap: 6,
    },
    smallIconBtn: {
        width: 34,
        height: 34,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
    },
    fileHeaderBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: spacing.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        gap: spacing.md,
    },
    bannerFileName: {
        fontSize: 14,
        fontWeight: '700',
    },
    bannerMeta: {
        fontSize: 12,
        marginTop: 2,
    },
    changeFileSmallBtn: {
        paddingHorizontal: 12,
        minHeight: 36,
        borderRadius: radius.sm,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    changeFileSmallText: {
        fontSize: 12,
        fontWeight: '700',
    },
    splitControlsRow: {
        flexDirection: 'row',
        gap: spacing.sm,
    },
    quickSelectBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 42,
        borderRadius: radius.md,
        borderWidth: 1,
    },
    quickSelectText: {
        fontSize: 13,
        fontWeight: '600',
    },
    pageLoadingBox: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing.sm,
        paddingVertical: spacing.xl,
    },
    pageLoadingText: {
        fontSize: 13,
    },
    pageGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 10,
    },
    pageGridItem: {
        width: (SCREEN_WIDTH - 32 - 20) / 3,
        height: ((SCREEN_WIDTH - 32 - 20) / 3) * 1.32,
        borderRadius: radius.md,
        borderWidth: 2,
        overflow: 'hidden',
        position: 'relative',
    },
    pageThumbnail: {
        width: '100%',
        height: '100%',
    },
    pagePlaceholder: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    previewExpandBadge: {
        position: 'absolute',
        top: 5,
        left: 5,
        width: 24,
        height: 24,
        borderRadius: 12,
        backgroundColor: 'rgba(10, 10, 11, 0.68)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    pageNumberBadge: {
        position: 'absolute',
        bottom: 5,
        left: 5,
        backgroundColor: 'rgba(10, 10, 11, 0.75)',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
    },
    pageNumberText: {
        fontSize: 10,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    checkedBadge: {
        position: 'absolute',
        top: 5,
        right: 5,
        width: 22,
        height: 22,
        borderRadius: 11,
        justifyContent: 'center',
        alignItems: 'center',
    },
    pdfPreviewFrame: {
        height: 260,
        borderRadius: radius.lg,
        borderWidth: 1,
        overflow: 'hidden',
    },
    pdfPreview: {
        flex: 1,
        width: '100%',
    },
    optionBlock: {
        gap: spacing.sm,
    },
    optionHeading: {
        fontSize: 11,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        paddingHorizontal: 2,
    },
    segmentedControl: {
        flexDirection: 'row',
        borderRadius: radius.md,
        borderWidth: 1,
        padding: 3,
        gap: 3,
    },
    segmentItem: {
        flex: 1,
        minHeight: 42,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 4,
        paddingVertical: 6,
    },
    segmentText: {
        fontSize: 13,
    },
    presetText: {
        fontSize: 11,
        lineHeight: 14,
    },
    fieldHint: {
        fontSize: 12,
        lineHeight: 17,
        paddingHorizontal: 2,
    },
    qualityHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    valuePill: {
        paddingHorizontal: 10,
        paddingVertical: 3,
        borderRadius: radius.full,
        borderWidth: 1,
    },
    valuePillText: {
        fontSize: 11,
        fontWeight: '700',
    },
    losslessInfoBox: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
    },
    losslessInfoText: {
        flex: 1,
        fontSize: 12,
        lineHeight: 17,
    },
    qualityPanel: {
        gap: spacing.sm,
    },
    qualityStepperRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        padding: spacing.sm,
        borderRadius: radius.md,
        borderWidth: 1,
    },
    stepperBtn: {
        width: 38,
        height: 38,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
    },
    qualityBarTrack: {
        flex: 1,
        height: 8,
        borderRadius: 4,
        overflow: 'hidden',
    },
    qualityBarFill: {
        height: '100%',
        borderRadius: 4,
    },
    inputWithIcon: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: radius.md,
        borderWidth: 1,
        paddingHorizontal: spacing.md,
        minHeight: 48,
    },
    inputInner: {
        flex: 1,
        fontSize: 15,
        paddingVertical: 10,
    },
    executeButton: {
        minHeight: 54,
        borderRadius: radius.lg,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: spacing.lg,
        marginTop: spacing.xs,
    },
    buttonInnerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
    },
    executeButtonText: {
        fontSize: 15,
        fontWeight: '700',
    },
    statusLabel: {
        fontSize: 12,
        textAlign: 'center',
    },
    previewModalBackdrop: {
        flex: 1,
    },
    previewModalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: spacing.lg,
        paddingBottom: spacing.md,
    },
    previewModalTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    previewModalCloseBtn: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        backgroundColor: '#1C1C21',
        justifyContent: 'center',
        alignItems: 'center',
    },
    previewModalBody: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: spacing.lg,
    },
    previewModalImage: {
        width: '100%',
        height: '100%',
    },
    previewModalSpinnerBadge: {
        position: 'absolute',
        bottom: 20,
        backgroundColor: 'rgba(10, 10, 11, 0.72)',
        padding: 10,
        borderRadius: radius.full,
    },
    previewModalFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.md,
        gap: spacing.md,
    },
    previewNavBtn: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        backgroundColor: '#1C1C21',
        justifyContent: 'center',
        alignItems: 'center',
    },
    previewToggleSelectBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 44,
        borderRadius: radius.md,
        borderWidth: 1,
        paddingHorizontal: spacing.md,
    },
    previewToggleSelectText: {
        fontSize: 13,
        fontWeight: '700',
        color: '#FFFFFF',
    },
});
