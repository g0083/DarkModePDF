export type ConversionMode = 'smart' | 'standard' | 'raster';
export type ThemePreference = 'system' | 'light' | 'dark';
export type ToolType =
    | 'darkmode'
    | 'pdf2image'
    | 'merge'
    | 'split'
    | 'rotate'
    | 'unlock'
    | 'protect';
export type ImageExportFormat = 'jpeg' | 'png' | 'webp';
export type ImageExportDpi = 100 | 150 | 200 | 300;

export interface StoredImageItem {
    filename: string;
    pageNumber: number;
    width: number;
    height: number;
    mimeType: string;
    blob: Blob;
}

export interface HistoryRecord {
    id: string;
    filename: string;
    date: number;
    mode: ConversionMode;
    tool: ToolType;
    fileType: 'pdf' | 'image';
    size: number;
    blob?: Blob;
    images?: StoredImageItem[];
    format?: ImageExportFormat;
    quality?: number;
}

const KEYS = {
    THEME: 'pdfstudio_theme_preference',
    LANG: 'pdfstudio_language',
    DEFAULT_MODE: 'pdfstudio_default_mode',
    SUFFIX: 'pdfstudio_suffix',
};

export const WebSettings = {
    getThemePreference(): ThemePreference {
        const v = localStorage.getItem(KEYS.THEME);
        if (v === 'light' || v === 'dark' || v === 'system') return v;
        return 'system';
    },
    setThemePreference(pref: ThemePreference) {
        localStorage.setItem(KEYS.THEME, pref);
    },
    getLanguage(): 'ja' | 'en' {
        const saved = localStorage.getItem(KEYS.LANG);
        if (saved === 'ja' || saved === 'en') return saved;
        return navigator.language.toLowerCase().startsWith('ja') ? 'ja' : 'en';
    },
    setLanguage(lang: 'ja' | 'en') {
        localStorage.setItem(KEYS.LANG, lang);
    },
    getDefaultMode(): ConversionMode {
        const v = localStorage.getItem(KEYS.DEFAULT_MODE);
        if (v === 'smart' || v === 'standard' || v === 'raster') return v;
        return 'smart';
    },
    setDefaultMode(mode: ConversionMode) {
        localStorage.setItem(KEYS.DEFAULT_MODE, mode);
    },
    getSuffix(): string {
        return localStorage.getItem(KEYS.SUFFIX) || '_dark';
    },
    setSuffix(suffix: string) {
        localStorage.setItem(KEYS.SUFFIX, suffix);
    },
};

// IndexedDB for persisting converted PDFs & image exports across reloads
const DB_NAME = 'DarkModePDFWebDB';
const DB_VERSION = 1;
const STORE_NAME = 'history';
const MAX_HISTORY_ITEMS = 30;

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export const WebHistoryStorage = {
    async getAll(): Promise<HistoryRecord[]> {
        try {
            const db = await openDb();
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const store = tx.objectStore(STORE_NAME);
                const req = store.getAll();
                req.onsuccess = () => {
                    const items = (req.result as HistoryRecord[]) || [];
                    items.sort((a, b) => b.date - a.date);
                    resolve(items);
                };
                req.onerror = () => reject(req.error);
            });
        } catch {
            return [];
        }
    },

    async add(record: Omit<HistoryRecord, 'id'>): Promise<HistoryRecord> {
        const item: HistoryRecord = {
            ...record,
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        };
        try {
            const db = await openDb();
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(item);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });

            // Prune beyond MAX_HISTORY_ITEMS
            const all = await this.getAll();
            if (all.length > MAX_HISTORY_ITEMS) {
                const toDelete = all.slice(MAX_HISTORY_ITEMS);
                const tx = db.transaction(STORE_NAME, 'readwrite');
                const store = tx.objectStore(STORE_NAME);
                for (const old of toDelete) {
                    store.delete(old.id);
                }
            }
        } catch (err) {
            console.warn('IndexedDB history save failed:', err);
        }
        return item;
    },

    async remove(id: string): Promise<void> {
        try {
            const db = await openDb();
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).delete(id);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } catch (err) {
            console.warn('IndexedDB history delete failed:', err);
        }
    },

    async clear(): Promise<void> {
        try {
            const db = await openDb();
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).clear();
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } catch (err) {
            console.warn('IndexedDB history clear failed:', err);
        }
    },
};
