import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useShareIntent } from 'expo-share-intent';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LanguageSelector } from '../../components/LanguageSelector';
import { PrivacyPolicyModal } from '../../components/PrivacyPolicyModal';
import { HistoryItem, SettingsStorage } from '../../utils/settingsStorage';

const HAS_LAUNCHED_KEY = 'has_launched_v2';
const HAS_AGREED_KEY = 'has_agreed_privacy_v2';

export type ToolType = 'darkmode' | 'pdf2image' | 'unlock' | 'protect' | 'merge' | 'split' | 'rotate';

interface ToolCardItem {
    id: ToolType;
    icon: keyof typeof Ionicons.glyphMap;
    titleKey: string;
    descKey: string;
    color: string;
    tag?: string;
}

const TOOLS: ToolCardItem[] = [
    {
        id: 'darkmode',
        icon: 'moon',
        titleKey: 'toolDarkMode',
        descKey: 'toolDarkModeDesc',
        color: '#6C5CE7',
        tag: '人気',
    },
    {
        id: 'pdf2image',
        icon: 'images',
        titleKey: 'toolPdfToImage',
        descKey: 'toolPdfToImageDesc',
        color: '#00B894',
        tag: 'プレビュー',
    },
    {
        id: 'unlock',
        icon: 'lock-open',
        titleKey: 'toolUnlock',
        descKey: 'toolUnlockDesc',
        color: '#00CEC9',
    },
    {
        id: 'protect',
        icon: 'lock-closed',
        titleKey: 'toolProtect',
        descKey: 'toolProtectDesc',
        color: '#E17055',
    },
    {
        id: 'merge',
        icon: 'documents',
        titleKey: 'toolMerge',
        descKey: 'toolMergeDesc',
        color: '#0984E3',
        tag: '複数可',
    },
    {
        id: 'split',
        icon: 'cut',
        titleKey: 'toolSplit',
        descKey: 'toolSplitDesc',
        color: '#FD79A8',
        tag: 'プレビュー',
    },
    {
        id: 'rotate',
        icon: 'refresh',
        titleKey: 'toolRotate',
        descKey: 'toolRotateDesc',
        color: '#FDCB6E',
    },
];

export default function HomeScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();

    const params = useLocalSearchParams<{ sharedFileUri?: string; sharedFileName?: string }>();
    const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent({
        debug: __DEV__,
        resetOnBackground: true,
    });

    // Modals
    const [showLanguageModal, setShowLanguageModal] = useState(false);
    const [showPrivacyModal, setShowPrivacyModal] = useState(false);
    const [isFirstLaunch, setIsFirstLaunch] = useState(false);
    const [recentHistory, setRecentHistory] = useState<HistoryItem[]>([]);

    // Handle Share Intent: If a PDF is shared to the app, redirect directly to darkmode tool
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
            const valid = sharedFiles.find((f: any) =>
                f.mimeType === 'application/pdf' ||
                f.fileName?.toLowerCase().endsWith('.pdf') ||
                f.filePath?.toLowerCase().endsWith('.pdf') ||
                f.path?.toLowerCase().endsWith('.pdf')
            );

            if (valid) {
                const uri = valid.contentUri || valid.filePath || valid.path;
                const name = valid.fileName || `shared_${Date.now()}.pdf`;
                resetShareIntent();
                router.push({
                    pathname: '/tool' as any,
                    params: { id: 'darkmode', sharedFileUri: uri, sharedFileName: name },
                });
            }
        }
    }, [hasShareIntent, shareIntent, resetShareIntent]);

    // Handle ACTION_VIEW redirect
    useEffect(() => {
        if (params.sharedFileUri && params.sharedFileName) {
            router.push({
                pathname: '/tool' as any,
                params: {
                    id: 'darkmode',
                    sharedFileUri: params.sharedFileUri,
                    sharedFileName: params.sharedFileName,
                },
            });
        }
    }, [params.sharedFileUri, params.sharedFileName]);

    useFocusEffect(
        useCallback(() => {
            loadInitialSettings();
            loadHistory();
        }, [])
    );

    const loadInitialSettings = async () => {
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

    const loadHistory = async () => {
        const history = await SettingsStorage.getHistory();
        setRecentHistory(history.slice(0, 3));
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

    const handleOpenTool = (toolId: ToolType) => {
        router.push({
            pathname: '/tool' as any,
            params: { id: toolId },
        });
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

            {/* Top Brand Header */}
            <View style={[styles.topHeader, { paddingTop: Math.max(insets.top, 16) }]}>
                <View style={styles.brandContainer}>
                    <View style={styles.brandIcon}>
                        <Ionicons name="sparkles" size={18} color="#00D9FF" />
                    </View>
                    <View>
                        <Text style={styles.brandTitle}>PDF Studio</Text>
                        <Text style={styles.brandSubtitle}>{t('appHeaderSubtitle')}</Text>
                    </View>
                </View>
                <TouchableOpacity
                    style={styles.settingsButton}
                    onPress={() => router.push('/explore')}
                    activeOpacity={0.7}
                >
                    <Ionicons name="settings-outline" size={20} color="#94A3B8" />
                </TouchableOpacity>
            </View>

            <ScrollView
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
            >
                {/* Section Title */}
                <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>ツール一覧</Text>
                    <Text style={styles.sectionSubtitle}>使いたい機能を選択してください</Text>
                </View>

                {/* 2-Column Grid Block Layout */}
                <View style={styles.toolsGrid}>
                    {TOOLS.map((tool) => (
                        <TouchableOpacity
                            key={tool.id}
                            style={styles.toolCard}
                            onPress={() => handleOpenTool(tool.id)}
                            activeOpacity={0.75}
                        >
                            <View style={styles.cardTopRow}>
                                <View style={[styles.toolIconWrapper, { backgroundColor: tool.color + '22' }]}>
                                    <Ionicons name={tool.icon} size={24} color={tool.color} />
                                </View>
                                {tool.tag && (
                                    <View style={[styles.tagBadge, { backgroundColor: tool.color + '25' }]}>
                                        <Text style={[styles.tagText, { color: tool.color }]}>{tool.tag}</Text>
                                    </View>
                                )}
                            </View>
                            <Text style={styles.toolTitle}>{t(tool.titleKey)}</Text>
                            <Text style={styles.toolDesc} numberOfLines={2}>
                                {t(tool.descKey)}
                            </Text>
                            <View style={styles.cardArrow}>
                                <Ionicons name="arrow-forward" size={14} color="#64748B" />
                            </View>
                        </TouchableOpacity>
                    ))}
                </View>

                {/* Recent History Quick Section */}
                {recentHistory.length > 0 && (
                    <View style={styles.historySection}>
                        <View style={styles.historyHeader}>
                            <Text style={styles.historyTitle}>{t('conversionHistory')}</Text>
                            <TouchableOpacity onPress={() => router.push('/explore')}>
                                <Text style={styles.historyMoreText}>すべて見る</Text>
                            </TouchableOpacity>
                        </View>
                        {recentHistory.map((item, idx) => (
                            <TouchableOpacity
                                key={idx}
                                style={styles.historyItem}
                                onPress={() => router.push('/explore')}
                            >
                                <Ionicons name="document-text-outline" size={18} color="#00D9FF" />
                                <Text style={styles.historyName} numberOfLines={1}>
                                    {item.filename}
                                </Text>
                                <Ionicons name="chevron-forward" size={16} color="#64748B" />
                            </TouchableOpacity>
                        ))}
                    </View>
                )}

                <View style={{ height: 40 }} />
            </ScrollView>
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
        paddingBottom: 16,
        backgroundColor: '#0E1117',
    },
    brandContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    brandIcon: {
        width: 38,
        height: 38,
        borderRadius: 11,
        backgroundColor: '#161B26',
        justifyContent: 'center',
        alignItems: 'center',
    },
    brandTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: '#FFFFFF',
        letterSpacing: -0.3,
    },
    brandSubtitle: {
        fontSize: 12,
        color: '#64748B',
        marginTop: 1,
    },
    settingsButton: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: '#161B26',
        justifyContent: 'center',
        alignItems: 'center',
    },
    scrollContent: {
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: 40,
    },
    sectionHeader: {
        marginBottom: 16,
        paddingHorizontal: 2,
    },
    sectionTitle: {
        fontSize: 14,
        fontWeight: '700',
        color: '#CBD5E1',
        textTransform: 'uppercase',
        letterSpacing: 0.8,
    },
    sectionSubtitle: {
        fontSize: 12,
        color: '#64748B',
        marginTop: 2,
    },
    toolsGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
        justifyContent: 'space-between',
    },
    toolCard: {
        width: '48%',
        backgroundColor: '#151922',
        borderRadius: 18,
        padding: 16,
        borderWidth: 1,
        borderColor: '#232938',
        position: 'relative',
        minHeight: 140,
        justifyContent: 'space-between',
    },
    cardTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 10,
    },
    toolIconWrapper: {
        width: 44,
        height: 44,
        borderRadius: 13,
        justifyContent: 'center',
        alignItems: 'center',
    },
    tagBadge: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 8,
    },
    tagText: {
        fontSize: 10,
        fontWeight: '700',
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
        marginBottom: 8,
    },
    cardArrow: {
        alignSelf: 'flex-end',
    },
    historySection: {
        marginTop: 28,
        backgroundColor: '#151922',
        borderRadius: 16,
        padding: 16,
        borderWidth: 1,
        borderColor: '#232938',
    },
    historyHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 12,
    },
    historyTitle: {
        fontSize: 13,
        fontWeight: '700',
        color: '#94A3B8',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    },
    historyMoreText: {
        fontSize: 12,
        color: '#00D9FF',
        fontWeight: '600',
    },
    historyItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 10,
        borderTopWidth: 1,
        borderTopColor: '#1F2533',
    },
    historyName: {
        flex: 1,
        fontSize: 13,
        color: '#E2E8F0',
    },
});
