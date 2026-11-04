import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';

/**
 * Catch-all route to handle unmatched routes, primarily for ACTION_VIEW intents.
 * When Chrome or other apps open a PDF with this app, the intent data comes as a route path.
 * This component extracts the file URI and redirects to the home screen with the file selected.
 */
export default function UnmatchedRoute() {
    const params = useLocalSearchParams();
    const router = useRouter();
    const { t } = useTranslation();
    const [status, setStatus] = useState('Processing...');

    useEffect(() => {
        const handleIncomingFile = async () => {
        try {
            // The unmatched route path contains the file info
            // Example: pdfdarkmode://media/external/downloads/1000063473
            // params.unmatched will be an array like ['media', 'external', 'downloads', '1000063473']
            const unmatchedPath = params.unmatched;

            if (!unmatchedPath || (Array.isArray(unmatchedPath) && unmatchedPath.length === 0)) {
                setStatus('No file path received');
                setTimeout(() => router.replace('/(tabs)'), 2000);
                return;
            }

            // Reconstruct the content URI from the path segments
            const pathSegments = Array.isArray(unmatchedPath) ? unmatchedPath : [unmatchedPath];
            const pathString = pathSegments.join('/');

            // The original URI was likely content://media/external/downloads/ID
            // Let's try to construct it
            const possibleContentUri = `content://${pathString}`;

            console.log('Attempting to handle file:', possibleContentUri);

            // Try to get file info
            try {
                const fileInfo = await FileSystem.getInfoAsync(possibleContentUri);

                if (fileInfo.exists) {
                    // Copy to cache for processing
                    const fileName = `shared_${Date.now()}.pdf`;
                    const cacheUri = `${FileSystem.cacheDirectory}${fileName}`;

                    await FileSystem.copyAsync({
                        from: possibleContentUri,
                        to: cacheUri
                    });

                    // Navigate to home with the file
                    Alert.alert(
                        t('title') || 'PDF Received',
                        `${t('selectedFile') || 'File:'} ${fileName}`,
                        [
                            {
                                text: 'OK',
                                onPress: () => {
                                    // Store file info for home screen to pick up
                                    // Using global state or AsyncStorage would be better, but for now redirect
                                    router.replace({
                                        pathname: '/(tabs)',
                                        params: { sharedFileUri: cacheUri, sharedFileName: fileName }
                                    });
                                }
                            }
                        ]
                    );
                    return;
                }
            } catch (fileError) {
                console.log('Could not access content URI:', fileError);
            }

            // If direct access failed, show error and redirect
            setStatus('Could not access the file. Redirecting...');
            Alert.alert(
                'File Access Error',
                `Could not open the file from: ${pathString}\n\nPlease try sharing the PDF instead of opening it directly.`,
                [{ text: 'OK', onPress: () => router.replace('/(tabs)') }]
            );

        } catch (error) {
            console.error('Error handling incoming file:', error);
            setStatus('Error processing file');
            setTimeout(() => router.replace('/(tabs)'), 3000);
        }
        };
        handleIncomingFile();
    }, [params.unmatched, router, t]);

    return (
        <View style={styles.container}>
            <ActivityIndicator size="large" color="#007AFF" />
            <Text style={styles.text}>{status}</Text>
            <Text style={styles.subtext}>
                {Array.isArray(params.unmatched)
                    ? params.unmatched.join('/')
                    : params.unmatched || 'Unknown path'}
            </Text>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#121212',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    text: {
        color: '#FFFFFF',
        fontSize: 18,
        marginTop: 20,
        textAlign: 'center',
    },
    subtext: {
        color: '#888888',
        fontSize: 12,
        marginTop: 10,
        textAlign: 'center',
    },
});
