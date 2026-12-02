import AsyncStorage from '@react-native-async-storage/async-storage';
import type { GeneratedImageItem, ImageExportFormat } from './pdfUtils';

export const KEYS = {
    DEFAULT_MODE: 'settings_default_mode',
    SUFFIX: 'settings_suffix',
    DPI: 'settings_raster_dpi',
    HISTORY: 'settings_history',
    AD_FREE: 'settings_ad_free',
    THEME_PREFERENCE: 'settings_theme_preference',
};

export type ConversionMode = 'standard' | 'smart' | 'raster';
export type RasterDPI = '150' | '300' | '600';
export type ThemePreference = 'system' | 'light' | 'dark';
export type HistoryToolType =
    | 'darkmode'
    | 'pdf2image'
    | 'unlock'
    | 'protect'
    | 'merge'
    | 'split'
    | 'rotate';

export interface HistoryItem {
    id: string;
    filename: string;
    date: number;
    mode: ConversionMode;
    path: string;
    size?: number;
    tool?: HistoryToolType;
    fileType?: 'pdf' | 'image';
    images?: GeneratedImageItem[];
    format?: ImageExportFormat;
    quality?: number;
}

export const SettingsStorage = {
    // Theme Preference
    getThemePreference: async (): Promise<ThemePreference> => {
        const pref = await AsyncStorage.getItem(KEYS.THEME_PREFERENCE);
        if (pref === 'light' || pref === 'dark' || pref === 'system') {
            return pref;
        }
        return 'system';
    },
    setThemePreference: async (pref: ThemePreference) => {
        await AsyncStorage.setItem(KEYS.THEME_PREFERENCE, pref);
    },

    // Default Mode
    getDefaultMode: async (): Promise<ConversionMode> => {
        const mode = await AsyncStorage.getItem(KEYS.DEFAULT_MODE);
        return (mode as ConversionMode) || 'smart';
    },
    setDefaultMode: async (mode: ConversionMode) => {
        await AsyncStorage.setItem(KEYS.DEFAULT_MODE, mode);
    },

    // Suffix
    getSuffix: async (): Promise<string> => {
        return (await AsyncStorage.getItem(KEYS.SUFFIX)) || '_dark';
    },
    setSuffix: async (suffix: string) => {
        await AsyncStorage.setItem(KEYS.SUFFIX, suffix);
    },

    // Raster DPI
    getRasterDPI: async (): Promise<RasterDPI> => {
        return ((await AsyncStorage.getItem(KEYS.DPI)) as RasterDPI) || '300';
    },
    setRasterDPI: async (dpi: RasterDPI) => {
        await AsyncStorage.setItem(KEYS.DPI, dpi);
    },

    // History
    getHistory: async (): Promise<HistoryItem[]> => {
        const json = await AsyncStorage.getItem(KEYS.HISTORY);
        if (!json) return [];
        try {
            const parsed = JSON.parse(json);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    },
    addToHistory: async (item: Omit<HistoryItem, 'id'>) => {
        const history = await SettingsStorage.getHistory();
        const newItem: HistoryItem = {
            ...item,
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        };
        const newHistory = [newItem, ...history].slice(0, 50);
        await AsyncStorage.setItem(KEYS.HISTORY, JSON.stringify(newHistory));
    },
    removeHistoryItem: async (id: string) => {
        const history = await SettingsStorage.getHistory();
        const updated = history.filter((item) => item.id !== id);
        await AsyncStorage.setItem(KEYS.HISTORY, JSON.stringify(updated));
    },
    clearHistory: async () => {
        await AsyncStorage.removeItem(KEYS.HISTORY);
    },

    // Ad Free Mode
    getAdFreeStatus: async (): Promise<boolean> => {
        const val = await AsyncStorage.getItem(KEYS.AD_FREE);
        return val === 'true';
    },
    setAdFreeStatus: async (enabled: boolean) => {
        await AsyncStorage.setItem(KEYS.AD_FREE, enabled ? 'true' : 'false');
    },
};
