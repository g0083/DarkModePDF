import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';
import { iconSize, radius, spacing } from '../theme/tokens';

const LANGUAGES = [
    { code: 'en', badge: 'EN', name: 'English' },
    { code: 'ja', badge: 'JA', name: '日本語' },
    { code: 'zh-Hans', badge: 'ZH', name: '简体中文' },
    { code: 'zh-Hant', badge: 'TW', name: '繁體中文' },
    { code: 'es', badge: 'ES', name: 'Español' },
    { code: 'hi', badge: 'HI', name: 'हिन्दी' },
    { code: 'ar', badge: 'AR', name: 'العربية' },
    { code: 'pt', badge: 'PT', name: 'Português' },
    { code: 'bn', badge: 'BN', name: 'বাংলা' },
    { code: 'ru', badge: 'RU', name: 'Русский' },
    { code: 'fr', badge: 'FR', name: 'Français' },
    { code: 'de', badge: 'DE', name: 'Deutsch' },
    { code: 'id', badge: 'ID', name: 'Bahasa Indonesia' },
];

export const LOCALE_PERSISTENCE_KEY = 'language';
export const HAS_LAUNCHED_KEY = 'has_launched_v2';
const LEGACY_LAUNCHED_KEY = 'has_launched_v1';

interface LanguageSelectorProps {
    visible: boolean;
    onClose: () => void;
    isFirstLaunch: boolean;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({
    visible,
    onClose,
    isFirstLaunch,
}) => {
    const { t, i18n } = useTranslation();
    const { theme } = useAppTheme();

    const changeLanguage = async (langCode: string) => {
        await i18n.changeLanguage(langCode);
        await AsyncStorage.setItem(LOCALE_PERSISTENCE_KEY, langCode);
        await AsyncStorage.setItem(HAS_LAUNCHED_KEY, 'true');
        await AsyncStorage.setItem(LEGACY_LAUNCHED_KEY, 'true');
        onClose();
    };

    return (
        <Modal
            animationType="fade"
            transparent={true}
            visible={visible}
            onRequestClose={isFirstLaunch ? undefined : onClose}
        >
            <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
                <View
                    style={[
                        styles.modalCard,
                        {
                            backgroundColor: theme.surface,
                            borderColor: theme.border,
                        },
                    ]}
                >
                    <View style={[styles.header, { borderBottomColor: theme.border }]}>
                        <Text style={[styles.modalTitle, { color: theme.text }]}>
                            {t('selectLanguage')}
                        </Text>
                        {!isFirstLaunch && (
                            <Pressable
                                onPress={onClose}
                                accessibilityRole="button"
                                accessibilityLabel={t('close')}
                                hitSlop={8}
                                style={({ pressed }) => [
                                    styles.closeIconBtn,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : theme.surfaceElevated,
                                    },
                                ]}
                            >
                                <Ionicons name="close" size={iconSize.md} color={theme.text} />
                            </Pressable>
                        )}
                    </View>

                    <FlatList
                        data={LANGUAGES}
                        keyExtractor={(item) => item.code}
                        style={styles.list}
                        showsVerticalScrollIndicator={false}
                        renderItem={({ item }) => {
                            const selected = i18n.language === item.code;
                            return (
                                <Pressable
                                    onPress={() => changeLanguage(item.code)}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected }}
                                    style={({ pressed }) => [
                                        styles.languageItem,
                                        {
                                            borderBottomColor: theme.border,
                                            backgroundColor: selected
                                                ? theme.accentSoft
                                                : pressed
                                                  ? theme.surfacePressed
                                                  : 'transparent',
                                        },
                                    ]}
                                >
                                    <View
                                        style={[
                                            styles.codeBadge,
                                            {
                                                backgroundColor: selected
                                                    ? theme.accent
                                                    : theme.surfaceElevated,
                                                borderColor: selected
                                                    ? theme.accent
                                                    : theme.border,
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.codeBadgeText,
                                                {
                                                    color: selected
                                                        ? theme.accentOnColor
                                                        : theme.textSecondary,
                                                },
                                            ]}
                                        >
                                            {item.badge}
                                        </Text>
                                    </View>
                                    <Text
                                        style={[
                                            styles.languageName,
                                            {
                                                color: selected ? theme.accent : theme.text,
                                                fontWeight: selected ? '700' : '500',
                                            },
                                        ]}
                                    >
                                        {item.name}
                                    </Text>
                                    {selected && (
                                        <Ionicons
                                            name="checkmark"
                                            size={iconSize.md}
                                            color={theme.accent}
                                        />
                                    )}
                                </Pressable>
                            );
                        }}
                    />
                </View>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: spacing.xl,
    },
    modalCard: {
        width: '100%',
        maxHeight: '80%',
        borderRadius: radius.xl,
        borderWidth: 1,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: spacing.xl,
        paddingVertical: spacing.lg,
        borderBottomWidth: 1,
    },
    modalTitle: {
        fontSize: 17,
        fontWeight: '700',
        letterSpacing: -0.2,
    },
    closeIconBtn: {
        width: 36,
        height: 36,
        borderRadius: radius.md,
        justifyContent: 'center',
        alignItems: 'center',
    },
    list: {
        width: '100%',
    },
    languageItem: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 54,
        paddingHorizontal: spacing.xl,
        paddingVertical: spacing.md,
        borderBottomWidth: 1,
        gap: spacing.md,
    },
    codeBadge: {
        width: 36,
        height: 28,
        borderRadius: radius.sm,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    codeBadgeText: {
        fontSize: 11,
        fontWeight: '700',
        letterSpacing: 0.5,
    },
    languageName: {
        fontSize: 15,
        flex: 1,
    },
});
