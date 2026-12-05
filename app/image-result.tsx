import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Alert,
    Dimensions,
    FlatList,
    Image,
    Modal,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '../components/ui/AppHeader';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import ZoomableImage from '../components/ZoomableImage';
import { useAppTheme } from '../theme/ThemeContext';
import { iconSize, radius, spacing } from '../theme/tokens';
import { uint8ArrayToBinaryString } from '../shared/pdfCore';
import { createZipArchive } from '../shared/zipUtils';
import { getCompressionSizeText, getImageFormatLabel } from '../shared/imageCompression';
import type { GeneratedImageItem, ImageExportFormat } from '../utils/pdfUtils';
import { readImageManifest } from '../utils/settingsStorage';

const { StorageAccessFramework } = FileSystem;
const SCREEN_WIDTH = Dimensions.get('window').width;
const CARD_WIDTH = (SCREEN_WIDTH - 32 - 12) / 2;

export default function ImageResultScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();

    const params = useLocalSearchParams<{
        manifestUri?: string;
        images?: string;
        format?: string;
        quality?: string;
        fromHistory?: string;
        tool?: string;
    }>();

    const openedFromHistory = params.fromHistory === 'true';
    const isCompression = params.tool === 'imagecompress';

    const [images, setImages] = useState<GeneratedImageItem[]>(() => {
        try {
            return params.images ? JSON.parse(params.images) : [];
        } catch {
            return [];
        }
    });

    useEffect(() => {
        let active = true;
        if (params.manifestUri) {
            readImageManifest(params.manifestUri).then((loaded) => {
                if (active) setImages(loaded);
            });
        }
        return () => {
            active = false;
        };
    }, [params.manifestUri]);

    const format = (params.format as ImageExportFormat) || 'jpeg';
    const quality = params.quality ? parseInt(params.quality, 10) : 85;

    const [previewIndex, setPreviewIndex] = useState<number | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    const actualFormats = [...new Set(images.map((image) => getImageFormatLabel(image.mimeType)))];
    const formatBadgeText = actualFormats.length === 0
        ? format.toUpperCase()
        : actualFormats.length === 1 && actualFormats[0] !== 'PNG'
          ? `${actualFormats[0]} ${quality}%`
          : actualFormats.join(' / ');

    const handleBack = useCallback(() => {
        if (previewIndex !== null) {
            setPreviewIndex(null);
            return;
        }
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    }, [previewIndex, router]);

    useAndroidBackHandler(
        useCallback(() => {
            handleBack();
            return true;
        }, [handleBack])
    );

    const handleShareSingle = async (item: GeneratedImageItem) => {
        try {
            if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(item.uri, {
                    mimeType: item.mimeType,
                    dialogTitle: `${t('shareTitle')} ${item.filename}`,
                });
            } else {
                Alert.alert(t('error'), t('sharingNotAvailable'));
            }
        } catch (error) {
            console.error('Share image error:', error);
            Alert.alert(t('error'), t('failedToShare'));
        }
    };

    const handleSaveSingle = async (item: GeneratedImageItem) => {
        try {
            if (Platform.OS === 'android') {
                const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();
                if (!permissions.granted) return;

                setIsSaving(true);
                const base64 = await FileSystem.readAsStringAsync(item.uri, { encoding: 'base64' });
                const displayName = item.filename.replace(/\.(jpe?g|png|webp)$/i, '');
                const newUri = await StorageAccessFramework.createFileAsync(
                    permissions.directoryUri,
                    displayName,
                    item.mimeType
                );
                await FileSystem.writeAsStringAsync(newUri, base64, { encoding: 'base64' });
                setIsSaving(false);
                Alert.alert(t('savedSuccess'), t('imageSavedSingle'));
            } else {
                await handleShareSingle(item);
            }
        } catch (error) {
            setIsSaving(false);
            console.error('Save single image error:', error);
            Alert.alert(t('error'), t('failedToSave'));
        }
    };

    const handleSaveAll = async () => {
        if (images.length === 0) {
            Alert.alert(t('error'), t('noFilesToSave'));
            return;
        }

        try {
            if (Platform.OS === 'android') {
                const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();
                if (!permissions.granted) {
                    Alert.alert(t('error'), t('permissionDenied'));
                    return;
                }

                setIsSaving(true);
                let savedCount = 0;
                for (const item of images) {
                    try {
                        const base64 = await FileSystem.readAsStringAsync(item.uri, {
                            encoding: 'base64',
                        });
                        const displayName = item.filename.replace(/\.(jpe?g|png|webp)$/i, '');
                        const newUri = await StorageAccessFramework.createFileAsync(
                            permissions.directoryUri,
                            displayName,
                            item.mimeType
                        );
                        await FileSystem.writeAsStringAsync(newUri, base64, {
                            encoding: 'base64',
                        });
                        savedCount++;
                    } catch (err) {
                        console.error(`Failed to save ${item.filename}:`, err);
                    }
                }
                setIsSaving(false);
                if (savedCount === 0) {
                    Alert.alert(t('error'), t('failedToSave'));
                } else if (savedCount < images.length) {
                    Alert.alert(
                        t('savedSuccess'),
                        `${t('filesSavedCount', { count: savedCount })} (${savedCount}/${images.length})`
                    );
                } else {
                    Alert.alert(t('savedSuccess'), t('filesSavedCount', { count: savedCount }));
                }
            } else {
                await handleShareAll();
            }
        } catch (error) {
            setIsSaving(false);
            console.error('Save all images error:', error);
            Alert.alert(t('error'), t('failedToSave'));
        }
    };

    const handleShareAll = async () => {
        if (images.length === 0) {
            Alert.alert(t('error'), t('noFilesToShare'));
            return;
        }

        try {
            if (!(await Sharing.isAvailableAsync())) {
                Alert.alert(t('error'), t('sharingNotAvailable'));
                return;
            }
            if (images.length === 1) {
                await handleShareSingle(images[0]);
                return;
            }

            setIsSaving(true);
            const entries: { filename: string; data: Uint8Array }[] = [];
            for (const item of images) {
                const b64 = await FileSystem.readAsStringAsync(item.uri, { encoding: 'base64' });
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let k = 0; k < bin.length; k++) {
                    bytes[k] = bin.charCodeAt(k);
                }
                entries.push({ filename: item.filename, data: bytes });
            }
            const zipBytes = createZipArchive(entries);
            const zipBase64 = btoa(uint8ArrayToBinaryString(zipBytes));
            const base = (images[0]?.filename || 'images')
                .replace(/_p\d+\.[^.]+$/i, '')
                .replace(/_\d+\.[^.]+$/i, '');
            const zipUri = `${FileSystem.cacheDirectory}${base}_images_${Date.now()}.zip`;
            await FileSystem.writeAsStringAsync(zipUri, zipBase64, { encoding: 'base64' });
            setIsSaving(false);

            try {
                await Sharing.shareAsync(zipUri, {
                    mimeType: 'application/zip',
                    dialogTitle: `${t('shareTitle')} ${base}_images.zip`,
                });
            } finally {
                FileSystem.deleteAsync(zipUri, { idempotent: true }).catch(() => {});
            }
        } catch (error) {
            setIsSaving(false);
            console.error('Share all images error:', error);
            Alert.alert(t('error'), t('failedToShare'));
        }
    };

    const activePreviewItem = previewIndex !== null ? images[previewIndex] : null;

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <AppHeader
                title={t(isCompression ? 'compressResultTitle' : 'imageResultTitle')}
                subtitle={t(isCompression ? 'imagesCompressedCount' : 'imagesGeneratedCount', {
                    count: images.length,
                })}
                onBack={handleBack}
                backIcon="arrow-back"
                backLabel={t('back')}
                backAccessibilityLabel={t('back')}
                rightSlot={
                    <View
                        style={[
                            styles.formatPill,
                            {
                                backgroundColor: theme.accentSoft,
                                borderColor: theme.accentBorder,
                            },
                        ]}
                    >
                        <Text style={[styles.formatPillText, { color: theme.accent }]}>
                            {formatBadgeText}
                        </Text>
                    </View>
                }
            />

            <FlatList
                data={images}
                numColumns={2}
                keyExtractor={(item, idx) => `${item.pageNumber}-${idx}`}
                contentContainerStyle={styles.gridContent}
                columnWrapperStyle={styles.gridRow}
                showsVerticalScrollIndicator={false}
                initialNumToRender={8}
                maxToRenderPerBatch={6}
                windowSize={5}
                removeClippedSubviews={Platform.OS === 'android'}
                renderItem={({ item, index: idx }) => (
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
                                style={[
                                    styles.thumbWrapper,
                                    { backgroundColor: theme.surfaceElevated },
                                ]}
                                onPress={() => setPreviewIndex(idx)}
                                accessibilityRole="button"
                            >
                                <Image
                                    source={{ uri: item.uri }}
                                    style={styles.thumbImage}
                                    resizeMode="contain"
                                />
                                <View style={styles.pageBadge}>
                                    <Text style={styles.pageBadgeText}>
                                        {item.originalSize !== undefined
                                            ? `#${item.pageNumber}`
                                            : `P.${item.pageNumber}`}
                                    </Text>
                                </View>
                                <View style={styles.zoomBadge}>
                                    <Ionicons name="expand-outline" size={14} color="#FFFFFF" />
                                </View>
                            </Pressable>

                            <View style={styles.cardFooter}>
                                <Text
                                    style={[styles.cardFilename, { color: theme.text }]}
                                    numberOfLines={1}
                                >
                                    {item.filename}
                                </Text>
                                <Text style={[styles.cardDims, { color: theme.textMuted }]}>
                                    {item.width} x {item.height}
                                </Text>
                                <Text style={[styles.cardDims, { color: theme.textMuted }]}>
                                    {getCompressionSizeText(item.originalSize, item.size,
                                        (key, percent) => t(key, { percent })
                                    )}
                                </Text>
                                <View style={styles.cardActions}>
                                    <Pressable
                                        style={({ pressed }) => [
                                            styles.miniBtn,
                                            {
                                                backgroundColor: pressed
                                                    ? theme.surfacePressed
                                                    : theme.surfaceElevated,
                                            },
                                        ]}
                                        onPress={() => handleSaveSingle(item)}
                                        disabled={isSaving}
                                        accessibilityRole="button"
                                    >
                                        <Ionicons
                                            name="save-outline"
                                            size={14}
                                            color={theme.accent}
                                        />
                                        <Text
                                            style={[styles.miniBtnText, { color: theme.accent }]}
                                        >
                                            {t('saveImage')}
                                        </Text>
                                    </Pressable>
                                    <Pressable
                                        style={({ pressed }) => [
                                            styles.miniBtn,
                                            {
                                                backgroundColor: pressed
                                                    ? theme.surfacePressed
                                                    : theme.surfaceElevated,
                                            },
                                        ]}
                                        onPress={() => handleShareSingle(item)}
                                        accessibilityRole="button"
                                    >
                                        <Ionicons
                                            name="share-outline"
                                            size={14}
                                            color={theme.text}
                                        />
                                        <Text style={[styles.miniBtnText, { color: theme.text }]}>
                                            {t('shareImage')}
                                        </Text>
                                    </Pressable>
                                </View>
                            </View>
                        </View>
                )}
            />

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
                <Pressable
                    style={({ pressed }) => [
                        styles.primaryButton,
                        {
                            backgroundColor: theme.accent,
                            opacity: isSaving || pressed ? 0.8 : 1,
                        },
                    ]}
                    onPress={handleSaveAll}
                    disabled={isSaving}
                    accessibilityRole="button"
                >
                    {isSaving ? (
                        <ActivityIndicator size="small" color={theme.accentOnColor} />
                    ) : (
                        <>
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
                        </>
                    )}
                </Pressable>

                <View style={styles.secondaryRow}>
                    <Pressable
                        style={({ pressed }) => [
                            styles.secondaryButton,
                            {
                                backgroundColor: pressed
                                    ? theme.surfacePressed
                                    : theme.surfaceElevated,
                                borderColor: theme.border,
                            },
                        ]}
                        onPress={handleShareAll}
                        accessibilityRole="button"
                    >
                        <Ionicons
                            name="share-social-outline"
                            size={18}
                            color={theme.accent}
                        />
                        <Text style={[styles.secondaryButtonText, { color: theme.accent }]}>
                            {t('shareAll')}
                        </Text>
                    </Pressable>

                    <Pressable
                        style={({ pressed }) => [
                            styles.secondaryButton,
                            {
                                backgroundColor: pressed
                                    ? theme.surfacePressed
                                    : theme.surfaceElevated,
                                borderColor: theme.border,
                            },
                        ]}
                        onPress={handleBack}
                        accessibilityRole="button"
                    >
                        <Text style={[styles.secondaryButtonText, { color: theme.textSecondary }]}>
                            {openedFromHistory ? t('back') : t('backToHome')}
                        </Text>
                    </Pressable>
                </View>
            </View>

            {/* Full-Screen Preview Modal (intentionally dark studio backdrop for image clarity) */}
            <Modal
                visible={activePreviewItem !== null}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setPreviewIndex(null)}
            >
                <GestureHandlerRootView
                    style={[styles.modalBackdrop, { backgroundColor: theme.viewerBackground }]}
                >
                    <View style={[styles.modalHeader, { paddingTop: Math.max(insets.top, 16) }]}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.modalTitle} numberOfLines={1}>
                                {activePreviewItem?.filename}
                            </Text>
                            {activePreviewItem && (
                                <Text style={styles.modalSubtitle}>
                                    {isCompression
                                        ? `#${activePreviewItem.pageNumber}`
                                        : `P.${activePreviewItem.pageNumber}`}{' '}
                                    ({activePreviewItem.width} x {activePreviewItem.height})
                                </Text>
                            )}
                        </View>
                        <Pressable
                            style={styles.modalCloseBtn}
                            onPress={() => setPreviewIndex(null)}
                            accessibilityRole="button"
                            accessibilityLabel={t('close')}
                        >
                            <Ionicons name="close" size={22} color="#FFFFFF" />
                        </Pressable>
                    </View>

                    <View style={styles.modalImageContainer}>
                        {activePreviewItem && (
                            <ZoomableImage
                                uri={activePreviewItem.uri}
                                imageWidth={activePreviewItem.width}
                                imageHeight={activePreviewItem.height}
                            />
                        )}
                    </View>

                    <View
                        style={[styles.modalFooter, { paddingBottom: Math.max(insets.bottom, 20) }]}
                    >
                        <Pressable
                            style={[
                                styles.modalNavBtn,
                                (previewIndex === null || previewIndex <= 0) && { opacity: 0.3 },
                            ]}
                            disabled={previewIndex === null || previewIndex <= 0}
                            onPress={() =>
                                setPreviewIndex((prev) =>
                                    prev !== null && prev > 0 ? prev - 1 : prev
                                )
                            }
                            accessibilityRole="button"
                        >
                            <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                        </Pressable>

                        {activePreviewItem && (
                            <View style={styles.modalCenterActions}>
                                <Pressable
                                    style={styles.modalActionBtn}
                                    onPress={() => handleSaveSingle(activePreviewItem)}
                                    accessibilityRole="button"
                                >
                                    <Ionicons name="save-outline" size={18} color="#3B82F6" />
                                    <Text style={[styles.modalActionText, { color: '#FFFFFF' }]}>
                                        {t('saveImage')}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    style={styles.modalActionBtn}
                                    onPress={() => handleShareSingle(activePreviewItem)}
                                    accessibilityRole="button"
                                >
                                    <Ionicons name="share-outline" size={18} color="#FFFFFF" />
                                    <Text style={[styles.modalActionText, { color: '#FFFFFF' }]}>
                                        {t('shareImage')}
                                    </Text>
                                </Pressable>
                            </View>
                        )}

                        <Pressable
                            style={[
                                styles.modalNavBtn,
                                (previewIndex === null || previewIndex >= images.length - 1) && {
                                    opacity: 0.3,
                                },
                            ]}
                            disabled={previewIndex === null || previewIndex >= images.length - 1}
                            onPress={() =>
                                setPreviewIndex((prev) =>
                                    prev !== null && prev < images.length - 1 ? prev + 1 : prev
                                )
                            }
                            accessibilityRole="button"
                        >
                            <Ionicons name="chevron-forward" size={22} color="#FFFFFF" />
                        </Pressable>
                    </View>
                </GestureHandlerRootView>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    formatPill: {
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: radius.full,
    },
    formatPillText: {
        fontSize: 11,
        fontWeight: '700',
    },
    gridContent: {
        padding: spacing.lg,
        paddingBottom: spacing.xl,
    },
    gridRow: {
        justifyContent: 'space-between',
        marginBottom: spacing.md,
    },
    card: {
        width: CARD_WIDTH,
        borderRadius: radius.lg,
        borderWidth: 1,
        overflow: 'hidden',
    },
    thumbWrapper: {
        width: '100%',
        height: CARD_WIDTH * 1.25,
        position: 'relative',
    },
    thumbImage: {
        width: '100%',
        height: '100%',
    },
    pageBadge: {
        position: 'absolute',
        bottom: 6,
        left: 6,
        backgroundColor: 'rgba(10, 10, 11, 0.78)',
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
    },
    pageBadgeText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    zoomBadge: {
        position: 'absolute',
        top: 6,
        right: 6,
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: 'rgba(10, 10, 11, 0.65)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    cardFooter: {
        padding: 10,
        gap: 4,
    },
    cardFilename: {
        fontSize: 12,
        fontWeight: '600',
    },
    cardDims: {
        fontSize: 10,
    },
    cardActions: {
        flexDirection: 'row',
        gap: 6,
        marginTop: 6,
    },
    miniBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        minHeight: 34,
        borderRadius: radius.sm,
    },
    miniBtnText: {
        fontSize: 11,
        fontWeight: '700',
    },
    footer: {
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.md,
        borderTopWidth: 1,
        gap: spacing.sm,
    },
    primaryButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing.sm,
        minHeight: 50,
        borderRadius: radius.md,
    },
    primaryButtonText: {
        fontSize: 15,
        fontWeight: '700',
    },
    secondaryRow: {
        flexDirection: 'row',
        gap: spacing.sm,
    },
    secondaryButton: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        borderWidth: 1,
        minHeight: 44,
        borderRadius: radius.md,
    },
    secondaryButtonText: {
        fontSize: 14,
        fontWeight: '600',
    },
    modalBackdrop: {
        flex: 1,
    },
    modalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: spacing.lg,
        paddingBottom: spacing.md,
        gap: spacing.md,
    },
    modalTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    modalSubtitle: {
        fontSize: 12,
        color: '#A1A1AA',
        marginTop: 2,
    },
    modalCloseBtn: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        backgroundColor: '#1C1C21',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalImageContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        overflow: 'hidden',
    },
    modalFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.md,
    },
    modalNavBtn: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        backgroundColor: '#1C1C21',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalCenterActions: {
        flexDirection: 'row',
        gap: spacing.sm,
    },
    modalActionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: '#1C1C21',
        borderWidth: 1,
        borderColor: '#26262C',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: radius.md,
    },
    modalActionText: {
        fontSize: 13,
        fontWeight: '700',
    },
});
