/** Shared safety limits and sizing rules for the native and browser encoders. */
export const IMAGE_COMPRESSION_LIMITS = {
    maxFiles: 50,
    maxFileBytes: 30 * 1024 * 1024,
    maxBatchBytes: 100 * 1024 * 1024,
    maxSourcePixels: 64_000_000,
    maxDimension: 4096,
    maxOutputPixels: 16_000_000,
} as const;

export function validateImageBatch(sizes: readonly number[]): void {
    if (sizes.length === 0 || sizes.length > IMAGE_COMPRESSION_LIMITS.maxFiles) {
        throw new Error('IMAGE_BATCH_LIMIT');
    }
    if (sizes.some((size) => !Number.isFinite(size) || size < 0 || size > IMAGE_COMPRESSION_LIMITS.maxFileBytes)) {
        throw new Error('IMAGE_FILE_LIMIT');
    }
    validateImageBatchBytes(sizes.reduce((total, size) => total + size, 0));
}

/** Bound retained output bytes too: re-encoding can increase file sizes. */
export function validateImageBatchBytes(bytes: number): void {
    if (bytes > IMAGE_COMPRESSION_LIMITS.maxBatchBytes) throw new Error('IMAGE_BATCH_BYTES_LIMIT');
}

/** Never upscale, even for tiny images, and never impose a minimum scale. */
export function getCompressionDimensions(width: number, height: number, maxSize: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
        throw new Error('IMAGE_INVALID_DIMENSIONS');
    }
    if (width * height > IMAGE_COMPRESSION_LIMITS.maxSourcePixels) {
        throw new Error('IMAGE_PIXEL_LIMIT');
    }
    if (!Number.isFinite(maxSize) || maxSize < 0) throw new Error('IMAGE_INVALID_DIMENSIONS');
    const edgeLimit = maxSize > 0
        ? Math.min(maxSize, IMAGE_COMPRESSION_LIMITS.maxDimension)
        : IMAGE_COMPRESSION_LIMITS.maxDimension;
    const scale = Math.min(
        1,
        edgeLimit / Math.max(width, height),
        Math.sqrt(IMAGE_COMPRESSION_LIMITS.maxOutputPixels / (width * height))
    );
    return {
        width: Math.max(1, Math.floor(width * scale)),
        height: Math.max(1, Math.floor(height * scale)),
    };
}

export function sanitizeImagePrefix(value: string): string {
    return value
        .trim()
        .replace(/\.(pdf|jpe?g|png|webp)$/i, '')
        .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
        .replace(/^\.+/, '')
        .trim().slice(0, 100) || 'image';
}

/** Positive values mean reduced bytes; negative values mean larger output. */
export function getSizeChange(original?: number, output?: number): number | null {
    if (!original || output === undefined || !Number.isFinite(original) ||
        !Number.isFinite(output) || original <= 0 || output < 0) return null;
    return Math.round((1 - output / original) * 100);
}

export function formatImageBytes(bytes: number): string {
    return bytes < 1024 * 1024
        ? `${(bytes / 1024).toFixed(1)} KB`
        : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getImageFormatLabel(mimeType: string): string {
    return mimeType.replace('image/', '').toUpperCase();
}

export function getCompressionSizeText(
    original: number | undefined,
    output: number | undefined,
    translate: (key: 'sizeReduced' | 'sizeIncreased' | 'sizeUnchanged', percent: number) => string
): string {
    const change = getSizeChange(original, output);
    if (change === null || original === undefined || output === undefined) return '';
    const key = change > 0 ? 'sizeReduced' : change < 0 ? 'sizeIncreased' : 'sizeUnchanged';
    return `${formatImageBytes(original)} → ${formatImageBytes(output)} · ${translate(key, Math.abs(change))}`;
}

export function getCompressionErrorKey(message: string) {
    switch (message) {
        case 'IMAGE_BATCH_LIMIT': return 'compressionBatchLimit';
        case 'IMAGE_FILE_LIMIT': return 'compressionFileLimit';
        case 'IMAGE_BATCH_BYTES_LIMIT': return 'compressionBatchBytesLimit';
        case 'IMAGE_PIXEL_LIMIT': return 'compressionPixelLimit';
        case 'IMAGE_FORMAT_UNSUPPORTED': return 'compressionUnsupported';
        default: return 'compressionInvalidImage';
    }
}
