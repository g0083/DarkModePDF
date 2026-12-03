import { useRouter } from 'expo-router';
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '../../components/ui/AppHeader';
import { useAndroidBackHandler } from '../../hooks/useAndroidBackHandler';
import { useAppTheme } from '../../theme/ThemeContext';
import { radius, spacing } from '../../theme/tokens';
import { licenses, mitLicenseText } from '../../utils/licenses';

export default function LicensesScreen() {
    const { t } = useTranslation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();

    const handleBack = useCallback(() => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    }, [router]);

    useAndroidBackHandler(
        useCallback(() => {
            handleBack();
            return true;
        }, [handleBack])
    );

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <AppHeader
                title={t('licenses')}
                onBack={handleBack}
                backLabel={t('back')}
                backAccessibilityLabel={t('back')}
            />

            <ScrollView
                style={styles.scroll}
                contentContainerStyle={[
                    styles.content,
                    { paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.lg },
                ]}
                showsVerticalScrollIndicator={false}
            >
                <Text style={[styles.intro, { color: theme.textSecondary }]}>
                    {t('licensesIntro')}
                </Text>

                {licenses.map((license, index) => (
                    <View
                        key={`${license.name}-${index}`}
                        style={[
                            styles.licenseCard,
                            {
                                backgroundColor: theme.surface,
                                borderColor: theme.border,
                            },
                        ]}
                    >
                        <View style={styles.cardHeader}>
                            <Text style={[styles.libName, { color: theme.text }]}>
                                {license.name}
                            </Text>
                            <View
                                style={[
                                    styles.licensePill,
                                    {
                                        backgroundColor: theme.accentSoft,
                                        borderColor: theme.accentBorder,
                                    },
                                ]}
                            >
                                <Text style={[styles.licenseType, { color: theme.accent }]}>
                                    {license.license}
                                </Text>
                            </View>
                        </View>
                        <Text style={[styles.libVersion, { color: theme.textMuted }]}>
                            v{license.version}
                        </Text>
                        <Text style={[styles.copyright, { color: theme.textSecondary }]}>
                            {license.copyright}
                        </Text>
                        <View style={[styles.divider, { backgroundColor: theme.border }]} />
                        <Text style={[styles.licenseText, { color: theme.textMuted }]}>
                            {mitLicenseText}
                        </Text>
                    </View>
                ))}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    scroll: {
        flex: 1,
    },
    content: {
        padding: spacing.lg,
        gap: spacing.md,
    },
    intro: {
        fontSize: 13,
        lineHeight: 19,
        marginBottom: spacing.xs,
    },
    licenseCard: {
        borderRadius: radius.lg,
        padding: spacing.lg,
        borderWidth: 1,
    },
    cardHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: spacing.sm,
        marginBottom: 4,
    },
    libName: {
        fontSize: 16,
        fontWeight: '700',
        flex: 1,
    },
    licensePill: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: radius.sm,
        borderWidth: 1,
    },
    licenseType: {
        fontSize: 11,
        fontWeight: '700',
    },
    libVersion: {
        fontSize: 12,
        marginBottom: 4,
    },
    copyright: {
        fontSize: 12,
    },
    divider: {
        height: 1,
        marginVertical: spacing.md,
    },
    licenseText: {
        fontSize: 11,
        lineHeight: 15,
    },
});
