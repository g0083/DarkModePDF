import type { Ionicons } from '@expo/vector-icons';

export type ToolType =
    | 'darkmode'
    | 'pdf2image'
    | 'unlock'
    | 'protect'
    | 'merge'
    | 'split'
    | 'rotate';

export interface ThemePalette {
    isDark: boolean;
    background: string;
    surface: string;
    surfaceElevated: string;
    surfacePressed: string;
    border: string;
    borderStrong: string;
    text: string;
    textSecondary: string;
    textMuted: string;
    accent: string;
    accentSoft: string;
    accentBorder: string;
    accentOnColor: string;
    success: string;
    successSoft: string;
    successBorder: string;
    danger: string;
    dangerSoft: string;
    dangerBorder: string;
    warning: string;
    warningSoft: string;
    overlay: string;
    viewerBackground: string;
    badgeBg: string;
    badgeText: string;
}

/**
 * Swiss Minimal / Bento Utility palette (ui-ux-pro-max)
 * High-contrast monochromatic surfaces + single Swiss Cobalt accent.
 */
export const lightTheme: ThemePalette = {
    isDark: false,
    background: '#F5F5F7',
    surface: '#FFFFFF',
    surfaceElevated: '#F0F1F4',
    surfacePressed: '#E6E8EE',
    border: '#E2E4E9',
    borderStrong: '#CBD0D9',
    text: '#0A0A0B',
    textSecondary: '#4B5563',
    textMuted: '#6B7280',
    accent: '#2563EB',
    accentSoft: '#EFF6FF',
    accentBorder: '#BFDBFE',
    accentOnColor: '#FFFFFF',
    success: '#059669',
    successSoft: '#ECFDF5',
    successBorder: '#A7F3D0',
    danger: '#DC2626',
    dangerSoft: '#FEF2F2',
    dangerBorder: '#FECACA',
    warning: '#D97706',
    warningSoft: '#FFFBEB',
    overlay: 'rgba(10, 10, 11, 0.52)',
    viewerBackground: '#0A0A0B',
    badgeBg: '#E8EAEE',
    badgeText: '#1F2937',
};

export const darkTheme: ThemePalette = {
    isDark: true,
    background: '#09090B',
    surface: '#131316',
    surfaceElevated: '#1C1C21',
    surfacePressed: '#26262C',
    border: '#26262C',
    borderStrong: '#3A3A44',
    text: '#FAFAFA',
    textSecondary: '#A1A1AA',
    textMuted: '#71717A',
    accent: '#3B82F6',
    accentSoft: '#172554',
    accentBorder: '#1E40AF',
    accentOnColor: '#FFFFFF',
    success: '#10B981',
    successSoft: '#064E3B',
    successBorder: '#065F46',
    danger: '#EF4444',
    dangerSoft: '#450A0A',
    dangerBorder: '#7F1D1D',
    warning: '#F59E0B',
    warningSoft: '#451A03',
    overlay: 'rgba(0, 0, 0, 0.72)',
    viewerBackground: '#050507',
    badgeBg: '#222228',
    badgeText: '#E4E4E7',
};

export const spacing = {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 28,
} as const;

export const radius = {
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    full: 999,
} as const;

export const iconSize = {
    sm: 16,
    md: 20,
    lg: 24,
} as const;

export interface ToolDefinition {
    id: ToolType;
    icon: keyof typeof Ionicons.glyphMap;
    titleKey: string;
    descKey: string;
    actionTextKey: string;
    tagKey?: string;
    isPrimary?: boolean;
}

export const TOOL_DEFINITIONS: Record<ToolType, ToolDefinition> = {
    darkmode: {
        id: 'darkmode',
        icon: 'moon-outline',
        titleKey: 'toolDarkMode',
        descKey: 'toolDarkModeDesc',
        actionTextKey: 'convertButton',
        tagKey: 'tagRecommended',
        isPrimary: true,
    },
    pdf2image: {
        id: 'pdf2image',
        icon: 'images-outline',
        titleKey: 'toolPdfToImage',
        descKey: 'toolPdfToImageDesc',
        actionTextKey: 'convertToImages',
        tagKey: 'tagPreview',
    },
    merge: {
        id: 'merge',
        icon: 'documents-outline',
        titleKey: 'toolMerge',
        descKey: 'toolMergeDesc',
        actionTextKey: 'toolMerge',
        tagKey: 'tagMulti',
    },
    split: {
        id: 'split',
        icon: 'cut-outline',
        titleKey: 'toolSplit',
        descKey: 'toolSplitDesc',
        actionTextKey: 'toolSplit',
        tagKey: 'tagPreview',
    },
    rotate: {
        id: 'rotate',
        icon: 'refresh-outline',
        titleKey: 'toolRotate',
        descKey: 'toolRotateDesc',
        actionTextKey: 'toolRotate',
    },
    unlock: {
        id: 'unlock',
        icon: 'lock-open-outline',
        titleKey: 'toolUnlock',
        descKey: 'toolUnlockDesc',
        actionTextKey: 'toolUnlock',
    },
    protect: {
        id: 'protect',
        icon: 'lock-closed-outline',
        titleKey: 'toolProtect',
        descKey: 'toolProtectDesc',
        actionTextKey: 'toolProtect',
    },
};

export const BENTO_SECONDARY_TOOLS: ToolType[] = [
    'pdf2image',
    'merge',
    'split',
    'rotate',
    'unlock',
    'protect',
];
