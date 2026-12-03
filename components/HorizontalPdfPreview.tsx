import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Dimensions,
    Image,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import Pdf from 'react-native-pdf';
import { useAppTheme } from '../theme/ThemeContext';
import { radius, spacing } from '../theme/tokens';

const SCREEN_WIDTH = Dimensions.get('window').width;

interface HorizontalPdfPreviewProps {
    uri: string;
    height?: number;
    password?: string;
    rotationDeg?: 0 | 90 | 180 | 270;
    thumbnails?: string[];
    totalPages?: number;
    isLoadingPages?: boolean;
    lockedHint?: string;
}

export const HorizontalPdfPreview: React.FC<HorizontalPdfPreviewProps> = ({
    uri,
    height = 300,
    password,
    rotationDeg = 0,
    thumbnails,
    totalPages = 0,
    isLoadingPages = false,
    lockedHint = 'パスワードを入力するとプレビューが表示されます',
}) => {
    const { theme } = useAppTheme();
    const [debouncedPassword, setDebouncedPassword] = useState(password || '');
    const [currentPage, setCurrentPage] = useState(1);
    const [pdfPages, setPdfPages] = useState(0);
    const [isLockedError, setIsLockedError] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => setDebouncedPassword(password || ''), 300);
        return () => clearTimeout(timer);
    }, [password]);

    useEffect(() => {
        setCurrentPage(1);
        setPdfPages(0);
        setIsLockedError(false);
    }, [uri, debouncedPassword]);

    // Rotation mode: horizontal scrollable thumbnail carousel with instant CSS/transform rotation
    if (rotationDeg !== 0 || (thumbnails && totalPages > 0)) {
        const pageCount = Math.max(totalPages, thumbnails?.length || 0);
        const cardWidth = Math.min(SCREEN_WIDTH - 48, 280);
        const isQuarterTurn = rotationDeg === 90 || rotationDeg === 270;
        const innerSize = Math.min(cardWidth - 28, height - 56);

        return (
            <View
                style={[
                    styles.frame,
                    {
                        height,
                        backgroundColor: theme.surface,
                        borderColor: theme.border,
                    },
                ]}
            >
                {isLoadingPages && pageCount === 0 ? (
                    <View style={styles.centerBox}>
                        <ActivityIndicator size="small" color={theme.accent} />
                    </View>
                ) : pageCount === 0 ? (
                    <View style={styles.centerBox}>
                        <Ionicons name="lock-closed-outline" size={30} color={theme.textMuted} />
                        <Text style={[styles.lockedText, { color: theme.textSecondary }]}>
                            {lockedHint}
                        </Text>
                    </View>
                ) : (
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.thumbScrollContent}
                        decelerationRate="fast"
                        snapToInterval={cardWidth + 12}
                        snapToAlignment="center"
                        onMomentumScrollEnd={(e) => {
                            const idx = Math.round(
                                e.nativeEvent.contentOffset.x / (cardWidth + 12)
                            );
                            setCurrentPage(Math.max(1, Math.min(pageCount, idx + 1)));
                        }}
                    >
                        {Array.from({ length: pageCount }).map((_, idx) => {
                            const thumbUri = thumbnails?.[idx];
                            return (
                                <View
                                    key={`rot_p_${idx + 1}`}
                                    style={[
                                        styles.thumbCard,
                                        {
                                            width: cardWidth,
                                            height: height - 24,
                                            backgroundColor: theme.surfaceElevated,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    <View style={styles.thumbStage}>
                                        {thumbUri ? (
                                            <Image
                                                source={{ uri: thumbUri }}
                                                style={{
                                                    width: isQuarterTurn ? innerSize * 0.85 : innerSize * 0.78,
                                                    height: isQuarterTurn ? innerSize * 0.85 : innerSize,
                                                    transform: [{ rotate: `${rotationDeg}deg` }],
                                                }}
                                                resizeMode="contain"
                                            />
                                        ) : isLoadingPages && idx < 50 ? (
                                            <ActivityIndicator size="small" color={theme.accent} />
                                        ) : (
                                            <View style={styles.centerBox}>
                                                <Ionicons name="document-outline" size={28} color={theme.textMuted} />
                                                <Text style={[styles.lockedText, { color: theme.textMuted }]}>
                                                    P.{idx + 1}
                                                </Text>
                                            </View>
                                        )}
                                    </View>
                                    <View style={styles.pagePill}>
                                        <Text style={styles.pagePillText}>
                                            {idx + 1} / {pageCount}
                                        </Text>
                                    </View>
                                    {rotationDeg !== 0 && (
                                        <View
                                            style={[
                                                styles.rotBadge,
                                                { backgroundColor: theme.accent },
                                            ]}
                                        >
                                            <Text
                                                style={[
                                                    styles.rotBadgeText,
                                                    { color: theme.accentOnColor },
                                                ]}
                                            >
                                                +{rotationDeg}°
                                            </Text>
                                        </View>
                                    )}
                                </View>
                            );
                        })}
                    </ScrollView>
                )}
            </View>
        );
    }

    // Standard horizontal paging native PDF preview (DarkMode / Protect / Unlock / Batch modal)
    return (
        <View
            style={[
                styles.frame,
                {
                    height,
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                },
            ]}
        >
            {isLockedError ? (
                <View style={styles.centerBox}>
                    <Ionicons name="lock-closed-outline" size={32} color={theme.textMuted} />
                    <Text style={[styles.lockedText, { color: theme.textSecondary }]}>
                        {lockedHint}
                    </Text>
                </View>
            ) : (
                <>
                    <Pdf
                        key={`${uri}_${debouncedPassword}`}
                        source={{ uri, cache: true }}
                        password={debouncedPassword || undefined}
                        horizontal={true}
                        enablePaging={true}
                        spacing={10}
                        fitPolicy={2}
                        style={[styles.pdf, { backgroundColor: theme.surfaceElevated }]}
                        onLoadComplete={(num) => {
                            setPdfPages(num);
                            setIsLockedError(false);
                        }}
                        onPageChanged={(page, num) => {
                            setCurrentPage(page);
                            setPdfPages(num);
                        }}
                        onError={(err) => {
                            const msg = String(err || '').toLowerCase();
                            if (msg.includes('password') || msg.includes('encrypt')) {
                                setIsLockedError(true);
                            }
                        }}
                    />
                    {pdfPages > 0 && (
                        <View style={styles.pagePill}>
                            <Text style={styles.pagePillText}>
                                {currentPage} / {pdfPages}
                            </Text>
                        </View>
                    )}
                </>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    frame: {
        borderRadius: radius.lg,
        borderWidth: 1,
        overflow: 'hidden',
        position: 'relative',
    },
    pdf: {
        flex: 1,
        width: '100%',
    },
    centerBox: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: spacing.xl,
        gap: spacing.sm,
    },
    lockedText: {
        fontSize: 12,
        textAlign: 'center',
        lineHeight: 18,
    },
    thumbScrollContent: {
        paddingHorizontal: spacing.md,
        alignItems: 'center',
        gap: 12,
    },
    thumbCard: {
        borderRadius: radius.md,
        borderWidth: 1,
        overflow: 'hidden',
        position: 'relative',
        justifyContent: 'center',
        alignItems: 'center',
    },
    thumbStage: {
        flex: 1,
        width: '100%',
        justifyContent: 'center',
        alignItems: 'center',
        padding: spacing.md,
    },
    pagePill: {
        position: 'absolute',
        top: 8,
        right: 8,
        backgroundColor: 'rgba(10, 10, 11, 0.76)',
        paddingHorizontal: 9,
        paddingVertical: 3,
        borderRadius: radius.full,
    },
    pagePillText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    rotBadge: {
        position: 'absolute',
        top: 8,
        left: 8,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: radius.full,
    },
    rotBadgeText: {
        fontSize: 11,
        fontWeight: '700',
    },
});
