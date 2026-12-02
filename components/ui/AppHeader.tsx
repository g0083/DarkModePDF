import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../theme/ThemeContext';
import { iconSize, radius, spacing } from '../../theme/tokens';

interface AppHeaderProps {
    title: string;
    subtitle?: string;
    onBack?: () => void;
    backIcon?: keyof typeof Ionicons.glyphMap;
    backAccessibilityLabel?: string;
    rightSlot?: React.ReactNode;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
    title,
    subtitle,
    onBack,
    backIcon = 'arrow-back',
    backAccessibilityLabel = 'Back',
    rightSlot,
}) => {
    const insets = useSafeAreaInsets();
    const { theme } = useAppTheme();

    return (
        <View
            style={[
                styles.container,
                {
                    paddingTop: Math.max(insets.top, spacing.md),
                    backgroundColor: theme.background,
                    borderBottomColor: theme.border,
                },
            ]}
        >
            <View style={styles.leftArea}>
                {onBack ? (
                    <Pressable
                        onPress={onBack}
                        accessibilityRole="button"
                        accessibilityLabel={backAccessibilityLabel}
                        hitSlop={8}
                        style={({ pressed }) => [
                            styles.iconButton,
                            {
                                backgroundColor: pressed ? theme.surfacePressed : theme.surface,
                                borderColor: theme.border,
                            },
                        ]}
                    >
                        <Ionicons name={backIcon} size={iconSize.md} color={theme.text} />
                    </Pressable>
                ) : (
                    <View style={styles.spacer} />
                )}
            </View>

            <View style={styles.centerArea}>
                <Text
                    style={[styles.title, { color: theme.text }]}
                    numberOfLines={1}
                >
                    {title}
                </Text>
                {subtitle ? (
                    <Text
                        style={[styles.subtitle, { color: theme.textMuted }]}
                        numberOfLines={1}
                    >
                        {subtitle}
                    </Text>
                ) : null}
            </View>

            <View style={styles.rightArea}>
                {rightSlot ? rightSlot : <View style={styles.spacer} />}
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: spacing.lg,
        paddingBottom: spacing.md,
        borderBottomWidth: 1,
    },
    leftArea: {
        minWidth: 44,
        alignItems: 'flex-start',
    },
    centerArea: {
        flex: 1,
        alignItems: 'center',
        paddingHorizontal: spacing.sm,
    },
    rightArea: {
        minWidth: 44,
        alignItems: 'flex-end',
    },
    iconButton: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    spacer: {
        width: 44,
        height: 44,
    },
    title: {
        fontSize: 16,
        fontWeight: '700',
        letterSpacing: -0.2,
    },
    subtitle: {
        fontSize: 11,
        fontWeight: '500',
        marginTop: 1,
    },
});
