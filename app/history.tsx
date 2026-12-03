import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Alert,
    FlatList,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '../components/ui/AppHeader';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { useAppTheme } from '../theme/ThemeContext';
import { iconSize, radius, spacing, TOOL_DEFINITIONS } from '../theme/tokens';
import { previewHistoryItem, shareHistoryItem } from '../utils/historyActions';
import { SettingsStorage, type HistoryItem } from '../utils/settingsStorage';

export default function HistoryScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();

    const [history, setHistory] = useState<HistoryItem[]>([]);

    const handleBack = useCallback(() => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    }, [router]);

    useAndroidBackHandler(
        useCallback(() => {
            handleBack();
            return true;
        }, [handleBack])
    );

    const loadHistory = useCallback(async () => {
        const data = await SettingsStorage.getHistory();
        setHistory(data);
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadHistory();
        }, [loadHistory])
    );

    const handleClearHistory = () => {
        Alert.alert(t('clearHistory'), t('confirmClearHistory'), [
            { text: t('cancel'), style: 'cancel' },
            {
                text: t('ok'),
                style: 'destructive',
                onPress: async () => {
                    await SettingsStorage.clearHistory();
                    loadHistory();
                },
            },
        ]);
    };

    const handleDeleteItem = useCallback(
        (item: HistoryItem) => {
            SettingsStorage.removeHistoryItem(item.id).then(loadHistory);
        },
        [loadHistory]
    );

    const getBadgeLabel = useCallback(
        (item: HistoryItem) => {
            if (item.tool && TOOL_DEFINITIONS[item.tool]) {
                return t(TOOL_DEFINITIONS[item.tool].titleKey);
            }
            switch (item.mode) {
                case 'smart':
                    return t('modeSmartShort');
                case 'standard':
                    return t('modeStandardShort');
                case 'raster':
                    return t('modeRasterShort');
                default:
                    return item.mode;
            }
        },
        [t]
    );

    const renderItem = useCallback(
        ({ item }: { item: HistoryItem }) => (
            <View
                style={[
                    styles.card,
                    {
                        backgroundColor: theme.surface,
                        borderColor: theme.border,
                    },
                ]}
            >
                <Pressable
                    style={({ pressed }) => [
                        styles.cardMain,
                        { opacity: pressed ? 0.72 : 1 },
                    ]}
                    onPress={() => previewHistoryItem(item, router, t, loadHistory)}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('preview')} ${item.filename}`}
                >
                    <View
                        style={[
                            styles.iconWell,
                            {
                                backgroundColor: theme.accentSoft,
                                borderColor: theme.accentBorder,
                            },
                        ]}
                    >
                        <Ionicons
                            name={
                                item.fileType === 'image'
                                    ? 'images-outline'
                                    : 'document-text-outline'
                            }
                            size={iconSize.md}
                            color={theme.accent}
                        />
                    </View>

                    <View style={styles.textCol}>
                        <Text
                            style={[styles.filename, { color: theme.text }]}
                            numberOfLines={1}
                        >
                            {item.filename}
                        </Text>
                        <View style={styles.metaRow}>
                            <View
                                style={[
                                    styles.modeBadge,
                                    { backgroundColor: theme.badgeBg },
                                ]}
                            >
                                <Text
                                    style={[
                                        styles.modeBadgeText,
                                        { color: theme.badgeText },
                                    ]}
                                >
                                    {getBadgeLabel(item)}
                                </Text>
                            </View>
                            <Text style={[styles.dateText, { color: theme.textMuted }]}>
                                {new Date(item.date).toLocaleString()}
                            </Text>
                        </View>
                    </View>
                </Pressable>

                <View style={[styles.actionBar, { borderTopColor: theme.border }]}>
                    <Pressable
                        onPress={() => previewHistoryItem(item, router, t, loadHistory)}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                            styles.actionBtn,
                            {
                                backgroundColor: pressed
                                    ? theme.surfacePressed
                                    : theme.surfaceElevated,
                            },
                        ]}
                    >
                        <Ionicons name="eye-outline" size={16} color={theme.accent} />
                        <Text style={[styles.actionBtnText, { color: theme.accent }]}>
                            {t('preview')}
                        </Text>
                    </Pressable>

                    <Pressable
                        onPress={() => shareHistoryItem(item, t, loadHistory)}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                            styles.actionBtn,
                            {
                                backgroundColor: pressed
                                    ? theme.surfacePressed
                                    : theme.surfaceElevated,
                            },
                        ]}
                    >
                        <Ionicons name="share-outline" size={16} color={theme.text} />
                        <Text style={[styles.actionBtnText, { color: theme.text }]}>
                            {t('reshare')}
                        </Text>
                    </Pressable>

                    <Pressable
                        onPress={() => handleDeleteItem(item)}
                        accessibilityRole="button"
                        accessibilityLabel={`${t('deleteItem')} ${item.filename}`}
                        hitSlop={4}
                        style={({ pressed }) => [
                            styles.deleteBtn,
                            {
                                backgroundColor: pressed
                                    ? theme.dangerSoft
                                    : theme.surfaceElevated,
                            },
                        ]}
                    >
                        <Ionicons name="trash-outline" size={16} color={theme.danger} />
                    </Pressable>
                </View>
            </View>
        ),
        [theme, router, t, loadHistory, getBadgeLabel, handleDeleteItem]
    );

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <AppHeader
                title={t('historyTitle')}
                subtitle={
                    history.length > 0
                        ? t('historyCount', { count: history.length })
                        : undefined
                }
                onBack={handleBack}
                backLabel={t('back')}
                backAccessibilityLabel={t('back')}
                rightSlot={
                    history.length > 0 ? (
                        <Pressable
                            onPress={handleClearHistory}
                            accessibilityRole="button"
                            accessibilityLabel={t('clearHistory')}
                            hitSlop={8}
                            style={({ pressed }) => [
                                styles.clearHeaderBtn,
                                {
                                    backgroundColor: pressed
                                        ? theme.dangerSoft
                                        : theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <Ionicons
                                name="trash-outline"
                                size={iconSize.md}
                                color={theme.danger}
                            />
                        </Pressable>
                    ) : undefined
                }
            />

            {history.length === 0 ? (
                <View style={styles.emptyContainer}>
                    <View
                        style={[
                            styles.emptyIconWell,
                            {
                                backgroundColor: theme.surface,
                                borderColor: theme.border,
                            },
                        ]}
                    >
                        <Ionicons name="time-outline" size={32} color={theme.textMuted} />
                    </View>
                    <Text style={[styles.emptyTitle, { color: theme.text }]}>
                        {t('historyEmpty')}
                    </Text>
                    <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
                        {t('historyEmptyHint')}
                    </Text>
                </View>
            ) : (
                <FlatList
                    data={history}
                    keyExtractor={(item) => item.id}
                    renderItem={renderItem}
                    contentContainerStyle={[
                        styles.listContent,
                        { paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.lg },
                    ]}
                    showsVerticalScrollIndicator={false}
                />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    clearHeaderBtn: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    listContent: {
        padding: spacing.lg,
        gap: spacing.md,
    },
    card: {
        borderRadius: radius.lg,
        borderWidth: 1,
        overflow: 'hidden',
    },
    cardMain: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: spacing.lg,
        gap: spacing.md,
    },
    iconWell: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    textCol: {
        flex: 1,
    },
    filename: {
        fontSize: 15,
        fontWeight: '700',
        letterSpacing: -0.2,
    },
    metaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: spacing.sm,
        marginTop: 6,
    },
    modeBadge: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: radius.sm,
    },
    modeBadgeText: {
        fontSize: 11,
        fontWeight: '600',
    },
    dateText: {
        fontSize: 11,
    },
    actionBar: {
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: 1,
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
        gap: spacing.sm,
    },
    actionBtn: {
        flex: 1,
        minHeight: 40,
        borderRadius: radius.sm,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
    },
    actionBtnText: {
        fontSize: 13,
        fontWeight: '600',
    },
    deleteBtn: {
        width: 40,
        height: 40,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
    },
    emptyContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: spacing.xxl,
    },
    emptyIconWell: {
        width: 72,
        height: 72,
        borderRadius: radius.xl,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: spacing.lg,
    },
    emptyTitle: {
        fontSize: 17,
        fontWeight: '700',
        marginBottom: 6,
    },
    emptyHint: {
        fontSize: 13,
        textAlign: 'center',
        lineHeight: 18,
    },
});
