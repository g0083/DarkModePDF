import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Alert,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '../components/ui/AppHeader';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { useAppTheme } from '../theme/ThemeContext';
import { iconSize, radius, spacing } from '../theme/tokens';

interface BatchResultItem {
    filename: string;
    uri: string;
    success: boolean;
    error?: string;
}

export default function BatchResultScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();
    const params = useLocalSearchParams();

    const results: BatchResultItem[] = useMemo(() => {
        try {
            return params.results ? JSON.parse(params.results as string) : [];
        } catch {
            return [];
        }
    }, [params.results]);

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

    const successCount = parseInt((params.successCount as string) || '0', 10);
    const failedCount = parseInt((params.failedCount as string) || '0', 10);

    const handleShareAll = async () => {
        const successfulFiles = results.filter((r) => r.success);
        if (successfulFiles.length === 0) {
            Alert.alert(t('error'), t('noFilesToShare'));
            return;
        }

        try {
            if (!(await Sharing.isAvailableAsync())) {
                Alert.alert(t('error'), t('sharingNotAvailable'));
                return;
            }

            for (const file of successfulFiles) {
                await Sharing.shareAsync(file.uri, {
                    mimeType: 'application/pdf',
                    dialogTitle: `${t('shareTitle')} ${file.filename}`,
                });
            }
        } catch (error) {
            console.error('Share error:', error);
            Alert.alert(t('error'), t('failedToShare'));
        }
    };

    const handleShareFile = async (uri: string, filename: string) => {
        try {
            if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(uri, {
                    mimeType: 'application/pdf',
                    dialogTitle: `${t('shareTitle')} ${filename}`,
                });
            } else {
                Alert.alert(t('error'), t('sharingNotAvailable'));
            }
        } catch (error) {
            console.error('Share error:', error);
            Alert.alert(t('error'), t('failedToShare'));
        }
    };

    const handlePreviewFile = (uri: string, filename: string) => {
        router.push({
            pathname: '/result' as any,
            params: { uri, filename, fromHistory: 'true' },
        });
    };

    const handleSaveAllToDevice = async () => {
        const successfulFiles = results.filter((r) => r.success);
        if (successfulFiles.length === 0) {
            Alert.alert(t('error'), t('noFilesToSave'));
            return;
        }

        try {
            const permissions =
                await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();

            if (!permissions.granted) {
                Alert.alert(t('error'), t('permissionDenied'));
                return;
            }

            let savedCount = 0;
            for (const file of successfulFiles) {
                try {
                    const fileContent = await FileSystem.readAsStringAsync(file.uri, {
                        encoding: 'base64',
                    });

                    const newUri = await FileSystem.StorageAccessFramework.createFileAsync(
                        permissions.directoryUri,
                        file.filename,
                        'application/pdf'
                    );
                    await FileSystem.writeAsStringAsync(newUri, fileContent, {
                        encoding: 'base64',
                    });

                    savedCount++;
                } catch (error) {
                    console.error(`Failed to save ${file.filename}:`, error);
                }
            }

            Alert.alert(t('success'), t('filesSavedCount', { count: savedCount }));
        } catch (error) {
            console.error('Save error:', error);
            Alert.alert(t('error'), t('failedToSave'));
        }
    };

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <AppHeader
                title={t('batchComplete')}
                onBack={handleBack}
                backIcon="arrow-back"
                backLabel={t('back')}
                backAccessibilityLabel={t('back')}
            />

            {/* Bento Summary Stats */}
            <View style={styles.statsRow}>
                <View
                    style={[
                        styles.statCard,
                        {
                            backgroundColor: theme.successSoft,
                            borderColor: theme.successBorder,
                        },
                    ]}
                >
                    <Ionicons name="checkmark-circle" size={iconSize.md} color={theme.success} />
                    <Text style={[styles.statText, { color: theme.success }]}>
                        {t('successCount', { count: successCount })}
                    </Text>
                </View>

                {failedCount > 0 && (
                    <View
                        style={[
                            styles.statCard,
                            {
                                backgroundColor: theme.dangerSoft,
                                borderColor: theme.dangerBorder,
                            },
                        ]}
                    >
                        <Ionicons name="close-circle" size={iconSize.md} color={theme.danger} />
                        <Text style={[styles.statText, { color: theme.danger }]}>
                            {t('failedCount', { count: failedCount })}
                        </Text>
                    </View>
                )}
            </View>

            <ScrollView
                style={styles.filesList}
                contentContainerStyle={styles.filesListContent}
                showsVerticalScrollIndicator={false}
            >
                {results.map((result, index) => (
                    <View
                        key={`${result.filename}-${index}`}
                        style={[
                            styles.fileCard,
                            {
                                backgroundColor: result.success ? theme.surface : theme.dangerSoft,
                                borderColor: result.success ? theme.border : theme.dangerBorder,
                            },
                        ]}
                    >
                        <Pressable
                            style={({ pressed }) => [
                                styles.fileMain,
                                { opacity: result.success && pressed ? 0.7 : 1 },
                            ]}
                            disabled={!result.success}
                            onPress={() => handlePreviewFile(result.uri, result.filename)}
                            accessibilityRole="button"
                        >
                            <Ionicons
                                name={result.success ? 'checkmark-circle' : 'close-circle'}
                                size={iconSize.md}
                                color={result.success ? theme.success : theme.danger}
                            />
                            <View style={styles.fileTextCol}>
                                <Text
                                    style={[styles.fileName, { color: theme.text }]}
                                    numberOfLines={2}
                                >
                                    {result.filename}
                                </Text>
                                {result.success ? (
                                    <Text style={[styles.tapHint, { color: theme.textMuted }]}>
                                        {t('tapToPreview')}
                                    </Text>
                                ) : result.error ? (
                                    <Text style={[styles.tapHint, { color: theme.danger }]} numberOfLines={2}>
                                        {result.error === 'FILE_SIZE_TOO_LARGE'
                                            ? t('fileSizeTooLarge', { defaultValue: 'File exceeds 30MB size limit.' })
                                            : result.error === 'PDF_ENCRYPTED'
                                              ? t('pdfEncryptedError', { defaultValue: 'This PDF is password-protected. Please unlock it first.' })
                                              : result.error}
                                    </Text>
                                ) : null}
                            </View>
                        </Pressable>

                        {result.success && (
                            <Pressable
                                onPress={() => handleShareFile(result.uri, result.filename)}
                                accessibilityRole="button"
                                accessibilityLabel={`${t('reshare')} ${result.filename}`}
                                hitSlop={6}
                                style={({ pressed }) => [
                                    styles.shareIconBtn,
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
                                    color={theme.accent}
                                />
                            </Pressable>
                        )}
                    </View>
                ))}
            </ScrollView>

            <View
                style={[
                    styles.actions,
                    {
                        backgroundColor: theme.surface,
                        borderTopColor: theme.border,
                        paddingBottom: Math.max(insets.bottom, spacing.lg),
                    },
                ]}
            >
                {successCount > 0 && (
                    <View style={styles.actionRow}>
                        <Pressable
                            onPress={handleSaveAllToDevice}
                            accessibilityRole="button"
                            style={({ pressed }) => [
                                styles.primaryButton,
                                {
                                    backgroundColor: theme.accent,
                                    opacity: pressed ? 0.85 : 1,
                                },
                            ]}
                        >
                            <Ionicons
                                name="save-outline"
                                size={iconSize.md}
                                color={theme.accentOnColor}
                            />
                            <Text
                                style={[styles.primaryButtonText, { color: theme.accentOnColor }]}
                            >
                                {t('saveAllToDevice')}
                            </Text>
                        </Pressable>

                        <Pressable
                            onPress={handleShareAll}
                            accessibilityRole="button"
                            style={({ pressed }) => [
                                styles.secondaryButton,
                                {
                                    backgroundColor: pressed
                                        ? theme.surfacePressed
                                        : theme.surfaceElevated,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <Ionicons
                                name="share-social-outline"
                                size={iconSize.md}
                                color={theme.text}
                            />
                            <Text style={[styles.secondaryButtonText, { color: theme.text }]}>
                                {t('shareAll')}
                            </Text>
                        </Pressable>
                    </View>
                )}

                <Pressable
                    onPress={() => router.back()}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                        styles.ghostButton,
                        { opacity: pressed ? 0.65 : 1 },
                    ]}
                >
                    <Text style={[styles.ghostButtonText, { color: theme.textSecondary }]}>
                        {t('convertMore')}
                    </Text>
                </Pressable>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    statsRow: {
        flexDirection: 'row',
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.lg,
        gap: spacing.sm,
    },
    statCard: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing.sm,
        paddingVertical: spacing.md,
        paddingHorizontal: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
    },
    statText: {
        fontSize: 14,
        fontWeight: '700',
    },
    filesList: {
        flex: 1,
    },
    filesListContent: {
        padding: spacing.lg,
        gap: spacing.sm,
    },
    fileCard: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: spacing.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        gap: spacing.sm,
    },
    fileMain: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
    },
    fileTextCol: {
        flex: 1,
    },
    fileName: {
        fontSize: 14,
        fontWeight: '600',
    },
    tapHint: {
        fontSize: 11,
        marginTop: 2,
    },
    shareIconBtn: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        justifyContent: 'center',
        alignItems: 'center',
    },
    actions: {
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.md,
        borderTopWidth: 1,
        gap: spacing.sm,
    },
    actionRow: {
        flexDirection: 'row',
        gap: spacing.sm,
    },
    primaryButton: {
        flex: 1,
        minHeight: 50,
        borderRadius: radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: spacing.sm,
        paddingHorizontal: spacing.sm,
    },
    primaryButtonText: {
        fontSize: 14,
        fontWeight: '700',
    },
    secondaryButton: {
        flex: 1,
        minHeight: 50,
        borderRadius: radius.md,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: spacing.sm,
        paddingHorizontal: spacing.sm,
    },
    secondaryButtonText: {
        fontSize: 14,
        fontWeight: '700',
    },
    ghostButton: {
        minHeight: 40,
        alignItems: 'center',
        justifyContent: 'center',
    },
    ghostButtonText: {
        fontSize: 14,
        fontWeight: '600',
    },
});
