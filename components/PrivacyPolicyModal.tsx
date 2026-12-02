import { Ionicons } from '@expo/vector-icons';
import { Asset } from 'expo-asset';
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Dimensions,
    Modal,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import Pdf from 'react-native-pdf';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../theme/ThemeContext';
import { iconSize, radius, spacing } from '../theme/tokens';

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
    const { theme } = useAppTheme();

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
                <View
                    style={[
                        styles.header,
                        {
                            backgroundColor: theme.background,
                            borderBottomColor: theme.border,
                        },
                    ]}
                >
                    <View style={styles.headerSpacer} />
                    <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
                        {t('privacyPolicy')}
                    </Text>
                    <View style={styles.headerSpacer}>
                        {!isInitial && onClose ? (
                            <Pressable
                                onPress={onClose}
                                accessibilityRole="button"
                                accessibilityLabel={t('close')}
                                hitSlop={8}
                                style={({ pressed }) => [
                                    styles.closeButton,
                                    {
                                        backgroundColor: pressed
                                            ? theme.surfacePressed
                                            : theme.surface,
                                        borderColor: theme.border,
                                    },
                                ]}
                            >
                                <Ionicons name="close" size={iconSize.md} color={theme.text} />
                            </Pressable>
                        ) : null}
                    </View>
                </View>

                <View style={styles.pdfContainer}>
                    {isLoading ? (
                        <ActivityIndicator size="large" color={theme.accent} style={styles.loader} />
                    ) : (
                        pdfUri && (
                            <Pdf
                                source={{ uri: pdfUri, cache: true }}
                                style={[styles.pdf, { backgroundColor: theme.background }]}
                                onError={(error) => {
                                    console.log('PDF Error:', error);
                                }}
                            />
                        )
                    )}
                </View>

                {isInitial && onAgree && (
                    <View
                        style={[
                            styles.footer,
                            {
                                backgroundColor: theme.surface,
                                borderTopColor: theme.border,
                            },
                        ]}
                    >
                        <Pressable
                            style={({ pressed }) => [
                                styles.agreeButton,
                                {
                                    backgroundColor: theme.accent,
                                    opacity: pressed ? 0.85 : 1,
                                },
                            ]}
                            onPress={onAgree}
                            accessibilityRole="button"
                        >
                            <Text style={[styles.agreeButtonText, { color: theme.accentOnColor }]}>
                                {t('agreeAndContinue')}
                            </Text>
                        </Pressable>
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
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.md,
        borderBottomWidth: 1,
    },
    headerSpacer: {
        width: 44,
        alignItems: 'flex-end',
    },
    title: {
        flex: 1,
        fontSize: 16,
        fontWeight: '700',
        textAlign: 'center',
        letterSpacing: -0.2,
    },
    closeButton: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    pdfContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    loader: {
        marginTop: spacing.xxl,
    },
    pdf: {
        flex: 1,
        width: Dimensions.get('window').width,
    },
    footer: {
        padding: spacing.lg,
        borderTopWidth: 1,
    },
    agreeButton: {
        minHeight: 50,
        borderRadius: radius.md,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: spacing.xl,
    },
    agreeButtonText: {
        fontSize: 15,
        fontWeight: '700',
    },
});
