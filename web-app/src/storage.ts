import type {
    ConversionMode,
    ImageExportDpi,
    ImageExportFormat,
    ImageMaxSize,
    ThemePreference,
    ToolType,
} from '../../shared/tokens';

export type {
    ConversionMode,
    ImageExportDpi,
    ImageExportFormat,
    ImageMaxSize,
    ThemePreference,
    ToolType,
};

export interface StoredImageItem {
    filename: string;
    pageNumber: number;
    width: number;
    height: number;
    mimeType: string;
    blob: Blob;
    label?: string;
    originalSize?: number;
    size?: number;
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

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
    if (cachedDbPromise) {
        return cachedDbPromise;
    }
    cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onclose = () => {
                cachedDbPromise = null;
            };
            db.onversionchange = () => {
                db.close();
                cachedDbPromise = null;
            };
            resolve(db);
        };
        req.onerror = () => {
            cachedDbPromise = null;
            reject(req.error);
        };
    });
    return cachedDbPromise;
}

const putRecord = (db: IDBDatabase, item: HistoryRecord): Promise<void> =>
    new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });

const deleteIds = (db: IDBDatabase, ids: string[]): Promise<void> =>
    new Promise<void>((resolve, reject) => {
        if (ids.length === 0) {
            resolve();
            return;
        }
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const id of ids) {
            store.delete(id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });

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
            try {
                await putRecord(db, item);
            } catch (putErr) {
                const name = (putErr as { name?: string })?.name || '';
                if (name === 'QuotaExceededError') {
                    // Evict oldest half of history and retry once
                    const existing = await this.getAll();
                    const evictCount = Math.max(1, Math.ceil(existing.length / 2));
                    const oldestIds = existing.slice(-evictCount).map((r) => r.id);
                    await deleteIds(db, oldestIds);
                    await putRecord(db, item);
                } else {
                    throw putErr;
                }
            }

            // Await pruning beyond MAX_HISTORY_ITEMS
            const all = await this.getAll();
            if (all.length > MAX_HISTORY_ITEMS) {
                const toDelete = all.slice(MAX_HISTORY_ITEMS).map((old) => old.id);
                await deleteIds(db, toDelete);
            }
        } catch (err) {
            console.warn('IndexedDB history save failed:', err);
        }
        return item;
    },

    async remove(id: string): Promise<void> {
        try {
            const db = await openDb();
            await deleteIds(db, [id]);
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
