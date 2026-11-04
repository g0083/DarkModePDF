import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { useTranslation } from 'react-i18next';

export default function BatchResultScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const params = useLocalSearchParams();

    const results: { filename: string, uri: string, success: boolean }[] = JSON.parse(params.results as string);
    const successCount = parseInt(params.successCount as string);
    const failedCount = parseInt(params.failedCount as string);

    const handleShareAll = async () => {
        const successfulFiles = results.filter(r => r.success);
        if (successfulFiles.length === 0) {
            Alert.alert(t('error'), t('noFilesToShare'));
            return;
        }

        try {
            if (!(await Sharing.isAvailableAsync())) {
                Alert.alert(t('error'), t('sharingNotAvailable'));
                return;
            }

            // Share first file (Android limitation: can't share multiple files directly with expo-sharing)
            // For multiple files, we would need to use a different approach
            if (successfulFiles.length === 1) {
                await Sharing.shareAsync(successfulFiles[0].uri, {
                    dialogTitle: t('shareTitle')
                });
            } else {
                // Share one by one
                for (const file of successfulFiles) {
                    await Sharing.shareAsync(file.uri, {
                        dialogTitle: `${t('shareTitle')} ${file.filename}`
                    });
                }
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
                    dialogTitle: `${t('shareTitle')} ${filename}`
                });
            } else {
                Alert.alert(t('error'), t('sharingNotAvailable'));
            }
        } catch (error) {
            console.error('Share error:', error);
            Alert.alert(t('error'), t('failedToShare'));
        }
    };

    const handleSaveAllToDevice = async () => {
        const successfulFiles = results.filter(r => r.success);
        if (successfulFiles.length === 0) {
            Alert.alert(t('error'), t('noFilesToSave'));
            return;
        }

        try {
            // Request storage permission using StorageAccessFramework
            const permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();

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

                    await FileSystem.StorageAccessFramework.createFileAsync(
                        permissions.directoryUri,
                        file.filename,
                        'application/pdf'
                    ).then(async (uri) => {
                        await FileSystem.writeAsStringAsync(uri, fileContent, {
                            encoding: 'base64',
                        });
                    });

                    savedCount++;
                } catch (error) {
                    console.error(`Failed to save ${file.filename}:`, error);
                }
            }

            Alert.alert(
                t('success'),
                t('filesSavedCount', { count: savedCount })
            );
        } catch (error) {
            console.error('Save error:', error);
            Alert.alert(t('error'), t('failedToSave'));
        }
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>{t('batchComplete')}</Text>
                <View style={styles.stats}>
                    <View style={styles.statItem}>
                        <Ionicons name="checkmark-circle" size={24} color="#4CAF50" />
                        <Text style={styles.statText}>{t('successCount', { count: successCount })}</Text>
                    </View>
                    {failedCount > 0 && (
                        <View style={styles.statItem}>
                            <Ionicons name="close-circle" size={24} color="#F44336" />
                            <Text style={styles.statText}>{t('failedCount', { count: failedCount })}</Text>
                        </View>
                    )}
                </View>
            </View>

            <ScrollView style={styles.filesList}>
                {results.map((result, index) => (
                    <View key={index} style={[
                        styles.fileItem,
                        !result.success && styles.fileItemError
                    ]}>
                        <View style={styles.fileItemContent}>
                            <Ionicons
                                name={result.success ? 'checkmark-circle' : 'close-circle'}
                                size={24}
                                color={result.success ? '#4CAF50' : '#F44336'}
                            />
                            <Text style={styles.fileName} numberOfLines={2}>{result.filename}</Text>
                        </View>
                        {result.success && (
                            <TouchableOpacity
                                style={styles.shareButton}
                                onPress={() => handleShareFile(result.uri, result.filename)}
                            >
                                <Ionicons name="share-outline" size={20} color="#007AFF" />
                            </TouchableOpacity>
                        )}
                    </View>
                ))}
            </ScrollView>

            <View style={styles.actions}>
                {successCount > 0 && (
                    <>
                        <TouchableOpacity style={styles.primaryButton} onPress={handleShareAll}>
                            <Ionicons name="share-social-outline" size={20} color="white" />
                            <Text style={styles.primaryButtonText}>{t('shareAll')}</Text>
                        </TouchableOpacity>

                        <TouchableOpacity style={styles.secondaryButton} onPress={handleSaveAllToDevice}>
                            <Ionicons name="save-outline" size={20} color="#007AFF" />
                            <Text style={styles.secondaryButtonText}>{t('saveAllToDevice')}</Text>
                        </TouchableOpacity>
                    </>
                )}

                <TouchableOpacity
                    style={styles.backButton}
                    onPress={() => router.back()}
                >
                    <Text style={styles.backButtonText}>{t('convertMore')}</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#121212', // Dark background
    },
    header: {
        padding: 20,
        borderBottomWidth: 1,
        borderBottomColor: '#2C2C2C',
    },
    title: {
        fontSize: 22,
        fontWeight: 'bold',
        color: '#FFFFFF', // White text
        marginBottom: 15,
        textAlign: 'center',
    },
    stats: {
        flexDirection: 'row',
        justifyContent: 'center',
        gap: 20,
    },
    statItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    statText: {
        fontSize: 16,
        fontWeight: '600',
        color: '#B0B0B0', // Light gray
    },
    filesList: {
        flex: 1,
        padding: 15,
    },
    fileItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 15,
        backgroundColor: '#1E1E1E', // Dark card
        borderRadius: 10,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: '#2C2C2C',
    },
    fileItemError: {
        backgroundColor: '#3C1E1E', // Dark red tint
        borderColor: '#6C2C2C',
    },
    fileItemContent: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        marginRight: 10,
    },
    fileName: {
        fontSize: 14,
        color: '#E0E0E0', // Light text
        marginLeft: 12,
        flex: 1,
    },
    shareButton: {
        padding: 8,
    },
    actions: {
        padding: 20,
        borderTopWidth: 1,
        borderTopColor: '#2C2C2C',
        gap: 12,
    },
    primaryButton: {
        flexDirection: 'row',
        backgroundColor: '#007AFF',
        paddingVertical: 15,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.3,
        shadowRadius: 4,
        elevation: 4,
    },
    primaryButtonText: {
        color: 'white',
        fontSize: 16,
        fontWeight: 'bold',
    },
    secondaryButton: {
        flexDirection: 'row',
        backgroundColor: '#2C2C2C', // Dark secondary button
        paddingVertical: 15,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        borderWidth: 2,
        borderColor: '#007AFF',
    },
    secondaryButtonText: {
        color: '#007AFF',
        fontSize: 16,
        fontWeight: 'bold',
    },
    backButton: {
        paddingVertical: 12,
        alignItems: 'center',
    },
    backButtonText: {
        color: '#909090', // Medium gray
        fontSize: 16,
    },
});
