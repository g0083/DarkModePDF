import AsyncStorage from '@react-native-async-storage/async-storage';

export const KEYS = {
    DEFAULT_MODE: 'settings_default_mode',
    SUFFIX: 'settings_suffix',
    DPI: 'settings_raster_dpi',
    HISTORY: 'settings_history',
    AD_FREE: 'settings_ad_free',
};

export type ConversionMode = 'standard' | 'smart' | 'raster';
export type RasterDPI = '150' | '300' | '600';

export interface HistoryItem {
    id: string;
    filename: string;
    date: number;
    mode: ConversionMode;
    path: string;
    size?: number;
}

export const SettingsStorage = {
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
        return (await AsyncStorage.getItem(KEYS.DPI) as RasterDPI) || '300';
    },
    setRasterDPI: async (dpi: RasterDPI) => {
        await AsyncStorage.setItem(KEYS.DPI, dpi);
    },

    // History
    getHistory: async (): Promise<HistoryItem[]> => {
        const json = await AsyncStorage.getItem(KEYS.HISTORY);
        return json ? JSON.parse(json) : [];
    },
    addToHistory: async (item: Omit<HistoryItem, 'id'>) => {
        const history = await SettingsStorage.getHistory();
        const newItem: HistoryItem = { ...item, id: Date.now().toString() };
        const newHistory = [newItem, ...history].slice(0, 50); // Keep last 50 items
        await AsyncStorage.setItem(KEYS.HISTORY, JSON.stringify(newHistory));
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
    }
};
