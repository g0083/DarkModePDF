import * as FileSystem from 'expo-file-system/legacy';
import type { Router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import type { TFunction } from 'i18next';
import { Alert } from 'react-native';
import { SettingsStorage, type HistoryItem } from './settingsStorage';

export async function previewHistoryItem(
    item: HistoryItem,
    router: Router,
    t: TFunction,
    onItemRemoved?: () => void
) {
    try {
        if (item.fileType === 'image' && item.images && item.images.length > 0) {
            const existingImages = [];
            for (const img of item.images) {
                try {
                    const info = await FileSystem.getInfoAsync(img.uri);
                    if (info.exists) {
                        existingImages.push(img);
                    }
                } catch {
                    // skip inaccessible image
                }
            }

            if (existingImages.length > 0) {
                router.push({
                    pathname: '/image-result' as any,
                    params: {
                        images: JSON.stringify(existingImages),
                        format: item.format || 'jpeg',
                        quality: String(item.quality ?? 85),
                        fromHistory: 'true',
                    },
                });
                return;
            }

            promptRemoveMissingEntry(item, t, onItemRemoved);
            return;
        }

        const fileInfo = await FileSystem.getInfoAsync(item.path);
        if (fileInfo.exists) {
            router.push({
                pathname: '/result' as any,
                params: {
                    uri: item.path,
                    filename: item.filename,
                    fromHistory: 'true',
                },
            });
        } else {
            promptRemoveMissingEntry(item, t, onItemRemoved);
        }
    } catch (error) {
        console.error('Error previewing history item:', error);
        Alert.alert(t('error'), t('fileNotFound'));
    }
}

export async function shareHistoryItem(
    item: HistoryItem,
    t: TFunction,
    onItemRemoved?: () => void
) {
    try {
        const targetPath =
            item.fileType === 'image' && item.images && item.images.length > 0
                ? item.images[0].uri
                : item.path;

        const fileInfo = await FileSystem.getInfoAsync(targetPath);
        if (!fileInfo.exists) {
            promptRemoveMissingEntry(item, t, onItemRemoved);
            return;
        }

        if (!(await Sharing.isAvailableAsync())) {
            Alert.alert(t('error'), t('sharingNotAvailable'));
            return;
        }

        const mimeType =
            item.fileType === 'image' && item.images && item.images.length > 0
                ? item.images[0].mimeType
                : 'application/pdf';

        await Sharing.shareAsync(targetPath, {
            mimeType,
            dialogTitle: `${t('shareTitle')} ${item.filename}`,
        });
    } catch (error) {
        console.error('Error sharing history item:', error);
        Alert.alert(t('error'), t('failedToShare'));
    }
}

function promptRemoveMissingEntry(
    item: HistoryItem,
    t: TFunction,
    onItemRemoved?: () => void
) {
    Alert.alert(
        t('removeMissingEntryTitle'),
        t('removeMissingEntryMessage'),
        [
            { text: t('cancel'), style: 'cancel' },
            {
                text: t('remove'),
                style: 'destructive',
                onPress: async () => {
                    await SettingsStorage.removeHistoryItem(item.id);
                    onItemRemoved?.();
                },
            },
        ]
    );
}
