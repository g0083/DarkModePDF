import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Alert,
    Dimensions,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import Pdf from 'react-native-pdf';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '../components/ui/AppHeader';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { useAppTheme } from '../theme/ThemeContext';
import { iconSize, radius, spacing } from '../theme/tokens';

const { StorageAccessFramework } = FileSystem;

export default function ResultScreen() {
    const { uri, filename, fromHistory } = useLocalSearchParams<{
        uri: string;
        filename: string;
        fromHistory?: string;
    }>();
    const router = useRouter();
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();

    const openedFromHistory = fromHistory === 'true';
    const [previewError, setPreviewError] = useState<'encrypted' | 'generic' | null>(null);

    const handleBack = useCallback(() => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    }, [router]);

    const handleGoHome = useCallback(() => {
        router.replace('/');
    }, [router]);

    useAndroidBackHandler(
        useCallback(() => {
            handleBack();
            return true;
        }, [handleBack])
    );

    const handleShare = async () => {
        if (!uri) return;
        try {
            if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(uri, {
                    mimeType: 'application/pdf',
                    dialogTitle: `${t('shareTitle')} ${filename || ''}`,
                });
            } else {
                Alert.alert(t('error'), t('sharingNotAvailable'));
            }
        } catch (error) {
            console.error('Share error:', error);
            Alert.alert(t('error'), t('failedToShare'));
        }
    };

    const handleSaveToDevice = async () => {
        if (!uri) return;

        try {
            if (Platform.OS === 'android') {
                const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();

                if (permissions.granted) {
                    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
                    const newUri = await StorageAccessFramework.createFileAsync(
                        permissions.directoryUri,
                        filename || 'converted.pdf',
                        'application/pdf'
                    );
                    await FileSystem.writeAsStringAsync(newUri, base64, { encoding: 'base64' });
                    Alert.alert(t('savedSuccess'), t('savedMessage'));
                }
            } else {
                await handleShare();
            }
        } catch (error) {
            console.error('Save Error:', error);
            const errorMessage = error instanceof Error ? error.message : JSON.stringify(error);
            Alert.alert(t('error'), `${t('failedToSave')}\n${errorMessage}`);
        }
    };

    if (!uri) {
        return (
            <View style={[styles.container, { backgroundColor: theme.background }]}>
                <AppHeader
                    title={t('resultTitle')}
                    onBack={handleBack}
                    backIcon="arrow-back"
                    backLabel={t('back')}
                    backAccessibilityLabel={t('back')}
                />
                <View style={styles.errorContainer}>
                    <Text style={[styles.errorText, { color: theme.textSecondary }]}>
                        {t('fileNotFound')}
                    </Text>
                </View>
            </View>
        );
    }

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <AppHeader
                title={t('resultTitle')}
                subtitle={filename}
                onBack={handleBack}
                backIcon="arrow-back"
                backLabel={t('back')}
                backAccessibilityLabel={t('back')}
            />

            <View style={[styles.pdfWrapper, { backgroundColor: theme.surfaceElevated }]}>
                {previewError ? (
                    <View style={styles.errorContainer}>
                        <Ionicons
                            name={previewError === 'encrypted' ? 'lock-closed-outline' : 'document-outline'}
                            size={40}
                            color={theme.textMuted}
                            style={{ marginBottom: spacing.md }}
                        />
                        <Text style={[styles.errorText, { color: theme.textSecondary, textAlign: 'center' }]}>
                            {previewError === 'encrypted'
                                ? t('protectedPreviewUnavailable', {
                                      defaultValue: 'Password-protected PDF (preview unavailable). You can still save or share the file below.',
                                  })
                                : t('previewUnavailable', {
                                      defaultValue: 'Preview unavailable. You can still save or share the file below.',
                                  })}
                        </Text>
                    </View>
                ) : (
                    <Pdf
                        source={{ uri, cache: false }}
                        onError={(error) => {
                            const msg = String(error || '').toLowerCase();
                            if (msg.includes('password') || msg.includes('encrypt') || msg.includes('security')) {
                                setPreviewError('encrypted');
                            } else {
                                setPreviewError('generic');
                            }
                        }}
                        style={[styles.pdf, { backgroundColor: theme.surfaceElevated }]}
                    />
                )}
            </View>

            <View
                style={[
                    styles.footer,
                    {
                        backgroundColor: theme.surface,
                        borderTopColor: theme.border,
                        paddingBottom: Math.max(insets.bottom, spacing.lg),
                    },
                ]}
            >
                <View style={styles.actionRow}>
                    <Pressable
                        onPress={handleSaveToDevice}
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
                        <Text style={[styles.primaryButtonText, { color: theme.accentOnColor }]}>
                            {t('saveToDevice')}
                        </Text>
                    </Pressable>

                    <Pressable
                        onPress={handleShare}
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
                        <Ionicons name="share-outline" size={iconSize.md} color={theme.text} />
                        <Text style={[styles.secondaryButtonText, { color: theme.text }]}>
                            {t('shareFile')}
                        </Text>
                    </Pressable>
                </View>

                <Pressable
                    onPress={openedFromHistory ? handleBack : handleGoHome}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                        styles.ghostButton,
                        { opacity: pressed ? 0.65 : 1 },
                    ]}
                >
                    <Text style={[styles.ghostButtonText, { color: theme.textSecondary }]}>
                        {openedFromHistory ? t('back') : t('backToHome')}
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
    errorContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: spacing.xl,
    },
    errorText: {
        fontSize: 15,
    },
    pdfWrapper: {
        flex: 1,
    },
    pdf: {
        flex: 1,
        width: Dimensions.get('window').width,
    },
    footer: {
        width: '100%',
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
        paddingHorizontal: spacing.md,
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
        paddingHorizontal: spacing.md,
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
