import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useLayoutEffect } from 'react';
import { Alert, Dimensions, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Pdf from 'react-native-pdf';
// Import from legacy to get StorageAccessFramework and helper methods
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { useTranslation } from 'react-i18next';
const { StorageAccessFramework } = FileSystem;

export default function ResultScreen() {
    const { uri, filename } = useLocalSearchParams<{ uri: string; filename: string }>();
    const navigation = useNavigation();
    const router = useRouter();
    const { t } = useTranslation();

    useLayoutEffect(() => {
        navigation.setOptions({
            title: t('resultTitle'),
            headerLeft: () => (
                <TouchableOpacity onPress={() => router.replace('/(tabs)')} style={{ marginLeft: 10 }}>
                    <Ionicons name="home-outline" size={24} color="#FFFFFF" />
                </TouchableOpacity>
            ),
            headerStyle: {
                backgroundColor: '#1E1E1E',
            },
            headerTintColor: '#FFFFFF',
        });
    }, [navigation, t, router]);

    const handleShare = async () => {
        if (!uri) return;
        if (await Sharing.isAvailableAsync()) {
            await Sharing.shareAsync(uri, {
                dialogTitle: `${t('shareTitle')} ${filename}`
            });
        } else {
            Alert.alert(t('error'), t('shareNotAvailable'));
        }
    };

    const handleSaveToDevice = async () => {
        if (!uri) return;

        try {
            if (Platform.OS === 'android') {
                const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();

                if (permissions.granted) {
                    // Use string 'base64' instead of Enum to avoid potential undefined issues
                    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
                    const newUri = await StorageAccessFramework.createFileAsync(permissions.directoryUri, filename || 'converted.pdf', 'application/pdf');
                    await FileSystem.writeAsStringAsync(newUri, base64, { encoding: 'base64' });
                    Alert.alert(t('savedSuccess'), t('savedMessage'));
                }
            } else {
                // iOS fallback
                handleShare();
            }
        } catch (error) {
            console.error('Save Error:', error);
            const errorMessage = error instanceof Error ? error.message : JSON.stringify(error);
            Alert.alert(t('error'), `Failed to save file.\n${errorMessage}`);
        }
    };

    if (!uri) {
        return (
            <View style={styles.container}>
                <Text>Error: No URI provided.</Text>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <Pdf
                source={{ uri: uri, cache: true }}
                onLoadComplete={(numberOfPages, filePath) => {
                    console.log(`Number of pages: ${numberOfPages}`);
                }}
                onPageChanged={(page, numberOfPages) => {
                    console.log(`Current page: ${page}`);
                }}
                onError={(error) => {
                    console.log(error);
                    Alert.alert(t('error'), error.toString());
                }}
                onPressLink={(uri) => {
                    console.log(`Link pressed: ${uri}`);
                }}
                style={styles.pdf}
            />

            <View style={styles.footer}>
                <TouchableOpacity style={[styles.button, styles.saveButton]} onPress={handleSaveToDevice}>
                    <Ionicons name="save-outline" size={24} color="white" style={{ marginRight: 10 }} />
                    <Text style={styles.buttonText}>{t('saveToDevice')}</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.button} onPress={handleShare}>
                    <Ionicons name="share-outline" size={24} color="white" style={{ marginRight: 10 }} />
                    <Text style={styles.buttonText}>{t('shareFile')}</Text>
                </TouchableOpacity>

                <TouchableOpacity style={[styles.button, styles.secondaryButton]} onPress={() => router.replace('/(tabs)')}>
                    <Text style={styles.secondaryButtonText}>{t('backToHome')}</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'flex-start',
        alignItems: 'center',
        backgroundColor: '#121212',
    },
    pdf: {
        flex: 1,
        width: Dimensions.get('window').width,
        height: Dimensions.get('window').height,
    },
    footer: {
        width: '100%',
        padding: 20,
        backgroundColor: '#1E1E1E',
        borderTopWidth: 1,
        borderTopColor: '#2C2C2C',
        flexDirection: 'column',
        gap: 10,
    },
    button: {
        backgroundColor: '#007AFF',
        padding: 15,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
    },
    buttonText: {
        color: 'white',
        fontSize: 16,
        fontWeight: '600',
    },
    saveButton: {
        backgroundColor: '#28a745', // Green for save
    },
    secondaryButton: {
        backgroundColor: '#2C2C2C',
        borderWidth: 1,
        borderColor: '#3C3C3C',
    },
    secondaryButtonText: {
        color: '#E0E0E0',
        fontSize: 16,
        fontWeight: '600',
    },
});
