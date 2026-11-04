import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useShareIntent } from 'expo-share-intent';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LanguageSelector } from '../../components/LanguageSelector';
import { PrivacyPolicyModal } from '../../components/PrivacyPolicyModal';
import {
    invertPdfColors,
    invertPdfSmart,
    mergePdfs,
    protectPdf,
    rotatePdf,
    splitPdf,
    unlockPdf,
} from '../../utils/pdfUtils';
import { SettingsStorage } from '../../utils/settingsStorage';

const HAS_LAUNCHED_KEY = 'has_launched_v2';
const HAS_AGREED_KEY = 'has_agreed_privacy_v2';

export type ToolType = 'darkmode' | 'unlock' | 'protect' | 'merge' | 'split' | 'rotate';

interface ToolItem {
    id: ToolType;
    icon: keyof typeof Ionicons.glyphMap;
    titleKey: string;
    descKey: string;
    color: string;
    actionTextKey: string;
}

const TOOLS: ToolItem[] = [
    { id: 'darkmode', icon: 'moon', titleKey: 'toolDarkMode', descKey: 'toolDarkModeDesc', color: '#6C5CE7', actionTextKey: 'convertButton' },
    { id: 'unlock', icon: 'lock-open', titleKey: 'toolUnlock', descKey: 'toolUnlockDesc', color: '#00CEC9', actionTextKey: 'toolUnlock' },
    { id: 'protect', icon: 'lock-closed', titleKey: 'toolProtect', descKey: 'toolProtectDesc', color: '#E17055', actionTextKey: 'toolProtect' },
    { id: 'merge', icon: 'documents', titleKey: 'toolMerge', descKey: 'toolMergeDesc', color: '#0984E3', actionTextKey: 'toolMerge' },
    { id: 'split', icon: 'cut', titleKey: 'toolSplit', descKey: 'toolSplitDesc', color: '#FD79A8', actionTextKey: 'toolSplit' },
    { id: 'rotate', icon: 'refresh', titleKey: 'toolRotate', descKey: 'toolRotateDesc', color: '#FDCB6E', actionTextKey: 'toolRotate' },
];

export default function HomeScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const scrollRef = useRef<ScrollView>(null);
    const toolScrollRef = useRef<ScrollView>(null);

    const params = useLocalSearchParams<{ sharedFileUri?: string; sharedFileName?: string }>();
    const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent({
        debug: __DEV__,
        resetOnBackground: true,
    });

    // App State
    const [activeTool, setActiveTool] = useState<ToolType>('darkmode');
    const [selectedFiles, setSelectedFiles] = useState<DocumentPicker.DocumentPickerAsset[]>([]);
    const [outputFilename, setOutputFilename] = useState<string>('');
    const [isProcessing, setIsProcessing] = useState<boolean>(false);
    const [status, setStatus] = useState<string>('');

    // Tool Specific States
    const [conversionMode, setConversionMode] = useState<'smart' | 'standard' | 'raster'>('smart');
    const [passwordInput, setPasswordInput] = useState<string>('');
    const [showPassword, setShowPassword] = useState<boolean>(false);
    const [pageRangeInput, setPageRangeInput] = useState<string>('');
    const [rotationAngle, setRotationAngle] = useState<90 | 180 | 270>(90);

    // Modals
    const [showLanguageModal, setShowLanguageModal] = useState(false);
    const [showPrivacyModal, setShowPrivacyModal] = useState(false);
    const [isFirstLaunch, setIsFirstLaunch] = useState(false);

    // Handle Share Intent
    useEffect(() => {
        const currentIntent = shareIntent as any;
        if (hasShareIntent && currentIntent && (
            currentIntent.type === 'file' ||
            currentIntent.type === 'media' ||
            currentIntent.type === 'application/pdf' ||
            currentIntent.type?.startsWith('application/') ||
            (currentIntent.files && currentIntent.files.length > 0)
        )) {
            const sharedFiles = (currentIntent.files || []) as any[];
            const validFiles = sharedFiles.filter((f: any) =>
                f.mimeType === 'application/pdf' ||
                f.fileName?.toLowerCase().endsWith('.pdf') ||
                f.filePath?.toLowerCase().endsWith('.pdf') ||
                f.path?.toLowerCase().endsWith('.pdf')
            );

            if (validFiles.length > 0) {
                const mappedFiles: DocumentPicker.DocumentPickerAsset[] = validFiles.map((f: any) => ({
                    uri: f.contentUri || f.filePath || f.path,
                    name: f.fileName || `shared_${Date.now()}.pdf`,
                    mimeType: f.mimeType || 'application/pdf',
                    size: parseInt(f.fileSize || '0', 10) || f.size || 0,
                    lastModified: Date.now(),
                    file: null as any
                }));
                setSelectedFiles(mappedFiles);
                updateOutputFilename(mappedFiles[0].name, activeTool);
            }
            resetShareIntent();
        }
    }, [hasShareIntent, shareIntent, resetShareIntent, activeTool]);

    // Handle ACTION_VIEW intent redirect
    useEffect(() => {
        if (params.sharedFileUri && params.sharedFileName) {
            const file: DocumentPicker.DocumentPickerAsset = {
                uri: params.sharedFileUri as string,
                name: params.sharedFileName as string,
                mimeType: 'application/pdf',
                size: 0,
                lastModified: Date.now(),
                file: null as any
            };
            setSelectedFiles([file]);
            updateOutputFilename(file.name, activeTool);
        }
    }, [params.sharedFileUri, params.sharedFileName, activeTool]);

    useFocusEffect(
        useCallback(() => {
            loadSettings();
            setIsProcessing(false);
            setStatus('');
        }, [])
    );

    const loadSettings = async () => {
        const defaultMode = await SettingsStorage.getDefaultMode();
        setConversionMode(defaultMode);

        const hasLaunchedV2 = await AsyncStorage.getItem(HAS_LAUNCHED_KEY);
        const hasLaunchedV1 = await AsyncStorage.getItem('has_launched_v1');
        const savedLanguage = await AsyncStorage.getItem('language');
        const hasAgreed = await AsyncStorage.getItem(HAS_AGREED_KEY);

        const alreadyLaunched = hasLaunchedV2 === 'true' || hasLaunchedV1 === 'true' || !!savedLanguage;

        if (!alreadyLaunched) {
            setIsFirstLaunch(true);
            setShowLanguageModal(true);
        } else {
            if (hasLaunchedV2 !== 'true') {
                await AsyncStorage.setItem(HAS_LAUNCHED_KEY, 'true');
            }
            if (hasAgreed !== 'true') {
                setShowPrivacyModal(true);
            }
        }
    };

    const handleLanguageModalClose = async () => {
        await AsyncStorage.setItem(HAS_LAUNCHED_KEY, 'true');
        await AsyncStorage.setItem('has_launched_v1', 'true');
        setShowLanguageModal(false);
        setIsFirstLaunch(false);

        const hasAgreed = await AsyncStorage.getItem(HAS_AGREED_KEY);
        if (hasAgreed !== 'true') {
            setShowPrivacyModal(true);
        }
    };

    const handlePrivacyAgree = async () => {
        await AsyncStorage.setItem(HAS_AGREED_KEY, 'true');
        setShowPrivacyModal(false);
    };

    const updateOutputFilename = async (originalName: string, tool: ToolType) => {
        const baseName = originalName.replace(/\.pdf$/i, '');
        const suffix = await SettingsStorage.getSuffix();

        switch (tool) {
            case 'darkmode':
                setOutputFilename(`${baseName}${suffix}.pdf`);
                break;
            case 'unlock':
                setOutputFilename(`${baseName}_unlocked.pdf`);
                break;
            case 'protect':
                setOutputFilename(`${baseName}_protected.pdf`);
                break;
            case 'merge':
                setOutputFilename(`merged_${Date.now()}.pdf`);
                break;
            case 'split':
                setOutputFilename(`${baseName}_extracted.pdf`);
                break;
            case 'rotate':
                setOutputFilename(`${baseName}_rotated.pdf`);
                break;
        }
    };

    const handleSelectTool = (tool: ToolType) => {
        setActiveTool(tool);
        if (selectedFiles.length > 0) {
            updateOutputFilename(selectedFiles[0].name, tool);
        }
        setStatus('');
        // Smooth scroll to top when changing tool so user never gets lost
        scrollRef.current?.scrollTo({ y: 0, animated: true });
    };

    const pickDocument = async () => {
        try {
            const isMultiple = activeTool === 'merge' || activeTool === 'darkmode';
            const result = await DocumentPicker.getDocumentAsync({
                type: 'application/pdf',
                copyToCacheDirectory: true,
                multiple: isMultiple,
            });

            if (!result.canceled && result.assets && result.assets.length > 0) {
                const files = result.assets;
                if (isMultiple && activeTool === 'merge') {
                    const combined = [...selectedFiles, ...files];
                    setSelectedFiles(combined);
                    updateOutputFilename('merged.pdf', 'merge');
                } else if (isMultiple && activeTool === 'darkmode') {
                    const combined = [...selectedFiles, ...files];
                    setSelectedFiles(combined);
                    if (combined.length === 1) {
                        updateOutputFilename(combined[0].name, 'darkmode');
                    }
                } else {
                    setSelectedFiles([files[0]]);
                    updateOutputFilename(files[0].name, activeTool);
                }
            }
        } catch (err) {
            console.error(err);
            setStatus(t('errorPickingFile'));
        }
    };

    const removeFile = (index: number) => {
        const newFiles = selectedFiles.filter((_, i) => i !== index);
        setSelectedFiles(newFiles);
        if (newFiles.length > 0) {
            updateOutputFilename(newFiles[0].name, activeTool);
        } else {
            setOutputFilename('');
        }
    };

    // Execute Selected Tool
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

            switch (activeTool) {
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
                    if (!pageRangeInput.trim()) {
                        Alert.alert(t('error'), t('enterPageRange'));
                        setIsProcessing(false);
                        return;
                    }
                    result = await splitPdf(firstFile.uri, pageRangeInput, targetOutputName);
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
                    path: result.uri
                }).catch(console.error);

                setTimeout(() => {
                    setIsProcessing(false);
                    router.push({
                        pathname: '/result',
                        params: {
                            uri: result.uri,
                            filename: targetOutputName
                        }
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
                    results: JSON.stringify(results)
                }
            });
        }, 100);
    };

    const currentTool = TOOLS.find(t => t.id === activeTool) || TOOLS[0];

    const getExecuteButtonLabel = () => {
        if (selectedFiles.length > 1 && activeTool === 'darkmode') {
            return t('convertAll', { count: selectedFiles.length });
        }
        return t(currentTool.actionTextKey) || t('executeTool');
    };

    return (
        <View style={styles.container}>
            <LanguageSelector
                visible={showLanguageModal}
                onClose={handleLanguageModalClose}
                isFirstLaunch={isFirstLaunch}
            />
            <PrivacyPolicyModal
                visible={showPrivacyModal}
                isInitial={true}
                onAgree={handlePrivacyAgree}
                onClose={() => setShowPrivacyModal(false)}
            />

            <KeyboardAvoidingView
                style={{ flex: 1 }}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                {/* Modern App Header */}
                <View style={[styles.topHeader, { paddingTop: Math.max(insets.top, 16) }]}>
                    <View style={styles.topHeaderLeft}>
                        <View style={styles.brandIconWrapper}>
                            <Ionicons name="sparkles" size={16} color="#00D9FF" />
                        </View>
                        <View>
                            <Text style={styles.brandTitle}>PDF Studio</Text>
                            <Text style={styles.brandSubtitle}>{t(currentTool.titleKey)}</Text>
                        </View>
                    </View>
                    <TouchableOpacity
                        style={styles.headerIconButton}
                        onPress={() => router.push('/explore')}
                        activeOpacity={0.7}
                    >
                        <Ionicons name="settings-outline" size={20} color="#94A3B8" />
                    </TouchableOpacity>
                </View>

                {/* Horizontal Tool Selector Bar */}
                <View style={styles.toolBarWrapper}>
                    <ScrollView
                        ref={toolScrollRef}
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.toolBarScroll}
                    >
                        {TOOLS.map((tool) => {
                            const isSelected = activeTool === tool.id;
                            return (
                                <TouchableOpacity
                                    key={tool.id}
                                    style={[
                                        styles.toolPill,
                                        isSelected && {
                                            backgroundColor: tool.color,
                                            borderColor: tool.color,
                                        }
                                    ]}
                                    onPress={() => handleSelectTool(tool.id)}
                                    activeOpacity={0.75}
                                >
                                    <Ionicons
                                        name={tool.icon}
                                        size={17}
                                        color={isSelected ? '#FFFFFF' : '#94A3B8'}
                                    />
                                    <Text style={[
                                        styles.toolPillText,
                                        isSelected && styles.toolPillTextActive
                                    ]}>
                                        {t(tool.titleKey)}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>

                {/* Main Workspace (Directly accessible without deep scrolling) */}
                <ScrollView
                    ref={scrollRef}
                    contentContainerStyle={styles.scrollContent}
                    keyboardShouldPersistTaps="handled"
                    automaticallyAdjustKeyboardInsets={true}
                    showsVerticalScrollIndicator={false}
                >
                    {/* Tool Description Bar */}
                    <View style={styles.toolDescBar}>
                        <View style={[styles.toolDescDot, { backgroundColor: currentTool.color }]} />
                        <Text style={styles.toolDescText}>{t(currentTool.descKey)}</Text>
                    </View>

                    {/* File Picker Zone */}
                    <TouchableOpacity
                        style={[
                            styles.dropZone,
                            selectedFiles.length > 0 && styles.dropZoneSelected,
                            isProcessing && { opacity: 0.6 }
                        ]}
                        onPress={pickDocument}
                        disabled={isProcessing}
                        activeOpacity={0.8}
                    >
                        <View style={[styles.dropZoneIcon, { backgroundColor: currentTool.color + '20' }]}>
                            <Ionicons
                                name={selectedFiles.length > 0 ? 'document-text' : 'cloud-upload-outline'}
                                size={32}
                                color={currentTool.color}
                            />
                        </View>
                        <Text style={styles.dropZoneTitle}>
                            {selectedFiles.length > 0
                                ? (activeTool === 'merge' ? t('addMorePdf') : t('selectedFile'))
                                : (activeTool === 'merge' ? t('selectPdfMulti') : t('selectPdf'))}
                        </Text>
                        <Text style={styles.dropZoneSub}>
                            {selectedFiles.length > 0
                                ? (activeTool === 'merge' ? 'タップしてファイルを追加' : '別のファイルを選択するにはタップ')
                                : '端末内のPDFファイルをタップして選択'}
                        </Text>
                    </TouchableOpacity>

                    {/* Selected Files List */}
                    {selectedFiles.length > 0 && (
                        <View style={styles.selectedFilesContainer}>
                            {selectedFiles.map((file, idx) => (
                                <View key={idx} style={styles.fileRow}>
                                    <View style={styles.fileRowLeft}>
                                        <View style={styles.fileBadge}>
                                            <Ionicons name="document-text-outline" size={18} color="#00D9FF" />
                                        </View>
                                        <View style={styles.fileMeta}>
                                            <Text style={styles.fileRowName} numberOfLines={1}>
                                                {file.name}
                                            </Text>
                                            {file.size != null && file.size > 0 && (
                                                <Text style={styles.fileRowSize}>
                                                    {(file.size / (1024 * 1024)).toFixed(2)} MB
                                                </Text>
                                            )}
                                        </View>
                                    </View>
                                    <TouchableOpacity
                                        onPress={() => removeFile(idx)}
                                        style={styles.fileRemoveBtn}
                                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                    >
                                        <Ionicons name="close" size={18} color="#94A3B8" />
                                    </TouchableOpacity>
                                </View>
                            ))}
                        </View>
                    )}

                    {/* Tool Specific Options Section */}
                    {activeTool === 'darkmode' && (
                        <View style={styles.optionsBlock}>
                            <Text style={styles.sectionHeading}>{t('conversionMode')}</Text>
                            <View style={styles.segmentedControl}>
                                <TouchableOpacity
                                    style={[
                                        styles.segmentItem,
                                        conversionMode === 'smart' && styles.segmentItemActive
                                    ]}
                                    onPress={() => setConversionMode('smart')}
                                    activeOpacity={0.8}
                                >
                                    <Text style={[
                                        styles.segmentText,
                                        conversionMode === 'smart' && styles.segmentTextActive
                                    ]}>
                                        {t('modeSmart').split('(')[0].trim()}
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[
                                        styles.segmentItem,
                                        conversionMode === 'standard' && styles.segmentItemActive
                                    ]}
                                    onPress={() => setConversionMode('standard')}
                                    activeOpacity={0.8}
                                >
                                    <Text style={[
                                        styles.segmentText,
                                        conversionMode === 'standard' && styles.segmentTextActive
                                    ]}>
                                        {t('modeStandard').split('(')[0].trim()}
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[
                                        styles.segmentItem,
                                        conversionMode === 'raster' && styles.segmentItemActive
                                    ]}
                                    onPress={() => setConversionMode('raster')}
                                    activeOpacity={0.8}
                                >
                                    <Text style={[
                                        styles.segmentText,
                                        conversionMode === 'raster' && styles.segmentTextActive
                                    ]}>
                                        {t('modeRaster').split('(')[0].trim()}
                                    </Text>
                                </TouchableOpacity>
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

                    {(activeTool === 'unlock' || activeTool === 'protect') && (
                        <View style={styles.optionsBlock}>
                            <Text style={styles.sectionHeading}>{t('passwordLabel')}</Text>
                            <View style={styles.inputWithIcon}>
                                <Ionicons name="key-outline" size={18} color="#64748B" style={{ marginRight: 10 }} />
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

                    {activeTool === 'split' && (
                        <View style={styles.optionsBlock}>
                            <Text style={styles.sectionHeading}>{t('pageRangeLabel')}</Text>
                            <View style={styles.inputWithIcon}>
                                <Ionicons name="cut-outline" size={18} color="#64748B" style={{ marginRight: 10 }} />
                                <TextInput
                                    style={styles.inputInner}
                                    value={pageRangeInput}
                                    onChangeText={setPageRangeInput}
                                    placeholder={t('pageRangePlaceholder')}
                                    placeholderTextColor="#64748B"
                                />
                            </View>
                            <Text style={styles.fieldHint}>{t('pageRangeHint')}</Text>
                        </View>
                    )}

                    {activeTool === 'rotate' && (
                        <View style={styles.optionsBlock}>
                            <Text style={styles.sectionHeading}>{t('rotationLabel')}</Text>
                            <View style={styles.segmentedControl}>
                                {[90, 180, 270].map((deg) => (
                                    <TouchableOpacity
                                        key={deg}
                                        style={[
                                            styles.segmentItem,
                                            rotationAngle === deg && styles.segmentItemActive
                                        ]}
                                        onPress={() => setRotationAngle(deg as any)}
                                        activeOpacity={0.8}
                                    >
                                        <Text style={[
                                            styles.segmentText,
                                            rotationAngle === deg && styles.segmentTextActive
                                        ]}>
                                            +{deg}°
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </View>
                    )}

                    {/* Output Filename Configuration */}
                    <View style={styles.optionsBlock}>
                        <Text style={styles.sectionHeading}>{t('outputFilename')}</Text>
                        <View style={styles.inputWithIcon}>
                            <Ionicons name="pencil-outline" size={18} color="#64748B" style={{ marginRight: 10 }} />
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

                    {/* Execution Action Button */}
                    <TouchableOpacity
                        style={[
                            styles.primaryButton,
                            { backgroundColor: currentTool.color },
                            (selectedFiles.length === 0 || isProcessing) && styles.primaryButtonDisabled
                        ]}
                        onPress={handleExecute}
                        disabled={selectedFiles.length === 0 || isProcessing}
                        activeOpacity={0.85}
                    >
                        {isProcessing ? (
                            <View style={styles.processingRow}>
                                <ActivityIndicator size="small" color="#FFFFFF" />
                                <Text style={styles.primaryButtonText}>{status || t('processing')}</Text>
                            </View>
                        ) : (
                            <View style={styles.processingRow}>
                                <Ionicons name={currentTool.icon} size={20} color="#FFFFFF" />
                                <Text style={styles.primaryButtonText}>
                                    {getExecuteButtonLabel()}
                                </Text>
                            </View>
                        )}
                    </TouchableOpacity>

                    {status ? <Text style={styles.statusLabel}>{status}</Text> : null}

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
    topHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingBottom: 14,
        backgroundColor: '#0E1117',
    },
    topHeaderLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    brandIconWrapper: {
        width: 36,
        height: 36,
        borderRadius: 10,
        backgroundColor: '#161B26',
        justifyContent: 'center',
        alignItems: 'center',
    },
    brandTitle: {
        fontSize: 18,
        fontWeight: '800',
        color: '#FFFFFF',
        letterSpacing: -0.3,
    },
    brandSubtitle: {
        fontSize: 12,
        color: '#64748B',
        marginTop: 1,
        fontWeight: '500',
    },
    headerIconButton: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: '#161B26',
        justifyContent: 'center',
        alignItems: 'center',
    },
    toolBarWrapper: {
        borderBottomWidth: 1,
        borderBottomColor: '#1A1F2C',
        paddingBottom: 12,
        backgroundColor: '#0E1117',
    },
    toolBarScroll: {
        paddingHorizontal: 16,
        gap: 8,
    },
    toolPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: 20,
        backgroundColor: '#161B26',
        borderWidth: 1,
        borderColor: '#232938',
    },
    toolPillText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#94A3B8',
    },
    toolPillTextActive: {
        color: '#FFFFFF',
        fontWeight: '700',
    },
    scrollContent: {
        paddingHorizontal: 16,
        paddingTop: 16,
        paddingBottom: 40,
    },
    toolDescBar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 16,
        paddingHorizontal: 4,
    },
    toolDescDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    toolDescText: {
        fontSize: 13,
        color: '#94A3B8',
        lineHeight: 18,
    },
    dropZone: {
        backgroundColor: '#151922',
        borderRadius: 16,
        paddingVertical: 28,
        paddingHorizontal: 20,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: '#232938',
        borderStyle: 'dashed',
        marginBottom: 16,
    },
    dropZoneSelected: {
        borderColor: '#2D3748',
        borderStyle: 'solid',
        paddingVertical: 18,
    },
    dropZoneIcon: {
        width: 56,
        height: 56,
        borderRadius: 28,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 10,
    },
    dropZoneTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
        marginBottom: 4,
    },
    dropZoneSub: {
        fontSize: 12,
        color: '#64748B',
    },
    selectedFilesContainer: {
        gap: 8,
        marginBottom: 16,
    },
    fileRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: '#151922',
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderWidth: 1,
        borderColor: '#232938',
    },
    fileRowLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        gap: 12,
        marginRight: 10,
    },
    fileBadge: {
        width: 32,
        height: 32,
        borderRadius: 8,
        backgroundColor: '#1A2130',
        justifyContent: 'center',
        alignItems: 'center',
    },
    fileMeta: {
        flex: 1,
    },
    fileRowName: {
        color: '#F1F5F9',
        fontSize: 14,
        fontWeight: '600',
    },
    fileRowSize: {
        color: '#64748B',
        fontSize: 11,
        marginTop: 2,
    },
    fileRemoveBtn: {
        padding: 4,
    },
    optionsBlock: {
        marginBottom: 16,
    },
    sectionHeading: {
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
    primaryButton: {
        borderRadius: 14,
        height: 54,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 8,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
        elevation: 4,
    },
    primaryButtonDisabled: {
        backgroundColor: '#1E232F !important' as any,
        opacity: 0.5,
    },
    primaryButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '700',
        letterSpacing: 0.2,
    },
    processingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    statusLabel: {
        marginTop: 12,
        fontSize: 12,
        color: '#94A3B8',
        textAlign: 'center',
    },
});
