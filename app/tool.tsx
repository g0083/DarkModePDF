import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { PDFDocument } from 'pdf-lib';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Alert,
    Dimensions,
    Image,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import Pdf from 'react-native-pdf';
import PdfThumbnail from 'react-native-pdf-thumbnail';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
    invertPdfColors,
    invertPdfSmart,
    mergePdfs,
    protectPdf,
    rotatePdf,
    splitPdf,
    unlockPdf,
} from '../utils/pdfUtils';
import { SettingsStorage } from '../utils/settingsStorage';

export type ToolType = 'darkmode' | 'unlock' | 'protect' | 'merge' | 'split' | 'rotate';

interface ToolConfig {
    id: ToolType;
    icon: keyof typeof Ionicons.glyphMap;
    titleKey: string;
    descKey: string;
    color: string;
    actionTextKey: string;
}

const TOOL_CONFIGS: Record<ToolType, ToolConfig> = {
    darkmode: {
        id: 'darkmode',
        icon: 'moon',
        titleKey: 'toolDarkMode',
        descKey: 'toolDarkModeDesc',
        color: '#6C5CE7',
        actionTextKey: 'convertButton',
    },
    unlock: {
        id: 'unlock',
        icon: 'lock-open',
        titleKey: 'toolUnlock',
        descKey: 'toolUnlockDesc',
        color: '#00CEC9',
        actionTextKey: 'toolUnlock',
    },
    protect: {
        id: 'protect',
        icon: 'lock-closed',
        titleKey: 'toolProtect',
        descKey: 'toolProtectDesc',
        color: '#E17055',
        actionTextKey: 'toolProtect',
    },
    merge: {
        id: 'merge',
        icon: 'documents',
        titleKey: 'toolMerge',
        descKey: 'toolMergeDesc',
        color: '#0984E3',
        actionTextKey: 'toolMerge',
    },
    split: {
        id: 'split',
        icon: 'cut',
        titleKey: 'toolSplit',
        descKey: 'toolSplitDesc',
        color: '#FD79A8',
        actionTextKey: 'toolSplit',
    },
    rotate: {
        id: 'rotate',
        icon: 'refresh',
        titleKey: 'toolRotate',
        descKey: 'toolRotateDesc',
        color: '#FDCB6E',
        actionTextKey: 'toolRotate',
    },
};

const SCREEN_WIDTH = Dimensions.get('window').width;

export default function ToolScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const params = useLocalSearchParams<{ id?: string; sharedFileUri?: string; sharedFileName?: string }>();

    const toolId = (params.id as ToolType) || 'darkmode';
    const tool = TOOL_CONFIGS[toolId] || TOOL_CONFIGS.darkmode;

    // Files state
    const [selectedFiles, setSelectedFiles] = useState<DocumentPicker.DocumentPickerAsset[]>([]);
    const [outputFilename, setOutputFilename] = useState<string>('');
    const [isProcessing, setIsProcessing] = useState<boolean>(false);
    const [status, setStatus] = useState<string>('');

    // Specific options
    const [conversionMode, setConversionMode] = useState<'smart' | 'standard' | 'raster'>('smart');
    const [passwordInput, setPasswordInput] = useState<string>('');
    const [showPassword, setShowPassword] = useState<boolean>(false);
    const [rotationAngle, setRotationAngle] = useState<90 | 180 | 270>(90);

    // Split / Page selection state
    const [totalPages, setTotalPages] = useState<number>(0);
    const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
    const [thumbnails, setThumbnails] = useState<string[]>([]);
    const [isLoadingPages, setIsLoadingPages] = useState<boolean>(false);

    // Initial load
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
    }, [params.sharedFileUri, params.sharedFileName]);

    const updateOutputFilename = async (baseName: string) => {
        const cleanName = baseName.replace(/\.pdf$/i, '');
        const suffix = await SettingsStorage.getSuffix();

        switch (toolId) {
            case 'darkmode':
                setOutputFilename(`${cleanName}${suffix}.pdf`);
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

    const handleFilesSelected = async (files: DocumentPicker.DocumentPickerAsset[]) => {
        if (files.length === 0) return;

        if (toolId === 'merge') {
            const combined = [...selectedFiles, ...files];
            setSelectedFiles(combined);
            updateOutputFilename('merged.pdf');
        } else {
            setSelectedFiles(files);
            updateOutputFilename(files[0].name);

            // If split or rotate, load page count and thumbnails
            if (toolId === 'split' || toolId === 'rotate') {
                loadPdfInfo(files[0].uri);
            }
        }
    };

    const loadPdfInfo = async (uri: string) => {
        try {
            setIsLoadingPages(true);
            const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
            const doc = await PDFDocument.load(base64, { ignoreEncryption: true });
            const count = doc.getPageCount();
            setTotalPages(count);

            // Default: select first page in split mode
            if (toolId === 'split') {
                const initial = new Set<number>();
                if (count > 0) initial.add(1);
                setSelectedPages(initial);
            }

            // Generate thumbnails for up to 30 pages
            try {
                const thumbs: string[] = [];
                const limit = Math.min(count, 30);
                for (let i = 0; i < limit; i++) {
                    const thumb = await PdfThumbnail.generate(uri, i, 60);
                    thumbs.push(thumb.uri);
                }
                setThumbnails(thumbs);
            } catch (thumbErr) {
                console.log('Thumbnail generation fallback to placeholder:', thumbErr);
            }
        } catch (e) {
            console.warn('Could not parse PDF pages:', e);
        } finally {
            setIsLoadingPages(false);
        }
    };

    const pickDocument = async () => {
        try {
            const isMultiple = toolId === 'merge' || toolId === 'darkmode';
            const result = await DocumentPicker.getDocumentAsync({
                type: 'application/pdf',
                copyToCacheDirectory: true,
                multiple: isMultiple,
            });

            if (!result.canceled && result.assets && result.assets.length > 0) {
                handleFilesSelected(result.assets);
            }
        } catch (err) {
            console.error(err);
            Alert.alert(t('error'), t('errorPickingFile'));
        }
    };

    const removeFile = (index: number) => {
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

    // Execution
    const handleExecute = async () => {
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
                        : invertPdfColors(firstFile.uri, targetOutputName, conversionMode === 'raster', progressCb)
                    );
                    break;

                case 'unlock':
                    if (!passwordInput) {
                        Alert.alert(t('error'), t('enterPassword'));
                        setIsProcessing(false);
                        return;
                    }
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
                    result = await mergePdfs(selectedFiles.map(f => f.uri), targetOutputName);
                    break;

                case 'split':
                    if (selectedPages.size === 0) {
                        Alert.alert(t('error'), '抽出するページを1つ以上選択してください');
                        setIsProcessing(false);
                        return;
                    }
                    const sortedPages = Array.from(selectedPages).sort((a, b) => a - b);
                    const rangeStr = sortedPages.join(',');
                    result = await splitPdf(firstFile.uri, rangeStr, targetOutputName);
                    break;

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
                setStatus(t('error') + ': ' + (result.error || 'Operation failed'));
                Alert.alert(t('error'), result.error || 'Operation failed');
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
            try {
                const outName = file.name.replace(/\.pdf$/i, '') + suffix + '.pdf';
                const res = await (conversionMode === 'smart'
                    ? invertPdfSmart(file.uri, outName)
                    : invertPdfColors(file.uri, outName, conversionMode === 'raster')
                );
                if (res.success && res.uri) {
                    successCount++;
                    results.push({ filename: outName, uri: res.uri, success: true });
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

    const firstFile = selectedFiles[0];

    return (
        <View style={styles.container}>
            <KeyboardAvoidingView
                style={{ flex: 1 }}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                {/* Screen Header */}
                <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) }]}>
                    <TouchableOpacity
                        style={styles.backButton}
                        onPress={() => router.back()}
                        activeOpacity={0.7}
                    >
                        <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
                    </TouchableOpacity>
                    <View style={styles.headerCenter}>
                        <View style={[styles.headerIconBadge, { backgroundColor: tool.color + '25' }]}>
                            <Ionicons name={tool.icon} size={16} color={tool.color} />
                        </View>
                        <Text style={styles.headerTitle}>{t(tool.titleKey)}</Text>
                    </View>
                    <View style={{ width: 40 }} />
                </View>

                <ScrollView
                    contentContainerStyle={styles.scrollContent}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    {/* Tool Explanation */}
                    <Text style={styles.toolDescription}>{t(tool.descKey)}</Text>

                    {/* File Picker or Preview Area */}
                    {selectedFiles.length === 0 ? (
                        <TouchableOpacity
                            style={[styles.emptyPickerCard, { borderColor: tool.color + '40' }]}
                            onPress={pickDocument}
                            activeOpacity={0.8}
                        >
                            <View style={[styles.emptyPickerIcon, { backgroundColor: tool.color + '20' }]}>
                                <Ionicons name="cloud-upload-outline" size={38} color={tool.color} />
                            </View>
                            <Text style={styles.emptyPickerTitle}>
                                {toolId === 'merge' ? t('selectPdfMulti') : t('selectPdf')}
                            </Text>
                            <Text style={styles.emptyPickerSubtitle}>
                                {toolId === 'merge'
                                    ? '2つ以上のPDFを選択して結合'
                                    : 'タップして端末内のPDFファイルを選択'}
                            </Text>
                        </TouchableOpacity>
                    ) : (
                        <View style={styles.activeContentContainer}>
                            {/* Merge Mode: List of multiple PDFs with re-ordering */}
                            {toolId === 'merge' ? (
                                <View style={styles.mergeListSection}>
                                    <View style={styles.sectionHeaderRow}>
                                        <Text style={styles.sectionTitle}>
                                            結合するファイル ({selectedFiles.length}件)
                                        </Text>
                                        <TouchableOpacity
                                            style={styles.addMoreButton}
                                            onPress={pickDocument}
                                        >
                                            <Ionicons name="add" size={18} color="#00D9FF" />
                                            <Text style={styles.addMoreText}>追加</Text>
                                        </TouchableOpacity>
                                    </View>

                                    {selectedFiles.map((file, idx) => (
                                        <View key={idx} style={styles.mergeItemCard}>
                                            <View style={styles.orderBadge}>
                                                <Text style={styles.orderText}>{idx + 1}</Text>
                                            </View>
                                            <View style={styles.mergeItemMeta}>
                                                <Text style={styles.mergeItemName} numberOfLines={1}>
                                                    {file.name}
                                                </Text>
                                                {file.size != null && file.size > 0 && (
                                                    <Text style={styles.mergeItemSize}>
                                                        {(file.size / (1024 * 1024)).toFixed(2)} MB
                                                    </Text>
                                                )}
                                            </View>
                                            <View style={styles.orderActions}>
                                                <TouchableOpacity
                                                    onPress={() => moveFile(idx, 'up')}
                                                    disabled={idx === 0}
                                                    style={[styles.arrowBtn, idx === 0 && { opacity: 0.3 }]}
                                                >
                                                    <Ionicons name="chevron-up" size={18} color="#FFFFFF" />
                                                </TouchableOpacity>
                                                <TouchableOpacity
                                                    onPress={() => moveFile(idx, 'down')}
                                                    disabled={idx === selectedFiles.length - 1}
                                                    style={[
                                                        styles.arrowBtn,
                                                        idx === selectedFiles.length - 1 && { opacity: 0.3 },
                                                    ]}
                                                >
                                                    <Ionicons name="chevron-down" size={18} color="#FFFFFF" />
                                                </TouchableOpacity>
                                                <TouchableOpacity
                                                    onPress={() => removeFile(idx)}
                                                    style={styles.deleteBtn}
                                                >
                                                    <Ionicons name="close" size={18} color="#FF6B6B" />
                                                </TouchableOpacity>
                                            </View>
                                        </View>
                                    ))}
                                </View>
                            ) : toolId === 'split' ? (
                                /* Split Mode: Visual Page Selector Grid */
                                <View style={styles.splitSection}>
                                    <View style={styles.fileHeaderBanner}>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.bannerFileName} numberOfLines={1}>
                                                {firstFile.name}
                                            </Text>
                                            <Text style={styles.bannerMeta}>
                                                全 {totalPages} ページ中 {selectedPages.size} ページ選択中
                                            </Text>
                                        </View>
                                        <TouchableOpacity
                                            style={styles.changeFileSmallBtn}
                                            onPress={pickDocument}
                                        >
                                            <Text style={styles.changeFileSmallText}>変更</Text>
                                        </TouchableOpacity>
                                    </View>

                                    {/* Select All / Deselect All Controls */}
                                    <View style={styles.splitControlsRow}>
                                        <TouchableOpacity
                                            style={styles.quickSelectBtn}
                                            onPress={selectAllPages}
                                        >
                                            <Ionicons name="checkbox-outline" size={16} color="#00D9FF" />
                                            <Text style={styles.quickSelectText}>すべて選択</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            style={styles.quickSelectBtn}
                                            onPress={deselectAllPages}
                                        >
                                            <Ionicons name="square-outline" size={16} color="#94A3B8" />
                                            <Text style={styles.quickSelectText}>選択解除</Text>
                                        </TouchableOpacity>
                                    </View>

                                    {isLoadingPages ? (
                                        <View style={styles.pageLoadingBox}>
                                            <ActivityIndicator size="small" color="#FD79A8" />
                                            <Text style={styles.pageLoadingText}>ページを読み込み中...</Text>
                                        </View>
                                    ) : (
                                        <View style={styles.pageGrid}>
                                            {Array.from({ length: totalPages }).map((_, idx) => {
                                                const pageNum = idx + 1;
                                                const isSelected = selectedPages.has(pageNum);
                                                const thumbUri = thumbnails[idx];

                                                return (
                                                    <TouchableOpacity
                                                        key={pageNum}
                                                        style={[
                                                            styles.pageGridItem,
                                                            isSelected && styles.pageGridItemSelected,
                                                        ]}
                                                        onPress={() => togglePageSelection(pageNum)}
                                                        activeOpacity={0.8}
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
                                                                    size={30}
                                                                    color={isSelected ? '#FD79A8' : '#4B5563'}
                                                                />
                                                            </View>
                                                        )}
                                                        <View style={styles.pageNumberBadge}>
                                                            <Text style={styles.pageNumberText}>{pageNum}</Text>
                                                        </View>
                                                        {isSelected && (
                                                            <View style={styles.checkedBadge}>
                                                                <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                                                            </View>
                                                        )}
                                                    </TouchableOpacity>
                                                );
                                            })}
                                        </View>
                                    )}
                                </View>
                            ) : (
                                /* DarkMode, Rotate, Protect, Unlock: Single File Preview + Controls */
                                <View style={styles.previewSection}>
                                    <View style={styles.fileHeaderBanner}>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.bannerFileName} numberOfLines={1}>
                                                {firstFile.name}
                                            </Text>
                                            {firstFile.size != null && firstFile.size > 0 && (
                                                <Text style={styles.bannerMeta}>
                                                    {(firstFile.size / (1024 * 1024)).toFixed(2)} MB
                                                </Text>
                                            )}
                                        </View>
                                        <TouchableOpacity
                                            style={styles.changeFileSmallBtn}
                                            onPress={pickDocument}
                                        >
                                            <Text style={styles.changeFileSmallText}>変更</Text>
                                        </TouchableOpacity>
                                    </View>

                                    {/* Interactive Live PDF Preview for DarkMode / Rotate */}
                                    {(toolId === 'darkmode' || toolId === 'rotate') && (
                                        <View style={styles.pdfPreviewFrame}>
                                            <Pdf
                                                source={{ uri: firstFile.uri, cache: true }}
                                                style={styles.pdfPreview}
                                                onError={(err) => console.log('Preview error:', err)}
                                                fitPolicy={0}
                                                singlePage={true}
                                            />
                                        </View>
                                    )}

                                    {/* Tool-specific Option Controls */}
                                    {toolId === 'darkmode' && (
                                        <View style={styles.optionBlock}>
                                            <Text style={styles.optionHeading}>{t('conversionMode')}</Text>
                                            <View style={styles.segmentedControl}>
                                                {(['smart', 'standard', 'raster'] as const).map((mode) => (
                                                    <TouchableOpacity
                                                        key={mode}
                                                        style={[
                                                            styles.segmentItem,
                                                            conversionMode === mode && styles.segmentItemActive,
                                                        ]}
                                                        onPress={() => setConversionMode(mode)}
                                                        activeOpacity={0.8}
                                                    >
                                                        <Text
                                                            style={[
                                                                styles.segmentText,
                                                                conversionMode === mode && styles.segmentTextActive,
                                                            ]}
                                                        >
                                                            {mode === 'smart'
                                                                ? 'スマート'
                                                                : mode === 'standard'
                                                                    ? '標準'
                                                                    : 'ラスタライズ'}
                                                        </Text>
                                                    </TouchableOpacity>
                                                ))}
                                            </View>
                                            <Text style={styles.fieldHint}>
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
                                            <Text style={styles.optionHeading}>{t('rotationLabel')}</Text>
                                            <View style={styles.segmentedControl}>
                                                {[90, 180, 270].map((deg) => (
                                                    <TouchableOpacity
                                                        key={deg}
                                                        style={[
                                                            styles.segmentItem,
                                                            rotationAngle === deg && styles.segmentItemActive,
                                                        ]}
                                                        onPress={() => setRotationAngle(deg as any)}
                                                        activeOpacity={0.8}
                                                    >
                                                        <Text
                                                            style={[
                                                                styles.segmentText,
                                                                rotationAngle === deg && styles.segmentTextActive,
                                                            ]}
                                                        >
                                                            +{deg}°
                                                        </Text>
                                                    </TouchableOpacity>
                                                ))}
                                            </View>
                                        </View>
                                    )}

                                    {(toolId === 'unlock' || toolId === 'protect') && (
                                        <View style={styles.optionBlock}>
                                            <Text style={styles.optionHeading}>{t('passwordLabel')}</Text>
                                            <View style={styles.inputWithIcon}>
                                                <Ionicons
                                                    name="key-outline"
                                                    size={18}
                                                    color="#64748B"
                                                    style={{ marginRight: 10 }}
                                                />
                                                <TextInput
                                                    style={styles.inputInner}
                                                    value={passwordInput}
                                                    onChangeText={setPasswordInput}
                                                    placeholder={t('passwordPlaceholder')}
                                                    placeholderTextColor="#64748B"
                                                    secureTextEntry={!showPassword}
                                                    autoCapitalize="none"
                                                />
                                                <TouchableOpacity
                                                    onPress={() => setShowPassword(!showPassword)}
                                                    style={{ padding: 4 }}
                                                >
                                                    <Ionicons
                                                        name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                                                        size={20}
                                                        color="#64748B"
                                                    />
                                                </TouchableOpacity>
                                            </View>
                                        </View>
                                    )}
                                </View>
                            )}

                            {/* Output Filename Field */}
                            <View style={styles.optionBlock}>
                                <Text style={styles.optionHeading}>{t('outputFilename')}</Text>
                                <View style={styles.inputWithIcon}>
                                    <Ionicons
                                        name="pencil-outline"
                                        size={18}
                                        color="#64748B"
                                        style={{ marginRight: 10 }}
                                    />
                                    <TextInput
                                        style={styles.inputInner}
                                        value={outputFilename}
                                        onChangeText={setOutputFilename}
                                        placeholder="output.pdf"
                                        placeholderTextColor="#64748B"
                                        autoCapitalize="none"
                                    />
                                </View>
                            </View>

                            {/* Primary Action Button */}
                            <TouchableOpacity
                                style={[
                                    styles.executeButton,
                                    { backgroundColor: tool.color },
                                    isProcessing && { opacity: 0.6 },
                                ]}
                                onPress={handleExecute}
                                disabled={isProcessing}
                                activeOpacity={0.85}
                            >
                                {isProcessing ? (
                                    <View style={styles.buttonInnerRow}>
                                        <ActivityIndicator size="small" color="#FFFFFF" />
                                        <Text style={styles.executeButtonText}>
                                            {status || t('processing')}
                                        </Text>
                                    </View>
                                ) : (
                                    <View style={styles.buttonInnerRow}>
                                        <Ionicons name={tool.icon} size={20} color="#FFFFFF" />
                                        <Text style={styles.executeButtonText}>
                                            {toolId === 'split'
                                                ? `選択した ${selectedPages.size} ページを抽出`
                                                : t(tool.actionTextKey)}
                                        </Text>
                                    </View>
                                )}
                            </TouchableOpacity>

                            {status ? <Text style={styles.statusLabel}>{status}</Text> : null}
                        </View>
                    )}

                    <View style={{ height: 40 }} />
                </ScrollView>
            </KeyboardAvoidingView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#0E1117',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingBottom: 12,
        backgroundColor: '#0E1117',
        borderBottomWidth: 1,
        borderBottomColor: '#1A1F2C',
    },
    backButton: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: '#161B26',
        justifyContent: 'center',
        alignItems: 'center',
    },
    headerCenter: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    headerIconBadge: {
        width: 28,
        height: 28,
        borderRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
    },
    headerTitle: {
        fontSize: 17,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    scrollContent: {
        paddingHorizontal: 16,
        paddingTop: 16,
        paddingBottom: 40,
    },
    toolDescription: {
        fontSize: 13,
        color: '#94A3B8',
        marginBottom: 16,
        lineHeight: 18,
    },
    emptyPickerCard: {
        backgroundColor: '#151922',
        borderRadius: 20,
        paddingVertical: 48,
        paddingHorizontal: 24,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderStyle: 'dashed',
        marginTop: 10,
    },
    emptyPickerIcon: {
        width: 76,
        height: 76,
        borderRadius: 38,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 16,
    },
    emptyPickerTitle: {
        fontSize: 17,
        fontWeight: '700',
        color: '#FFFFFF',
        marginBottom: 6,
    },
    emptyPickerSubtitle: {
        fontSize: 13,
        color: '#64748B',
        textAlign: 'center',
    },
    activeContentContainer: {
        gap: 16,
    },
    fileHeaderBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#151922',
        borderRadius: 14,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderWidth: 1,
        borderColor: '#232938',
        marginBottom: 12,
    },
    bannerFileName: {
        fontSize: 14,
        fontWeight: '700',
        color: '#FFFFFF',
        marginBottom: 2,
    },
    bannerMeta: {
        fontSize: 12,
        color: '#64748B',
    },
    changeFileSmallBtn: {
        paddingVertical: 6,
        paddingHorizontal: 12,
        backgroundColor: '#1E2536',
        borderRadius: 8,
    },
    changeFileSmallText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#00D9FF',
    },
    // Merge styles
    mergeListSection: {
        gap: 10,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 4,
    },
    sectionTitle: {
        fontSize: 13,
        fontWeight: '700',
        color: '#94A3B8',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    },
    addMoreButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: '#162338',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
    },
    addMoreText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#00D9FF',
    },
    mergeItemCard: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#151922',
        borderRadius: 14,
        padding: 12,
        borderWidth: 1,
        borderColor: '#232938',
        gap: 10,
    },
    orderBadge: {
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: '#0984E3',
        justifyContent: 'center',
        alignItems: 'center',
    },
    orderText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    mergeItemMeta: {
        flex: 1,
    },
    mergeItemName: {
        fontSize: 13,
        fontWeight: '600',
        color: '#FFFFFF',
    },
    mergeItemSize: {
        fontSize: 11,
        color: '#64748B',
        marginTop: 2,
    },
    orderActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    arrowBtn: {
        width: 32,
        height: 32,
        borderRadius: 8,
        backgroundColor: '#1E2536',
        justifyContent: 'center',
        alignItems: 'center',
    },
    deleteBtn: {
        width: 32,
        height: 32,
        borderRadius: 8,
        backgroundColor: '#2D1F24',
        justifyContent: 'center',
        alignItems: 'center',
        marginLeft: 4,
    },
    // Split Section styles
    splitSection: {
        gap: 12,
    },
    splitControlsRow: {
        flexDirection: 'row',
        gap: 10,
    },
    quickSelectBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: '#151922',
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: '#232938',
    },
    quickSelectText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#CBD5E1',
    },
    pageLoadingBox: {
        paddingVertical: 40,
        alignItems: 'center',
        gap: 10,
    },
    pageLoadingText: {
        fontSize: 13,
        color: '#94A3B8',
    },
    pageGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
        marginTop: 4,
    },
    pageGridItem: {
        width: (SCREEN_WIDTH - 32 - 24) / 3,
        height: ((SCREEN_WIDTH - 32 - 24) / 3) * 1.35,
        backgroundColor: '#151922',
        borderRadius: 12,
        borderWidth: 1.5,
        borderColor: '#232938',
        overflow: 'hidden',
        position: 'relative',
        justifyContent: 'center',
        alignItems: 'center',
    },
    pageGridItemSelected: {
        borderColor: '#FD79A8',
        backgroundColor: '#2A1A24',
    },
    pageThumbnail: {
        width: '100%',
        height: '100%',
    },
    pagePlaceholder: {
        justifyContent: 'center',
        alignItems: 'center',
    },
    pageNumberBadge: {
        position: 'absolute',
        bottom: 6,
        left: 6,
        backgroundColor: 'rgba(0, 0, 0, 0.7)',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
    },
    pageNumberText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    checkedBadge: {
        position: 'absolute',
        top: 6,
        right: 6,
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: '#FD79A8',
        justifyContent: 'center',
        alignItems: 'center',
    },
    // Preview Section
    previewSection: {
        gap: 14,
    },
    pdfPreviewFrame: {
        height: 260,
        backgroundColor: '#151922',
        borderRadius: 16,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: '#232938',
    },
    pdfPreview: {
        flex: 1,
        backgroundColor: '#1E2330',
    },
    optionBlock: {
        marginTop: 4,
    },
    optionHeading: {
        fontSize: 12,
        fontWeight: '700',
        color: '#94A3B8',
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginBottom: 8,
        marginLeft: 2,
    },
    segmentedControl: {
        flexDirection: 'row',
        backgroundColor: '#151922',
        borderRadius: 12,
        padding: 4,
        borderWidth: 1,
        borderColor: '#232938',
        gap: 4,
    },
    segmentItem: {
        flex: 1,
        paddingVertical: 10,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    segmentItemActive: {
        backgroundColor: '#242D3D',
    },
    segmentText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#64748B',
    },
    segmentTextActive: {
        color: '#00D9FF',
        fontWeight: '700',
    },
    fieldHint: {
        fontSize: 11,
        color: '#64748B',
        marginTop: 6,
        marginLeft: 4,
        lineHeight: 15,
    },
    inputWithIcon: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#151922',
        borderRadius: 12,
        paddingHorizontal: 14,
        borderWidth: 1,
        borderColor: '#232938',
        height: 48,
    },
    inputInner: {
        flex: 1,
        color: '#FFFFFF',
        fontSize: 14,
        paddingVertical: 8,
    },
    executeButton: {
        borderRadius: 14,
        height: 54,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 10,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
        elevation: 4,
    },
    buttonInnerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    executeButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '700',
        letterSpacing: 0.2,
    },
    statusLabel: {
        marginTop: 12,
        fontSize: 12,
        color: '#94A3B8',
        textAlign: 'center',
    },
});
