import { ThemedText } from '@/components/themed-text';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { Ionicons } from '@expo/vector-icons';
import { Asset } from 'expo-asset';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Dimensions, Modal, StyleSheet, TouchableOpacity, View } from 'react-native';
import Pdf from 'react-native-pdf';
import { SafeAreaView } from 'react-native-safe-area-context';

interface PrivacyPolicyModalProps {
    visible: boolean;
    onAgree?: () => void;
    onClose?: () => void;
    isInitial?: boolean;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
    visible,
    onAgree,
    onClose,
    isInitial = false,
}) => {
    const { t, i18n } = useTranslation();
    const colorScheme = useColorScheme();
    const theme = Colors[colorScheme ?? 'light'];

    const [pdfUri, setPdfUri] = React.useState<string | null>(null);
    const [isLoading, setIsLoading] = React.useState(true);

    React.useEffect(() => {
        const loadPdf = async () => {
            try {
                setIsLoading(true);
                const module = i18n.language.startsWith('ja')
                    ? require('../assets/pdf/privacy_policy_ja.pdf')
                    : require('../assets/pdf/privacy_policy_en.pdf');

                const asset = Asset.fromModule(module);
                await asset.downloadAsync();
                setPdfUri(asset.localUri || asset.uri);
            } catch (error) {
                console.error('Failed to load PDF asset:', error);
            } finally {
                setIsLoading(false);
            }
        };

        if (visible) {
            loadPdf();
        }
    }, [visible, i18n.language]);

    return (
        <Modal
            visible={visible}
            animationType="slide"
            presentationStyle="fullScreen"
            onRequestClose={() => {
                if (!isInitial && onClose) onClose();
            }}
        >
            <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]}>
                <View style={styles.header}>
                    <ThemedText type="title" style={styles.title}>
                        {t('privacyPolicy')}
                    </ThemedText>
                    {!isInitial && onClose && (
                        <TouchableOpacity onPress={onClose} style={styles.closeButton}>
                            <Ionicons name="close" size={28} color={theme.text} />
                        </TouchableOpacity>
                    )}
                </View>

                <View style={styles.pdfContainer}>
                    {isLoading ? (
                        <ActivityIndicator size="large" color={theme.tint} />
                    ) : (
                        pdfUri && (
                            <Pdf
                                source={{ uri: pdfUri, cache: true }}
                                style={styles.pdf}
                                onError={(error) => {
                                    console.log('PDF Error:', error);
                                }}
                            />
                        )
                    )}
                </View>

                {isInitial && onAgree && (
                    <View style={[styles.footer, { borderTopColor: theme.icon }]}>
                        <TouchableOpacity
                            style={styles.agreeButton}
                            onPress={onAgree}
                        >
                            <ThemedText style={styles.agreeButtonText}>
                                {t('agreeAndContinue')}
                            </ThemedText>
                        </TouchableOpacity>
                    </View>
                )}
            </SafeAreaView>
        </Modal>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 16,
        borderBottomWidth: 1,
        borderBottomColor: '#ccc',
    },
    title: {
        fontSize: 20,
        fontWeight: 'bold',
    },
    closeButton: {
        position: 'absolute',
        right: 16,
    },
    pdfContainer: {
        flex: 1,
        justifyContent: 'flex-start',
        alignItems: 'center',
    },
    pdf: {
        flex: 1,
        width: Dimensions.get('window').width,
        height: Dimensions.get('window').height,
    },
    footer: {
        padding: 16,
        borderTopWidth: 1,
        alignItems: 'center',
    },
    agreeButton: {
        backgroundColor: '#007AFF',
        paddingVertical: 12,
        paddingHorizontal: 32,
        borderRadius: 8,
        width: '100%',
        alignItems: 'center',
    },
    agreeButtonText: {
        color: '#fff',
        fontSize: 18,
        fontWeight: 'bold',
    },
});
