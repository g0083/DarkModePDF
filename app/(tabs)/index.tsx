import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useShareIntent } from 'expo-share-intent';
import React, { useCallback, useEffect, useState } from 'react';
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
}

const TOOLS: ToolItem[] = [
    { id: 'darkmode', icon: 'moon', titleKey: 'toolDarkMode', descKey: 'toolDarkModeDesc', color: '#6C5CE7' },
    { id: 'unlock', icon: 'lock-open', titleKey: 'toolUnlock', descKey: 'toolUnlockDesc', color: '#00CEC9' },
    { id: 'protect', icon: 'lock-closed', titleKey: 'toolProtect', descKey: 'toolProtectDesc', color: '#E17055' },
    { id: 'merge', icon: 'documents', titleKey: 'toolMerge', descKey: 'toolMergeDesc', color: '#0984E3' },
    { id: 'split', icon: 'cut', titleKey: 'toolSplit', descKey: 'toolSplitDesc', color: '#FD79A8' },
    { id: 'rotate', icon: 'refresh', titleKey: 'toolRotate', descKey: 'toolRotateDesc', color: '#FDCB6E' },
];

export default function HomeScreen() {
    const { t } = useTranslation();
    const router = useRouter();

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
            // Ensure flag is persisted so it won't ask again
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
                        // Batch Dark Mode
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
                <ScrollView
                    contentContainerStyle={styles.scrollContent}
                    keyboardShouldPersistTaps="handled"
                    automaticallyAdjustKeyboardInsets={true}
                    showsVerticalScrollIndicator={false}
                >
                {/* Dashboard Header */}
                <View style={styles.header}>
                    <View style={styles.headerBadge}>
                        <Ionicons name="sparkles" size={14} color="#00D9FF" />
                        <Text style={styles.headerBadgeText}>PDF Studio</Text>
                    </View>
                    <Text style={styles.headerTitle}>{t('appHeaderTitle')}</Text>
                    <Text style={styles.headerSubtitle}>{t('appHeaderSubtitle')}</Text>
                </View>

                {/* Toolbox Grid */}
                <View style={styles.toolboxContainer}>
                    <Text style={styles.sectionTitle}>Tools</Text>
                    <View style={styles.toolboxGrid}>
                        {TOOLS.map((tool) => {
                            const isSelected = activeTool === tool.id;
                            return (
                                <TouchableOpacity
                                    key={tool.id}
                                    style={[
                                        styles.toolCard,
                                        isSelected && styles.toolCardActive,
                                        isSelected && { borderColor: tool.color }
                                    ]}
                                    onPress={() => handleSelectTool(tool.id)}
                                    activeOpacity={0.8}
                                >
                                    <View style={[styles.toolIconWrapper, { backgroundColor: tool.color + '22' }]}>
                                        <Ionicons name={tool.icon} size={24} color={tool.color} />
                                    </View>
                                    <Text style={[styles.toolTitle, isSelected && { color: tool.color }]}>
                                        {t(tool.titleKey)}
                                    </Text>
                                    <Text style={styles.toolDesc} numberOfLines={2}>
                                        {t(tool.descKey)}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                </View>

                {/* Selected Tool Configuration Card */}
                <View style={styles.configCard}>
                    <View style={styles.configHeader}>
                        <View style={[styles.activeIndicator, { backgroundColor: TOOLS.find(t => t.id === activeTool)?.color }]} />
                        <Text style={styles.configTitle}>
                            {t(TOOLS.find(t => t.id === activeTool)?.titleKey || '')}
                        </Text>
                    </View>

                    {/* File Picker Section */}
                    <TouchableOpacity style={[styles.pickerButton, isProcessing && { opacity: 0.5 }]} onPress={pickDocument} disabled={isProcessing}>
                        <Ionicons name="document-attach-outline" size={24} color="#00D9FF" />
                        <Text style={styles.pickerButtonText}>
                            {selectedFiles.length > 0
                                ? (activeTool === 'merge' ? t('addMorePdf') : 'Change PDF File')
                                : (activeTool === 'merge' ? t('selectPdfMulti') : t('selectPdf'))}
                        </Text>
                    </TouchableOpacity>

                    {/* Selected Files List */}
                    {selectedFiles.length > 0 && (
                        <View style={styles.filesList}>
                            {selectedFiles.map((file, idx) => (
                                <View key={idx} style={styles.fileItem}>
                                    <Ionicons name="document-text" size={20} color="#00D9FF" />
                                    <Text style={styles.fileName} numberOfLines={1}>{file.name}</Text>
                                    <TouchableOpacity onPress={() => removeFile(idx)} style={styles.removeBtn}>
                                        <Ionicons name="close-circle" size={20} color="#FF6B6B" />
                                    </TouchableOpacity>
                                </View>
                            ))}
                        </View>
                    )}

                    {/* Tool Specific Options */}
                    {activeTool === 'darkmode' && (
                        <View style={styles.optionSection}>
                            <Text style={styles.optionLabel}>{t('conversionMode')}</Text>
                            <View style={styles.modeRow}>
                                <TouchableOpacity
                                    style={[styles.modeChip, conversionMode === 'smart' && styles.modeChipActive]}
                                    onPress={() => setConversionMode('smart')}
                                >
                                    <Text style={[styles.modeChipText, conversionMode === 'smart' && styles.modeChipTextActive]}>
                                        {t('modeSmart').split('(')[0].trim()}
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[styles.modeChip, conversionMode === 'standard' && styles.modeChipActive]}
                                    onPress={() => setConversionMode('standard')}
                                >
                                    <Text style={[styles.modeChipText, conversionMode === 'standard' && styles.modeChipTextActive]}>
                                        {t('modeStandard').split('(')[0].trim()}
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[styles.modeChip, conversionMode === 'raster' && styles.modeChipActive]}
                                    onPress={() => setConversionMode('raster')}
                                >
                                    <Text style={[styles.modeChipText, conversionMode === 'raster' && styles.modeChipTextActive]}>
                                        {t('modeRaster').split('(')[0].trim()}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        </View>
                    )}

                    {(activeTool === 'unlock' || activeTool === 'protect') && (
                        <View style={styles.optionSection}>
                            <Text style={styles.optionLabel}>{t('passwordLabel')}</Text>
                            <TextInput
                                style={styles.textInput}
                                value={passwordInput}
                                onChangeText={setPasswordInput}
                                placeholder={t('passwordPlaceholder')}
                                placeholderTextColor="#666"
                                secureTextEntry
                            />
                        </View>
                    )}

                    {activeTool === 'split' && (
                        <View style={styles.optionSection}>
                            <Text style={styles.optionLabel}>{t('pageRangeLabel')}</Text>
                            <TextInput
                                style={styles.textInput}
                                value={pageRangeInput}
                                onChangeText={setPageRangeInput}
                                placeholder={t('pageRangePlaceholder')}
                                placeholderTextColor="#666"
                            />
                            <Text style={styles.hintText}>{t('pageRangeHint')}</Text>
                        </View>
                    )}

                    {activeTool === 'rotate' && (
                        <View style={styles.optionSection}>
                            <Text style={styles.optionLabel}>{t('rotationLabel')}</Text>
                            <View style={styles.modeRow}>
                                {[90, 180, 270].map((deg) => (
                                    <TouchableOpacity
                                        key={deg}
                                        style={[styles.modeChip, rotationAngle === deg && styles.modeChipActive]}
                                        onPress={() => setRotationAngle(deg as any)}
                                    >
                                        <Text style={[styles.modeChipText, rotationAngle === deg && styles.modeChipTextActive]}>
                                            +{deg}°
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </View>
                    )}

                    {/* Output Filename */}
                    {selectedFiles.length > 0 && (
                        <View style={styles.optionSection}>
                            <Text style={styles.optionLabel}>{t('outputFilename')}</Text>
                            <TextInput
                                style={styles.textInput}
                                value={outputFilename}
                                onChangeText={setOutputFilename}
                                placeholder="output.pdf"
                                placeholderTextColor="#666"
                                returnKeyType="done"
                                blurOnSubmit={true}
                            />
                        </View>
                    )}

                    {/* Execute Action Button */}
                    <TouchableOpacity
                        style={[
                            styles.executeButton,
                            (selectedFiles.length === 0 || isProcessing) && styles.executeButtonDisabled
                        ]}
                        onPress={handleExecute}
                        disabled={selectedFiles.length === 0 || isProcessing}
                    >
                        {isProcessing ? (
                            <View style={styles.processingRow}>
                                <ActivityIndicator color="#FFFFFF" size="small" />
                                <Text style={styles.executeButtonText}>{t('processing')}</Text>
                            </View>
                        ) : (
                            <Text style={styles.executeButtonText}>{t('executeTool')}</Text>
                        )}
                    </TouchableOpacity>

                    {status ? <Text style={styles.statusText}>{status}</Text> : null}
                </View>
                <View style={{ height: 60 }} />
                </ScrollView>
            </KeyboardAvoidingView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#0F1117',
    },
    scrollContent: {
        paddingTop: 50,
        paddingHorizontal: 20,
        paddingBottom: 150,
    },
    header: {
        marginBottom: 25,
    },
    headerBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: 'rgba(0, 217, 255, 0.1)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 20,
        alignSelf: 'flex-start',
        marginBottom: 8,
    },
    headerBadgeText: {
        color: '#00D9FF',
        fontSize: 12,
        fontWeight: 'bold',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    },
    headerTitle: {
        fontSize: 28,
        fontWeight: '800',
        color: '#FFFFFF',
        letterSpacing: -0.5,
    },
    headerSubtitle: {
        fontSize: 14,
        color: '#8E9BAE',
        marginTop: 4,
    },
    toolboxContainer: {
        marginBottom: 25,
    },
    sectionTitle: {
        fontSize: 13,
        fontWeight: '700',
        color: '#636E72',
        textTransform: 'uppercase',
        letterSpacing: 1,
        marginBottom: 12,
    },
    toolboxGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
        justifyContent: 'space-between',
    },
    toolCard: {
        width: '48%',
        backgroundColor: '#1A1D26',
        borderRadius: 16,
        padding: 16,
        borderWidth: 1.5,
        borderColor: '#242A38',
    },
    toolCardActive: {
        backgroundColor: '#1E2330',
        borderWidth: 1.5,
    },
    toolIconWrapper: {
        width: 44,
        height: 44,
        borderRadius: 12,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 10,
    },
    toolTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
        marginBottom: 4,
    },
    toolDesc: {
        fontSize: 11,
        color: '#8E9BAE',
        lineHeight: 15,
    },
    configCard: {
        backgroundColor: '#1A1D26',
        borderRadius: 20,
        padding: 20,
        borderWidth: 1,
        borderColor: '#242A38',
    },
    configHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        marginBottom: 16,
    },
    activeIndicator: {
        width: 8,
        height: 8,
        borderRadius: 4,
    },
    configTitle: {
        fontSize: 18,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    pickerButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        backgroundColor: '#242A38',
        paddingVertical: 14,
        paddingHorizontal: 20,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: '#2D3545',
        borderStyle: 'dashed',
        marginBottom: 14,
    },
    pickerButtonText: {
        color: '#00D9FF',
        fontSize: 15,
        fontWeight: '600',
    },
    filesList: {
        gap: 8,
        marginBottom: 16,
    },
    fileItem: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#12151D',
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 10,
        gap: 10,
    },
    fileName: {
        flex: 1,
        color: '#E0E6ED',
        fontSize: 13,
    },
    removeBtn: {
        padding: 2,
    },
    optionSection: {
        marginTop: 14,
    },
    optionLabel: {
        fontSize: 13,
        fontWeight: '600',
        color: '#8E9BAE',
        marginBottom: 8,
    },
    modeRow: {
        flexDirection: 'row',
        gap: 8,
    },
    modeChip: {
        flex: 1,
        backgroundColor: '#12151D',
        paddingVertical: 10,
        borderRadius: 10,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#242A38',
    },
    modeChipActive: {
        backgroundColor: '#00D9FF',
        borderColor: '#00D9FF',
    },
    modeChipText: {
        color: '#8E9BAE',
        fontSize: 13,
        fontWeight: '600',
    },
    modeChipTextActive: {
        color: '#0F1117',
        fontWeight: '700',
    },
    textInput: {
        backgroundColor: '#12151D',
        borderRadius: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        color: '#FFFFFF',
        fontSize: 14,
        borderWidth: 1,
        borderColor: '#242A38',
    },
    hintText: {
        fontSize: 11,
        color: '#636E72',
        marginTop: 4,
    },
    executeButton: {
        backgroundColor: '#00D9FF',
        borderRadius: 14,
        paddingVertical: 16,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 20,
    },
    executeButtonDisabled: {
        backgroundColor: '#242A38',
        opacity: 0.6,
    },
    executeButtonText: {
        color: '#0F1117',
        fontSize: 16,
        fontWeight: '700',
    },
    processingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    statusText: {
        marginTop: 12,
        fontSize: 12,
        color: '#8E9BAE',
        textAlign: 'center',
    },
});
