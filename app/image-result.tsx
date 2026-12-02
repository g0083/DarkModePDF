import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Alert,
    Dimensions,
    Image,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ZoomableImage from '../components/ZoomableImage';
import type { GeneratedImageItem, ImageExportFormat } from '../utils/pdfUtils';

const { StorageAccessFramework } = FileSystem;
const SCREEN_WIDTH = Dimensions.get('window').width;
const CARD_WIDTH = (SCREEN_WIDTH - 32 - 12) / 2;

export default function ImageResultScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const params = useLocalSearchParams<{
        images?: string;
        format?: string;
        quality?: string;
    }>();

    const images: GeneratedImageItem[] = useMemo(() => {
        try {
            return params.images ? JSON.parse(params.images) : [];
        } catch {
            return [];
        }
    }, [params.images]);

    const format = (params.format as ImageExportFormat) || 'jpeg';
    const quality = params.quality ? parseInt(params.quality, 10) : 85;

    const [previewIndex, setPreviewIndex] = useState<number | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    const formatBadgeText =
        format === 'png'
            ? 'PNG'
            : `${format.toUpperCase()} ${quality}%`;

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
                if (!permissions.granted) {
                    return;
                }
                setIsSaving(true);
                const base64 = await FileSystem.readAsStringAsync(item.uri, { encoding: 'base64' });
                const newUri = await StorageAccessFramework.createFileAsync(
                    permissions.directoryUri,
                    item.filename,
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
                        const newUri = await StorageAccessFramework.createFileAsync(
                            permissions.directoryUri,
                            item.filename,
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
                Alert.alert(t('savedSuccess'), t('filesSavedCount', { count: savedCount }));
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
            for (const item of images) {
                await Sharing.shareAsync(item.uri, {
                    mimeType: item.mimeType,
                    dialogTitle: `${t('shareTitle')} ${item.filename}`,
                });
            }
        } catch (error) {
            console.error('Share all images error:', error);
            Alert.alert(t('error'), t('failedToShare'));
        }
    };

    const activePreviewItem = previewIndex !== null ? images[previewIndex] : null;

    return (
        <View style={styles.container}>
            {/* Top Header */}
            <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) }]}>
                <TouchableOpacity
                    style={styles.headerBtn}
                    onPress={() => router.replace('/(tabs)')}
                    activeOpacity={0.7}
                >
                    <Ionicons name="home-outline" size={20} color="#FFFFFF" />
                </TouchableOpacity>
                <View style={styles.headerCenter}>
                    <Ionicons name="checkmark-circle" size={18} color="#00B894" />
                    <Text style={styles.headerTitle}>{t('imageResultTitle')}</Text>
                </View>
                <View style={styles.formatPill}>
                    <Text style={styles.formatPillText}>{formatBadgeText}</Text>
                </View>
            </View>

            {/* Summary Banner */}
            <View style={styles.summaryBanner}>
                <Text style={styles.summaryText}>
                    {t('imagesGeneratedCount', { count: images.length })}
                </Text>
            </View>

            {/* Image Grid */}
            <ScrollView
                contentContainerStyle={styles.gridContent}
                showsVerticalScrollIndicator={false}
            >
                <View style={styles.grid}>
                    {images.map((item, idx) => (
                        <View key={`${item.pageNumber}-${idx}`} style={styles.card}>
                            <TouchableOpacity
                                style={styles.thumbWrapper}
                                onPress={() => setPreviewIndex(idx)}
                                activeOpacity={0.85}
                            >
                                <Image
                                    source={{ uri: item.uri }}
                                    style={styles.thumbImage}
                                    resizeMode="cover"
                                />
                                <View style={styles.pageBadge}>
                                    <Text style={styles.pageBadgeText}>P.{item.pageNumber}</Text>
                                </View>
                                <View style={styles.zoomBadge}>
                                    <Ionicons name="expand-outline" size={14} color="#FFFFFF" />
                                </View>
                            </TouchableOpacity>

                            <View style={styles.cardFooter}>
                                <Text style={styles.cardFilename} numberOfLines={1}>
                                    {item.filename}
                                </Text>
                                <Text style={styles.cardDims}>
                                    {item.width} x {item.height}
                                </Text>
                                <View style={styles.cardActions}>
                                    <TouchableOpacity
                                        style={styles.miniBtn}
                                        onPress={() => handleSaveSingle(item)}
                                        disabled={isSaving}
                                    >
                                        <Ionicons name="save-outline" size={14} color="#00B894" />
                                        <Text style={[styles.miniBtnText, { color: '#00B894' }]}>
                                            {t('saveImage')}
                                        </Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.miniBtn}
                                        onPress={() => handleShareSingle(item)}
                                    >
                                        <Ionicons name="share-outline" size={14} color="#00D9FF" />
                                        <Text style={[styles.miniBtnText, { color: '#00D9FF' }]}>
                                            {t('shareImage')}
                                        </Text>
                                    </TouchableOpacity>
                                </View>
                            </View>
                        </View>
                    ))}
                </View>
            </ScrollView>

            {/* Bottom Bulk Action Bar */}
            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                <TouchableOpacity
                    style={[styles.primaryButton, isSaving && { opacity: 0.6 }]}
                    onPress={handleSaveAll}
                    disabled={isSaving}
                    activeOpacity={0.85}
                >
                    {isSaving ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                        <>
                            <Ionicons name="save-outline" size={20} color="#FFFFFF" />
                            <Text style={styles.primaryButtonText}>{t('saveAllToDevice')}</Text>
                        </>
                    )}
                </TouchableOpacity>

                <View style={styles.secondaryRow}>
                    <TouchableOpacity
                        style={styles.secondaryButton}
                        onPress={handleShareAll}
                        activeOpacity={0.8}
                    >
                        <Ionicons name="share-social-outline" size={18} color="#00D9FF" />
                        <Text style={styles.secondaryButtonText}>{t('shareAll')}</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={styles.ghostButton}
                        onPress={() => router.replace('/(tabs)')}
                        activeOpacity={0.8}
                    >
                        <Text style={styles.ghostButtonText}>{t('backToHome')}</Text>
                    </TouchableOpacity>
                </View>
            </View>

            {/* Full-Screen Preview Modal */}
            <Modal
                visible={activePreviewItem !== null}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setPreviewIndex(null)}
            >
                <GestureHandlerRootView style={styles.modalBackdrop}>
                    <View style={[styles.modalHeader, { paddingTop: Math.max(insets.top, 16) }]}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.modalTitle} numberOfLines={1}>
                                {activePreviewItem?.filename}
                            </Text>
                            {activePreviewItem && (
                                <Text style={styles.modalSubtitle}>
                                    P.{activePreviewItem.pageNumber} ({activePreviewItem.width} x{' '}
                                    {activePreviewItem.height})
                                </Text>
                            )}
                        </View>
                        <TouchableOpacity
                            style={styles.modalCloseBtn}
                            onPress={() => setPreviewIndex(null)}
                        >
                            <Ionicons name="close" size={22} color="#FFFFFF" />
                        </TouchableOpacity>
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

                    <View style={[styles.modalFooter, { paddingBottom: Math.max(insets.bottom, 20) }]}>
                        <TouchableOpacity
                            style={[
                                styles.modalNavBtn,
                                (previewIndex === null || previewIndex <= 0) && { opacity: 0.3 },
                            ]}
                            disabled={previewIndex === null || previewIndex <= 0}
                            onPress={() =>
                                setPreviewIndex(prev => (prev !== null && prev > 0 ? prev - 1 : prev))
                            }
                        >
                            <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                        </TouchableOpacity>

                        {activePreviewItem && (
                            <View style={styles.modalCenterActions}>
                                <TouchableOpacity
                                    style={styles.modalActionBtn}
                                    onPress={() => handleSaveSingle(activePreviewItem)}
                                >
                                    <Ionicons name="save-outline" size={18} color="#00B894" />
                                    <Text style={[styles.modalActionText, { color: '#00B894' }]}>
                                        {t('saveImage')}
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={styles.modalActionBtn}
                                    onPress={() => handleShareSingle(activePreviewItem)}
                                >
                                    <Ionicons name="share-outline" size={18} color="#00D9FF" />
                                    <Text style={[styles.modalActionText, { color: '#00D9FF' }]}>
                                        {t('shareImage')}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        )}

                        <TouchableOpacity
                            style={[
                                styles.modalNavBtn,
                                (previewIndex === null || previewIndex >= images.length - 1) && {
                                    opacity: 0.3,
                                },
                            ]}
                            disabled={previewIndex === null || previewIndex >= images.length - 1}
                            onPress={() =>
                                setPreviewIndex(prev =>
                                    prev !== null && prev < images.length - 1 ? prev + 1 : prev
                                )
                            }
                        >
                            <Ionicons name="chevron-forward" size={22} color="#FFFFFF" />
                        </TouchableOpacity>
                    </View>
                </GestureHandlerRootView>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#0E1117',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingBottom: 12,
        backgroundColor: '#0E1117',
        borderBottomWidth: 1,
        borderBottomColor: '#1A1F2C',
    },
    headerBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: '#161B26',
        justifyContent: 'center',
        alignItems: 'center',
    },
    headerCenter: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    headerTitle: {
        fontSize: 16,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    formatPill: {
        backgroundColor: '#00B89425',
        borderWidth: 1,
        borderColor: '#00B89460',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 12,
    },
    formatPillText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#00B894',
    },
    summaryBanner: {
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: '#151922',
        borderBottomWidth: 1,
        borderBottomColor: '#1F2533',
    },
    summaryText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#CBD5E1',
        textAlign: 'center',
    },
    gridContent: {
        padding: 16,
        paddingBottom: 24,
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
    },
    card: {
        width: CARD_WIDTH,
        backgroundColor: '#151922',
        borderRadius: 14,
        borderWidth: 1,
        borderColor: '#232938',
        overflow: 'hidden',
    },
    thumbWrapper: {
        width: '100%',
        height: CARD_WIDTH * 1.25,
        backgroundColor: '#1E2330',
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
        backgroundColor: 'rgba(0, 0, 0, 0.72)',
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
        backgroundColor: 'rgba(0, 0, 0, 0.6)',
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
        color: '#FFFFFF',
    },
    cardDims: {
        fontSize: 10,
        color: '#64748B',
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
        backgroundColor: '#1E2536',
        paddingVertical: 6,
        borderRadius: 8,
    },
    miniBtnText: {
        fontSize: 11,
        fontWeight: '600',
    },
    footer: {
        paddingHorizontal: 16,
        paddingTop: 12,
        backgroundColor: '#12161F',
        borderTopWidth: 1,
        borderTopColor: '#232938',
        gap: 10,
    },
    primaryButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: '#00B894',
        height: 50,
        borderRadius: 12,
    },
    primaryButtonText: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '700',
    },
    secondaryRow: {
        flexDirection: 'row',
        gap: 10,
    },
    secondaryButton: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        backgroundColor: '#162338',
        borderWidth: 1,
        borderColor: '#00D9FF40',
        height: 44,
        borderRadius: 10,
    },
    secondaryButtonText: {
        color: '#00D9FF',
        fontSize: 14,
        fontWeight: '600',
    },
    ghostButton: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#1B2130',
        height: 44,
        borderRadius: 10,
    },
    ghostButtonText: {
        color: '#CBD5E1',
        fontSize: 14,
        fontWeight: '600',
    },
    modalBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(6, 8, 12, 0.96)',
    },
    modalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingBottom: 12,
        gap: 12,
    },
    modalTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    modalSubtitle: {
        fontSize: 12,
        color: '#94A3B8',
        marginTop: 2,
    },
    modalCloseBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: '#1E2536',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalImageContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        overflow: 'hidden',
    },
    modalImage: {
        width: '100%',
        height: '100%',
    },
    modalFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingTop: 12,
    },
    modalNavBtn: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: '#1E2536',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalCenterActions: {
        flexDirection: 'row',
        gap: 10,
    },
    modalActionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: '#151922',
        borderWidth: 1,
        borderColor: '#232938',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 10,
    },
    modalActionText: {
        fontSize: 13,
        fontWeight: '700',
    },
});
