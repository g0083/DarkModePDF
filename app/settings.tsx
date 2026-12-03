import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Alert,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LanguageSelector } from '../components/LanguageSelector';
import { PrivacyPolicyModal } from '../components/PrivacyPolicyModal';
import { AppHeader } from '../components/ui/AppHeader';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { useAppTheme } from '../theme/ThemeContext';
import { iconSize, radius, spacing } from '../theme/tokens';
import {
    SettingsStorage,
    type ConversionMode,
    type ThemePreference,
} from '../utils/settingsStorage';

const THEME_OPTIONS: { value: ThemePreference; labelKey: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { value: 'system', labelKey: 'themeSystem', icon: 'phone-portrait-outline' },
    { value: 'light', labelKey: 'themeLight', icon: 'sunny-outline' },
    { value: 'dark', labelKey: 'themeDark', icon: 'moon-outline' },
];

const MODE_OPTIONS: { value: ConversionMode; labelKey: string }[] = [
    { value: 'smart', labelKey: 'modeSmartShort' },
    { value: 'standard', labelKey: 'modeStandardShort' },
    { value: 'raster', labelKey: 'modeRasterShort' },
];

export default function SettingsScreen() {
    const { t, i18n } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { theme, preference, setPreference } = useAppTheme();

    const [showLanguageModal, setShowLanguageModal] = useState(false);
    const [showPrivacyModal, setShowPrivacyModal] = useState(false);
    const [defaultMode, setDefaultMode] = useState<ConversionMode>('smart');
    const [suffix, setSuffix] = useState('');
    const [version, setVersion] = useState('1.0.0');
    const [historyCount, setHistoryCount] = useState(0);

    // Secret Unlock
    const [tapCount, setTapCount] = useState(0);
    const [showSecretInput, setShowSecretInput] = useState(false);
    const [secretCode, setSecretCode] = useState('');
    const [isAdFree, setIsAdFree] = useState(false);

    const handleBack = useCallback(() => {
        if (showLanguageModal) {
            setShowLanguageModal(false);
            return;
        }
        if (showPrivacyModal) {
            setShowPrivacyModal(false);
            return;
        }
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    }, [router, showLanguageModal, showPrivacyModal]);

    useAndroidBackHandler(
        useCallback(() => {
            handleBack();
            return true;
        }, [handleBack])
    );

    const loadSettings = useCallback(async () => {
        const [mode, suf, adFree, history] = await Promise.all([
            SettingsStorage.getDefaultMode(),
            SettingsStorage.getSuffix(),
            SettingsStorage.getAdFreeStatus(),
            SettingsStorage.getHistory(),
        ]);
        setDefaultMode(mode);
        setSuffix(suf);
        setIsAdFree(adFree);
        setHistoryCount(history.length);
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadSettings();
        }, [loadSettings])
    );

    useEffect(() => {
        const pkgVersion = Constants.expoConfig?.version || '1.0.0';
        setVersion(pkgVersion);
    }, []);

    const handleSaveSuffix = async () => {
        await SettingsStorage.setSuffix(suffix);
    };

    const handleSelectMode = async (mode: ConversionMode) => {
        setDefaultMode(mode);
        await SettingsStorage.setDefaultMode(mode);
    };

    const getCurrentLanguageName = () => {
        const languages: Record<string, string> = {
            en: 'English',
            ja: '日本語',
            'zh-Hans': '简体中文',
            'zh-Hant': '繁體中文',
            es: 'Español',
            hi: 'हिन्दी',
            ar: 'العربية',
            pt: 'Português',
            bn: 'বাংলা',
            ru: 'Русский',
            fr: 'Français',
            de: 'Deutsch',
            id: 'Bahasa Indonesia',
        };
        return languages[i18n.language] || 'English';
    };

    const handleVersionTap = () => {
        if (isAdFree) return;
        const newCount = tapCount + 1;
        setTapCount(newCount);
        if (newCount >= 10) {
            setShowSecretInput(true);
            setTapCount(0);
            Alert.alert('Dev Mode', 'Enter unlock code.');
        }
    };

    const handleVerifyCode = async () => {
        if (secretCode === '4X7VAfJeVMqJxtEwNgmB') {
            await SettingsStorage.setAdFreeStatus(true);
            setIsAdFree(true);
            setShowSecretInput(false);
            Alert.alert(t('success'), 'Premium features unlocked. Ads removed.');
        } else {
            Alert.alert(t('error'), 'Invalid code.');
            setSecretCode('');
        }
    };

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <AppHeader
                title={t('settingsTitle')}
                onBack={handleBack}
                backLabel={t('back')}
                backAccessibilityLabel={t('back')}
            />

            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <ScrollView
                    contentContainerStyle={[
                        styles.scrollContent,
                        { paddingBottom: Math.max(insets.bottom, spacing.xxl) + spacing.xl },
                    ]}
                    keyboardShouldPersistTaps="handled"
                    automaticallyAdjustKeyboardInsets={true}
                    showsVerticalScrollIndicator={false}
                >
                    {/* Section: Appearance */}
                    <View style={styles.section}>
                        <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                            {t('appearanceSettings')}
                        </Text>
                        <View
                            style={[
                                styles.groupCard,
                                {
                                    backgroundColor: theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <View style={styles.blockItem}>
                                <View style={styles.itemHeaderRow}>
                                    <Ionicons
                                        name="contrast-outline"
                                        size={iconSize.md}
                                        color={theme.accent}
                                    />
                                    <Text style={[styles.itemTitle, { color: theme.text }]}>
                                        {t('themeSetting')}
                                    </Text>
                                </View>

                                <View
                                    style={[
                                        styles.segmentedTrack,
                                        {
                                            backgroundColor: theme.surfaceElevated,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    {THEME_OPTIONS.map((opt) => {
                                        const active = preference === opt.value;
                                        return (
                                            <Pressable
                                                key={opt.value}
                                                onPress={() => setPreference(opt.value)}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected: active }}
                                                style={[
                                                    styles.segmentBtn,
                                                    active && {
                                                        backgroundColor: theme.accent,
                                                    },
                                                ]}
                                            >
                                                <Ionicons
                                                    name={opt.icon}
                                                    size={15}
                                                    color={
                                                        active
                                                            ? theme.accentOnColor
                                                            : theme.textSecondary
                                                    }
                                                />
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
                                                    {t(opt.labelKey)}
                                                </Text>
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            </View>
                        </View>
                    </View>

                    {/* Section: General */}
                    <View style={styles.section}>
                        <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                            {t('generalSettings')}
                        </Text>
                        <View
                            style={[
                                styles.groupCard,
                                {
                                    backgroundColor: theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <Pressable
                                onPress={() => setShowLanguageModal(true)}
                                accessibilityRole="button"
                                style={({ pressed }) => [
                                    styles.rowItem,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : 'transparent',
                                    },
                                ]}
                            >
                                <View style={styles.rowLeft}>
                                    <Ionicons
                                        name="language-outline"
                                        size={iconSize.md}
                                        color={theme.accent}
                                    />
                                    <View style={styles.rowTextCol}>
                                        <Text style={[styles.itemTitle, { color: theme.text }]}>
                                            {t('languageSetting')}
                                        </Text>
                                        <Text
                                            style={[
                                                styles.itemSubtitle,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            {getCurrentLanguageName()}
                                        </Text>
                                    </View>
                                </View>
                                <Ionicons
                                    name="chevron-forward"
                                    size={18}
                                    color={theme.textMuted}
                                />
                            </Pressable>
                        </View>
                    </View>

                    {/* Section: Conversion */}
                    <View style={styles.section}>
                        <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                            {t('conversionSettings')}
                        </Text>
                        <View
                            style={[
                                styles.groupCard,
                                {
                                    backgroundColor: theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <View style={styles.blockItem}>
                                <View style={styles.itemHeaderRow}>
                                    <Ionicons
                                        name="text-outline"
                                        size={iconSize.md}
                                        color={theme.accent}
                                    />
                                    <Text style={[styles.itemTitle, { color: theme.text }]}>
                                        {t('fileSuffix')}
                                    </Text>
                                </View>
                                <TextInput
                                    style={[
                                        styles.textInput,
                                        {
                                            backgroundColor: theme.surfaceElevated,
                                            borderColor: theme.border,
                                            color: theme.text,
                                        },
                                    ]}
                                    value={suffix}
                                    onChangeText={setSuffix}
                                    onEndEditing={handleSaveSuffix}
                                    placeholder={t('suffixPlaceholder')}
                                    placeholderTextColor={theme.textMuted}
                                    returnKeyType="done"
                                    blurOnSubmit={true}
                                />
                                <Text style={[styles.itemSubtitle, { color: theme.textMuted }]}>
                                    {t('suffixHint')}
                                </Text>
                            </View>

                            <View style={[styles.divider, { backgroundColor: theme.border }]} />

                            <View style={styles.blockItem}>
                                <View style={styles.itemHeaderRow}>
                                    <Ionicons
                                        name="options-outline"
                                        size={iconSize.md}
                                        color={theme.accent}
                                    />
                                    <Text style={[styles.itemTitle, { color: theme.text }]}>
                                        {t('defaultMode')}
                                    </Text>
                                </View>
                                <View
                                    style={[
                                        styles.segmentedTrack,
                                        {
                                            backgroundColor: theme.surfaceElevated,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    {MODE_OPTIONS.map((opt) => {
                                        const active = defaultMode === opt.value;
                                        return (
                                            <Pressable
                                                key={opt.value}
                                                onPress={() => handleSelectMode(opt.value)}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected: active }}
                                                style={[
                                                    styles.segmentBtn,
                                                    active && {
                                                        backgroundColor: theme.accent,
                                                    },
                                                ]}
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
                                                    {t(opt.labelKey)}
                                                </Text>
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            </View>
                        </View>
                    </View>

                    {/* Section: Data */}
                    <View style={styles.section}>
                        <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                            {t('dataSettings')}
                        </Text>
                        <View
                            style={[
                                styles.groupCard,
                                {
                                    backgroundColor: theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <Pressable
                                onPress={() => router.push('/history' as any)}
                                accessibilityRole="button"
                                style={({ pressed }) => [
                                    styles.rowItem,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : 'transparent',
                                    },
                                ]}
                            >
                                <View style={styles.rowLeft}>
                                    <Ionicons
                                        name="time-outline"
                                        size={iconSize.md}
                                        color={theme.accent}
                                    />
                                    <View style={styles.rowTextCol}>
                                        <Text style={[styles.itemTitle, { color: theme.text }]}>
                                            {t('conversionHistory')}
                                        </Text>
                                        <Text
                                            style={[
                                                styles.itemSubtitle,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            {t('historyCount', { count: historyCount })}
                                        </Text>
                                    </View>
                                </View>
                                <Ionicons
                                    name="chevron-forward"
                                    size={18}
                                    color={theme.textMuted}
                                />
                            </Pressable>
                        </View>
                    </View>

                    {/* Section: About */}
                    <View style={styles.section}>
                        <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                            {t('aboutApp')}
                        </Text>
                        <View
                            style={[
                                styles.groupCard,
                                {
                                    backgroundColor: theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <Pressable
                                onPress={() => setShowPrivacyModal(true)}
                                accessibilityRole="button"
                                style={({ pressed }) => [
                                    styles.rowItem,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : 'transparent',
                                    },
                                ]}
                            >
                                <View style={styles.rowLeft}>
                                    <Ionicons
                                        name="shield-checkmark-outline"
                                        size={iconSize.md}
                                        color={theme.textSecondary}
                                    />
                                    <Text style={[styles.itemTitle, { color: theme.text }]}>
                                        {t('privacyPolicy')}
                                    </Text>
                                </View>
                                <Ionicons
                                    name="chevron-forward"
                                    size={18}
                                    color={theme.textMuted}
                                />
                            </Pressable>

                            <View style={[styles.divider, { backgroundColor: theme.border }]} />

                            <Pressable
                                onPress={() => router.push('/licenses' as any)}
                                accessibilityRole="button"
                                style={({ pressed }) => [
                                    styles.rowItem,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : 'transparent',
                                    },
                                ]}
                            >
                                <View style={styles.rowLeft}>
                                    <Ionicons
                                        name="document-text-outline"
                                        size={iconSize.md}
                                        color={theme.textSecondary}
                                    />
                                    <Text style={[styles.itemTitle, { color: theme.text }]}>
                                        {t('licenses')}
                                    </Text>
                                </View>
                                <Ionicons
                                    name="chevron-forward"
                                    size={18}
                                    color={theme.textMuted}
                                />
                            </Pressable>

                            <View style={[styles.divider, { backgroundColor: theme.border }]} />

                            <Pressable
                                onPress={handleVersionTap}
                                accessibilityRole="button"
                                style={({ pressed }) => [
                                    styles.rowItem,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : 'transparent',
                                    },
                                ]}
                            >
                                <View style={styles.rowLeft}>
                                    <Ionicons
                                        name="information-circle-outline"
                                        size={iconSize.md}
                                        color={isAdFree ? theme.warning : theme.textSecondary}
                                    />
                                    <View style={styles.rowTextCol}>
                                        <Text style={[styles.itemTitle, { color: theme.text }]}>
                                            {t('appVersion')}
                                        </Text>
                                        <Text
                                            style={[
                                                styles.itemSubtitle,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            v{version}
                                            {isAdFree ? ' - Premium' : ''}
                                        </Text>
                                    </View>
                                </View>
                            </Pressable>
                        </View>
                    </View>

                    {/* Secret Unlock Code */}
                    {showSecretInput && !isAdFree && (
                        <View style={styles.section}>
                            <Text style={[styles.sectionKicker, { color: theme.textMuted }]}>
                                Unlock Code
                            </Text>
                            <View
                                style={[
                                    styles.groupCard,
                                    {
                                        backgroundColor: theme.surface,
                                        borderColor: theme.border,
                                    },
                                ]}
                            >
                                <View style={styles.secretRow}>
                                    <Ionicons
                                        name="key-outline"
                                        size={iconSize.md}
                                        color={theme.warning}
                                    />
                                    <TextInput
                                        style={[
                                            styles.secretInput,
                                            {
                                                backgroundColor: theme.surfaceElevated,
                                                borderColor: theme.border,
                                                color: theme.text,
                                            },
                                        ]}
                                        value={secretCode}
                                        onChangeText={setSecretCode}
                                        placeholder="Enter Code"
                                        placeholderTextColor={theme.textMuted}
                                        autoCapitalize="none"
                                    />
                                    <Pressable
                                        onPress={handleVerifyCode}
                                        accessibilityRole="button"
                                        style={({ pressed }) => [
                                            styles.secretSubmitBtn,
                                            {
                                                backgroundColor: theme.accent,
                                                opacity: pressed ? 0.8 : 1,
                                            },
                                        ]}
                                    >
                                        <Ionicons
                                            name="arrow-forward"
                                            size={18}
                                            color={theme.accentOnColor}
                                        />
                                    </Pressable>
                                </View>
                            </View>
                        </View>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>

            <LanguageSelector
                visible={showLanguageModal}
                onClose={() => setShowLanguageModal(false)}
                isFirstLaunch={false}
            />

            <PrivacyPolicyModal
                visible={showPrivacyModal}
                onClose={() => setShowPrivacyModal(false)}
                isInitial={false}
            />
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
    scrollContent: {
        padding: spacing.lg,
        gap: spacing.xl,
    },
    section: {
        gap: spacing.sm,
    },
    sectionKicker: {
        fontSize: 11,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 1.0,
        paddingHorizontal: 4,
    },
    groupCard: {
        borderRadius: radius.lg,
        borderWidth: 1,
        overflow: 'hidden',
    },
    rowItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: 60,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.md,
        gap: spacing.md,
    },
    rowLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        gap: spacing.md,
    },
    rowTextCol: {
        flex: 1,
    },
    blockItem: {
        padding: spacing.lg,
        gap: spacing.md,
    },
    itemHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
    },
    itemTitle: {
        fontSize: 15,
        fontWeight: '600',
    },
    itemSubtitle: {
        fontSize: 12,
        marginTop: 2,
    },
    divider: {
        height: 1,
        marginHorizontal: spacing.lg,
    },
    segmentedTrack: {
        flexDirection: 'row',
        borderRadius: radius.md,
        borderWidth: 1,
        padding: 3,
        gap: 3,
    },
    segmentBtn: {
        flex: 1,
        minHeight: 40,
        borderRadius: radius.sm,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        paddingHorizontal: 6,
    },
    segmentText: {
        fontSize: 12,
    },
    textInput: {
        minHeight: 44,
        borderRadius: radius.md,
        borderWidth: 1,
        paddingHorizontal: spacing.md,
        fontSize: 15,
        fontWeight: '500',
    },
    secretRow: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: spacing.lg,
        gap: spacing.sm,
    },
    secretInput: {
        flex: 1,
        minHeight: 44,
        borderRadius: radius.md,
        borderWidth: 1,
        paddingHorizontal: spacing.md,
        fontSize: 14,
    },
    secretSubmitBtn: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        justifyContent: 'center',
        alignItems: 'center',
    },
});
