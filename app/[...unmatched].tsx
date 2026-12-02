import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';
import { spacing } from '../theme/tokens';

/**
 * Catch-all route to handle unmatched routes, primarily for ACTION_VIEW intents.
 * Extracts the incoming PDF URI and redirects to the home screen.
 */
export default function UnmatchedRoute() {
    const params = useLocalSearchParams();
    const router = useRouter();
    const { t } = useTranslation();
    const { theme } = useAppTheme();
    const [status, setStatus] = useState('Processing...');

    useEffect(() => {
        const handleIncomingFile = async () => {
            try {
                const unmatchedPath = params.unmatched;

                if (!unmatchedPath || (Array.isArray(unmatchedPath) && unmatchedPath.length === 0)) {
                    setStatus('No file path received');
                    setTimeout(() => router.replace('/'), 1500);
                    return;
                }

                const pathSegments = Array.isArray(unmatchedPath) ? unmatchedPath : [unmatchedPath];
                const pathString = pathSegments.join('/');
                const possibleContentUri = `content://${pathString}`;

                try {
                    const fileInfo = await FileSystem.getInfoAsync(possibleContentUri);

                    if (fileInfo.exists) {
                        const fileName = `shared_${Date.now()}.pdf`;
                        const cacheUri = `${FileSystem.cacheDirectory}${fileName}`;

                        await FileSystem.copyAsync({
                            from: possibleContentUri,
                            to: cacheUri,
                        });

                        Alert.alert(
                            t('title') || 'PDF Received',
                            `${t('selectedFile') || 'File:'} ${fileName}`,
                            [
                                {
                                    text: 'OK',
                                    onPress: () => {
                                        router.replace({
                                            pathname: '/',
                                            params: {
                                                sharedFileUri: cacheUri,
                                                sharedFileName: fileName,
                                            },
                                        });
                                    },
                                },
                            ]
                        );
                        return;
                    }
                } catch (fileError) {
                    console.log('Could not access content URI:', fileError);
                }

                setStatus('Could not access the file. Redirecting...');
                Alert.alert(
                    'File Access Error',
                    `Could not open the file from: ${pathString}\n\nPlease try sharing the PDF instead of opening it directly.`,
                    [{ text: 'OK', onPress: () => router.replace('/') }]
                );
            } catch (error) {
                console.error('Error handling incoming file:', error);
                setStatus('Error processing file');
                setTimeout(() => router.replace('/'), 2500);
            }
        };
        handleIncomingFile();
    }, [params.unmatched, router, t]);

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.text, { color: theme.text }]}>{status}</Text>
            <Text style={[styles.subtext, { color: theme.textMuted }]}>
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
        justifyContent: 'center',
        alignItems: 'center',
        padding: spacing.xl,
    },
    text: {
        fontSize: 16,
        fontWeight: '600',
        marginTop: spacing.lg,
        textAlign: 'center',
    },
    subtext: {
        fontSize: 12,
        marginTop: spacing.sm,
        textAlign: 'center',
    },
});
