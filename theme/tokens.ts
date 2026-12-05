import type { Ionicons } from '@expo/vector-icons';
import type { ToolType } from '../shared/tokens';

export {
    BENTO_SECONDARY_TOOLS,
    darkTheme,
    iconSize,
    lightTheme,
    radius,
    spacing,
    type ConversionMode,
    type ImageExportDpi,
    type ImageExportFormat,
    type ImageMaxSize,
    type ThemePalette,
    type ThemePreference,
    type ToolType,
} from '../shared/tokens';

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
    imagecompress: {
        id: 'imagecompress',
        icon: 'contract-outline',
        titleKey: 'toolImageCompress',
        descKey: 'toolImageCompressDesc',
        actionTextKey: 'compressImages',
        tagKey: 'tagMulti',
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
