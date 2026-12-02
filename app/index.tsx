import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useShareIntent } from 'expo-share-intent';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LanguageSelector } from '../components/LanguageSelector';
import { PrivacyPolicyModal } from '../components/PrivacyPolicyModal';
import { useAppTheme } from '../theme/ThemeContext';
import {
    BENTO_SECONDARY_TOOLS,
    iconSize,
    radius,
    spacing,
    TOOL_DEFINITIONS,
    type ToolType,
} from '../theme/tokens';
import { previewHistoryItem, shareHistoryItem } from '../utils/historyActions';
import { SettingsStorage, type HistoryItem } from '../utils/settingsStorage';

const HAS_LAUNCHED_KEY = 'has_launched_v2';
const HAS_AGREED_KEY = 'has_agreed_privacy_v2';

export default function HomeScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();

    const params = useLocalSearchParams<{ sharedFileUri?: string; sharedFileName?: string }>();
    const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent({
        debug: __DEV__,
        resetOnBackground: true,
    });

    const [showLanguageModal, setShowLanguageModal] = useState(false);
    const [showPrivacyModal, setShowPrivacyModal] = useState(false);
    const [isFirstLaunch, setIsFirstLaunch] = useState(false);
    const [recentHistory, setRecentHistory] = useState<HistoryItem[]>([]);

    useEffect(() => {
        const currentIntent = shareIntent as any;
        if (
            hasShareIntent &&
            currentIntent &&
            (currentIntent.type === 'file' ||
                currentIntent.type === 'media' ||
                currentIntent.type === 'application/pdf' ||
                currentIntent.type?.startsWith('application/') ||
                (currentIntent.files && currentIntent.files.length > 0))
        ) {
            const sharedFiles = (currentIntent.files || []) as any[];
            const valid = sharedFiles.find(
                (f: any) =>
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
    }, [hasShareIntent, shareIntent, resetShareIntent, router]);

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
    }, [params.sharedFileUri, params.sharedFileName, router]);

    const loadInitialSettings = useCallback(async () => {
        const hasLaunchedV2 = await AsyncStorage.getItem(HAS_LAUNCHED_KEY);
        const hasLaunchedV1 = await AsyncStorage.getItem('has_launched_v1');
        const savedLanguage = await AsyncStorage.getItem('language');
        const hasAgreed = await AsyncStorage.getItem(HAS_AGREED_KEY);

        const alreadyLaunched =
            hasLaunchedV2 === 'true' || hasLaunchedV1 === 'true' || !!savedLanguage;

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
    }, []);

    const loadHistory = useCallback(async () => {
        const history = await SettingsStorage.getHistory();
        setRecentHistory(history.slice(0, 3));
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadInitialSettings();
            loadHistory();
        }, [loadInitialSettings, loadHistory])
    );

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

    const handleOpenTool = useCallback(
        (toolId: ToolType) => {
            router.push({
                pathname: '/tool' as any,
                params: { id: toolId },
            });
        },
        [router]
    );

    const primaryTool = TOOL_DEFINITIONS.darkmode;

    const formatShortDate = (ts: number) => {
        const d = new Date(ts);
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const hh = String(d.getHours()).padStart(2, '0');
        const mi = String(d.getMinutes()).padStart(2, '0');
        return `${mm}/${dd} ${hh}:${mi}`;
    };

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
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

            {/* Swiss Minimal Top Header */}
            <View
                style={[
                    styles.topHeader,
                    {
                        paddingTop: Math.max(insets.top, spacing.lg),
                        backgroundColor: theme.background,
                        borderBottomColor: theme.border,
                    },
                ]}
            >
                <View style={styles.brandBlock}>
                    <View
                        style={[
                            styles.brandMark,
                            {
                                backgroundColor: theme.accent,
                            },
                        ]}
                    >
                        <Ionicons name="document-text" size={18} color={theme.accentOnColor} />
                    </View>
                    <View>
                        <Text style={[styles.brandTitle, { color: theme.text }]}>
                            {t('appHeaderTitle')}
                        </Text>
                        <Text style={[styles.brandSubtitle, { color: theme.textMuted }]}>
                            {t('appHeaderSubtitle')}
                        </Text>
                    </View>
                </View>

                <View style={styles.headerActions}>
                    <Pressable
                        onPress={() => router.push('/history' as any)}
                        accessibilityRole="button"
                        accessibilityLabel={t('historyTitle')}
                        hitSlop={6}
                        style={({ pressed }) => [
                            styles.headerIconBtn,
                            {
                                backgroundColor: pressed ? theme.surfacePressed : theme.surface,
                                borderColor: theme.border,
                            },
                        ]}
                    >
                        <Ionicons name="time-outline" size={iconSize.md} color={theme.text} />
                    </Pressable>
                    <Pressable
                        onPress={() => router.push('/settings' as any)}
                        accessibilityRole="button"
                        accessibilityLabel={t('settingsTitle')}
                        hitSlop={6}
                        style={({ pressed }) => [
                            styles.headerIconBtn,
                            {
                                backgroundColor: pressed ? theme.surfacePressed : theme.surface,
                                borderColor: theme.border,
                            },
                        ]}
                    >
                        <Ionicons name="settings-outline" size={iconSize.md} color={theme.text} />
                    </Pressable>
                </View>
            </View>

            <ScrollView
                contentContainerStyle={[
                    styles.scrollContent,
                    { paddingBottom: Math.max(insets.bottom, spacing.xxl) + spacing.lg },
                ]}
                showsVerticalScrollIndicator={false}
            >
                {/* Section Header */}
                <View style={styles.sectionHeader}>
                    <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                        {t('toolsSectionTitle')}
                    </Text>
                    <Text style={[styles.sectionSubtitle, { color: theme.textSecondary }]}>
                        {t('toolsSectionSubtitle')}
                    </Text>
                </View>

                {/* Hero Bento Card: Flagship Dark Mode */}
                <Pressable
                    onPress={() => handleOpenTool(primaryTool.id)}
                    accessibilityRole="button"
                    accessibilityLabel={t(primaryTool.titleKey)}
                    style={({ pressed }) => [
                        styles.heroCard,
                        {
                            backgroundColor: pressed ? theme.surfacePressed : theme.surface,
                            borderColor: theme.accentBorder,
                        },
                    ]}
                >
                    <View style={styles.heroTopRow}>
                        <View
                            style={[
                                styles.heroIconWell,
                                {
                                    backgroundColor: theme.accentSoft,
                                    borderColor: theme.accentBorder,
                                },
                            ]}
                        >
                            <Ionicons name={primaryTool.icon} size={iconSize.lg} color={theme.accent} />
                        </View>
                        {primaryTool.tagKey && (
                            <View
                                style={[
                                    styles.accentPill,
                                    {
                                        backgroundColor: theme.accentSoft,
                                        borderColor: theme.accentBorder,
                                    },
                                ]}
                            >
                                <Text style={[styles.accentPillText, { color: theme.accent }]}>
                                    {t(primaryTool.tagKey)}
                                </Text>
                            </View>
                        )}
                    </View>

                    <View style={styles.heroBody}>
                        <View style={styles.heroTextCol}>
                            <Text style={[styles.heroTitle, { color: theme.text }]}>
                                {t(primaryTool.titleKey)}
                            </Text>
                            <Text style={[styles.heroDesc, { color: theme.textSecondary }]}>
                                {t(primaryTool.descKey)}
                            </Text>
                        </View>
                        <View
                            style={[
                                styles.heroArrowCircle,
                                { backgroundColor: theme.accent },
                            ]}
                        >
                            <Ionicons
                                name="arrow-forward"
                                size={iconSize.sm}
                                color={theme.accentOnColor}
                            />
                        </View>
                    </View>
                </Pressable>

                {/* 2-Column Bento Grid: 6 Secondary Tools (3 balanced rows) */}
                <View style={styles.bentoGrid}>
                    {BENTO_SECONDARY_TOOLS.map((toolId) => {
                        const tool = TOOL_DEFINITIONS[toolId];
                        return (
                            <Pressable
                                key={tool.id}
                                onPress={() => handleOpenTool(tool.id)}
                                accessibilityRole="button"
                                accessibilityLabel={t(tool.titleKey)}
                                style={({ pressed }) => [
                                    styles.bentoCard,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : theme.surface,
                                        borderColor: theme.border,
                                    },
                                ]}
                            >
                                <View style={styles.bentoCardTop}>
                                    <View
                                        style={[
                                            styles.bentoIconWell,
                                            {
                                                backgroundColor: theme.surfaceElevated,
                                                borderColor: theme.border,
                                            },
                                        ]}
                                    >
                                        <Ionicons
                                            name={tool.icon}
                                            size={iconSize.md}
                                            color={theme.text}
                                        />
                                    </View>
                                    {tool.tagKey && (
                                        <View
                                            style={[
                                                styles.neutralPill,
                                                { backgroundColor: theme.badgeBg },
                                            ]}
                                        >
                                            <Text
                                                style={[
                                                    styles.neutralPillText,
                                                    { color: theme.badgeText },
                                                ]}
                                                numberOfLines={1}
                                            >
                                                {t(tool.tagKey)}
                                            </Text>
                                        </View>
                                    )}
                                </View>

                                <View style={styles.bentoCardBody}>
                                    <Text
                                        style={[styles.bentoTitle, { color: theme.text }]}
                                        numberOfLines={1}
                                    >
                                        {t(tool.titleKey)}
                                    </Text>
                                    <Text
                                        style={[styles.bentoDesc, { color: theme.textSecondary }]}
                                        numberOfLines={2}
                                    >
                                        {t(tool.descKey)}
                                    </Text>
                                </View>

                                <View style={styles.bentoFooter}>
                                    <Ionicons
                                        name="arrow-forward"
                                        size={14}
                                        color={theme.textMuted}
                                    />
                                </View>
                            </Pressable>
                        );
                    })}
                </View>

                {/* Recent History Bento Card */}
                {recentHistory.length > 0 && (
                    <View
                        style={[
                            styles.historyCard,
                            {
                                backgroundColor: theme.surface,
                                borderColor: theme.border,
                            },
                        ]}
                    >
                        <View style={styles.historyHeader}>
                            <Text style={[styles.historyKicker, { color: theme.textMuted }]}>
                                {t('conversionHistory')}
                            </Text>
                            <Pressable
                                onPress={() => router.push('/history' as any)}
                                accessibilityRole="button"
                                hitSlop={8}
                                style={({ pressed }) => [
                                    styles.viewAllBtn,
                                    { opacity: pressed ? 0.65 : 1 },
                                ]}
                            >
                                <Text style={[styles.viewAllText, { color: theme.accent }]}>
                                    {t('viewAll')}
                                </Text>
                                <Ionicons
                                    name="chevron-forward"
                                    size={14}
                                    color={theme.accent}
                                />
                            </Pressable>
                        </View>

                        {recentHistory.map((item) => (
                            <View
                                key={item.id}
                                style={[
                                    styles.historyRow,
                                    { borderTopColor: theme.border },
                                ]}
                            >
                                <Pressable
                                    style={({ pressed }) => [
                                        styles.historyRowMain,
                                        { opacity: pressed ? 0.65 : 1 },
                                    ]}
                                    onPress={() =>
                                        previewHistoryItem(item, router, t, loadHistory)
                                    }
                                    accessibilityRole="button"
                                    accessibilityLabel={`${t('preview')} ${item.filename}`}
                                >
                                    <View
                                        style={[
                                            styles.historyIconBox,
                                            { backgroundColor: theme.surfaceElevated },
                                        ]}
                                    >
                                        <Ionicons
                                            name={
                                                item.fileType === 'image'
                                                    ? 'images-outline'
                                                    : 'document-text-outline'
                                            }
                                            size={18}
                                            color={theme.accent}
                                        />
                                    </View>
                                    <View style={styles.historyTextCol}>
                                        <Text
                                            style={[styles.historyFilename, { color: theme.text }]}
                                            numberOfLines={1}
                                        >
                                            {item.filename}
                                        </Text>
                                        <Text
                                            style={[styles.historyMeta, { color: theme.textMuted }]}
                                            numberOfLines={1}
                                        >
                                            {formatShortDate(item.date)}
                                        </Text>
                                    </View>
                                </Pressable>

                                <Pressable
                                    onPress={() => shareHistoryItem(item, t, loadHistory)}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${t('reshare')} ${item.filename}`}
                                    hitSlop={6}
                                    style={({ pressed }) => [
                                        styles.historyShareBtn,
                                        {
                                            backgroundColor: pressed
                                                ? theme.surfacePressed
                                                : theme.surfaceElevated,
                                        },
                                    ]}
                                >
                                    <Ionicons
                                        name="share-outline"
                                        size={18}
                                        color={theme.textSecondary}
                                    />
                                </Pressable>
                            </View>
                        ))}
                    </View>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    topHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: spacing.lg,
        paddingBottom: spacing.md,
        borderBottomWidth: 1,
    },
    brandBlock: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
    },
    brandMark: {
        width: 38,
        height: 38,
        borderRadius: radius.md,
        justifyContent: 'center',
        alignItems: 'center',
    },
    brandTitle: {
        fontSize: 19,
        fontWeight: '800',
        letterSpacing: -0.4,
    },
    brandSubtitle: {
        fontSize: 11,
        fontWeight: '500',
        marginTop: 1,
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
    },
    headerIconBtn: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    scrollContent: {
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.lg,
    },
    sectionHeader: {
        marginBottom: spacing.md,
        paddingHorizontal: 2,
    },
    sectionKicker: {
        fontSize: 11,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 1.0,
    },
    sectionSubtitle: {
        fontSize: 13,
        marginTop: 2,
    },
    heroCard: {
        borderRadius: radius.xl,
        borderWidth: 1,
        padding: spacing.lg,
        marginBottom: spacing.md,
    },
    heroTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: spacing.md,
    },
    heroIconWell: {
        width: 46,
        height: 46,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    accentPill: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: radius.full,
        borderWidth: 1,
    },
    accentPillText: {
        fontSize: 11,
        fontWeight: '700',
        letterSpacing: 0.2,
    },
    heroBody: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: spacing.md,
    },
    heroTextCol: {
        flex: 1,
    },
    heroTitle: {
        fontSize: 18,
        fontWeight: '800',
        letterSpacing: -0.3,
        marginBottom: 4,
    },
    heroDesc: {
        fontSize: 13,
        lineHeight: 18,
    },
    heroArrowCircle: {
        width: 36,
        height: 36,
        borderRadius: radius.full,
        justifyContent: 'center',
        alignItems: 'center',
    },
    bentoGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        rowGap: spacing.md,
    },
    bentoCard: {
        width: '48.2%',
        borderRadius: radius.lg,
        borderWidth: 1,
        padding: spacing.lg,
        minHeight: 144,
        justifyContent: 'space-between',
    },
    bentoCardTop: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: spacing.xs,
        marginBottom: spacing.md,
    },
    bentoIconWell: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    neutralPill: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: radius.sm,
        maxWidth: '58%',
    },
    neutralPillText: {
        fontSize: 10,
        fontWeight: '700',
    },
    bentoCardBody: {
        flex: 1,
    },
    bentoTitle: {
        fontSize: 15,
        fontWeight: '700',
        letterSpacing: -0.2,
        marginBottom: 4,
    },
    bentoDesc: {
        fontSize: 12,
        lineHeight: 16,
    },
    bentoFooter: {
        alignItems: 'flex-end',
        marginTop: spacing.sm,
    },
    historyCard: {
        marginTop: spacing.xl,
        borderRadius: radius.lg,
        borderWidth: 1,
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.lg,
        paddingBottom: spacing.xs,
    },
    historyHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: spacing.md,
    },
    historyKicker: {
        fontSize: 11,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 1.0,
    },
    viewAllBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        minHeight: 32,
        paddingHorizontal: 4,
    },
    viewAllText: {
        fontSize: 13,
        fontWeight: '700',
    },
    historyRow: {
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: 1,
        paddingVertical: spacing.md,
        gap: spacing.sm,
    },
    historyRowMain: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
    },
    historyIconBox: {
        width: 36,
        height: 36,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
    },
    historyTextCol: {
        flex: 1,
    },
    historyFilename: {
        fontSize: 14,
        fontWeight: '600',
    },
    historyMeta: {
        fontSize: 11,
        marginTop: 2,
    },
    historyShareBtn: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        justifyContent: 'center',
        alignItems: 'center',
    },
});
