export const EncodingType = {
    Base64: 'base64',
    UTF8: 'utf8',
};

export const cacheDirectory = 'cache/';
export const documentDirectory = 'documents/';

const memoryFileSystem: Record<string, string> = {};

export const getInfoAsync = async (uri: string) => {
    // In browser, we can't easily check file size for blob URIs without fetching
    // For memory fs, check dictionary
    if (uri.startsWith('cache/') || uri.startsWith('documents/')) {
        return {
            exists: !!memoryFileSystem[uri],
            size: memoryFileSystem[uri]?.length || 0, // rough estimate
            isDirectory: false
        };
    }
    return { exists: true, size: 0, isDirectory: false };
};

export const readAsStringAsync = async (uri: string, options: { encoding: string } = { encoding: EncodingType.UTF8 }) => {
    // 1. Check Memory FS
    if (memoryFileSystem[uri]) {
        return memoryFileSystem[uri];
    }

    // 2. Fetch from Blob/URL
    const response = await fetch(uri);
    const blob = await response.blob();

    if (options.encoding === EncodingType.Base64) {
        return new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const base64data = (reader.result as string).split(',')[1];
                resolve(base64data);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    } else {
        return await blob.text();
    }
};

export const writeAsStringAsync = async (uri: string, contents: string, options: { encoding: string } = { encoding: EncodingType.UTF8 }) => {
    // Store in memory mock
    memoryFileSystem[uri] = contents;
    console.log(`[FileSystemMock] Wrote to ${uri} (${contents.length} chars)`);
};

export const deleteAsync = async (uri: string, options?: { idempotent?: boolean }) => {
    delete memoryFileSystem[uri];
    console.log(`[FileSystemMock] Deleted ${uri}`);
};

export const makeDirectoryAsync = async (uri: string, options?: { intermediates?: boolean }) => {
    // No-op for memory FS
    console.log(`[FileSystemMock] mkdir ${uri}`);
};
