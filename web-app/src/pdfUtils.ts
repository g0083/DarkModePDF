/* eslint-disable @typescript-eslint/no-explicit-any */
import { fullEncryptPDF } from '../../shared/customPdfEncrypt';
import { PDFDocument } from 'pdf-lib';
import { pdfjs } from 'react-pdf';
import { fullDecryptPDF } from '../../shared/customPdfDecrypt';
import {
    invertPdfBytes,
    rotatePdfBytes,
    splitPdfBytes,
    type CoreProgressCallback,
} from '../../shared/pdfCore';
import type { ImageExportDpi, ImageExportFormat, ImageMaxSize } from '../../shared/tokens';
import { getCompressionDimensions, sanitizeImagePrefix, validateImageBatch, validateImageBatchBytes } from '../../shared/imageCompression';

export type ProgressCallback = CoreProgressCallback;

export interface PdfOperationResult {
    success: boolean;
    blob?: Blob;
    url?: string;
    filename?: string;
    error?: string;
}

export interface GeneratedWebImageItem {
    filename: string;
    pageNumber: number;
    width: number;
    height: number;
    mimeType: string;
    blob: Blob;
    url: string;
    /** Original source name / label shown in result grids */
    label?: string;
    /** Byte size before compression (image compression only) */
    originalSize?: number;
    /** Byte size after compression (image compression only) */
    size?: number;
}

export interface ImageExportResult {
    success: boolean;
    images?: GeneratedWebImageItem[];
    error?: string;
}

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_CANVAS_DIM = 4096;
const MAX_CANVAS_AREA = 16_000_000;

const isEncryptedPdfError = (error: unknown): boolean => {
    const err = error as { name?: string; message?: string } | null;
    const name = (err?.name || '').toLowerCase();
    const msg = (err?.message || '').toLowerCase();
    return name.includes('password') || msg.includes('encrypt') || msg.includes('password');
};

const clampScaleForCanvas = (baseWidth: number, baseHeight: number, requestedScale: number): number => {
    let scale = requestedScale;
    const maxDim = Math.max(baseWidth * scale, baseHeight * scale);
    if (maxDim > MAX_CANVAS_DIM) {
        scale *= MAX_CANVAS_DIM / maxDim;
    }
    const area = baseWidth * scale * (baseHeight * scale);
    if (area > MAX_CANVAS_AREA) {
        scale *= Math.sqrt(MAX_CANVAS_AREA / area);
    }
    return Math.max(0.1, scale);
};

const toPdfResult = (bytes: Uint8Array, outputFilename: string): PdfOperationResult => {
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    return {
        success: true,
        blob,
        url: URL.createObjectURL(blob),
        filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
    };
};

export async function invertPdfSmartWeb(
    file: File,
    outputFilename: string,
    invertImages: boolean,
    onProgress?: ProgressCallback
): Promise<PdfOperationResult> {
    try {
        if (file.size > MAX_FILE_SIZE) {
            return { success: false, error: 'File exceeds 50MB browser memory limit.' };
        }
        const arrayBuffer = await file.arrayBuffer();
        const savedBytes = await invertPdfBytes(arrayBuffer, invertImages, onProgress);
        return toPdfResult(savedBytes, outputFilename);
    } catch (error) {
        if (isEncryptedPdfError(error)) {
            return {
                success: false,
                error: 'This PDF is password-protected. Unlock it first.',
            };
        }
        return { success: false, error: (error as Error).message || 'Conversion failed.' };
    }
}

export async function rasterizeAndInvertPdfWeb(
    file: File,
    outputFilename: string,
    onProgress?: ProgressCallback,
    dpi: number = 150
): Promise<PdfOperationResult> {
    let pdf: any = null;
    try {
        if (file.size > MAX_FILE_SIZE) {
            return { success: false, error: 'File exceeds 50MB browser memory limit.' };
        }
        const arrayBuffer = await file.arrayBuffer();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
        pdf = await loadingTask.promise;
        const total = pdf.numPages;

        const outDoc = await PDFDocument.create();
        const requestedScale = dpi / 72;

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable');

        for (let pageNum = 1; pageNum <= total; pageNum++) {
            onProgress?.(pageNum, total);
            const page = await pdf.getPage(pageNum);
            const baseViewport = page.getViewport({ scale: 1 });
            const safeScale = clampScaleForCanvas(
                baseViewport.width,
                baseViewport.height,
                requestedScale
            );
            const viewport = page.getViewport({ scale: safeScale });

            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));

            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;

            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const d = imgData.data;
            for (let p = 0; p < d.length; p += 4) {
                d[p] = 255 - d[p];
                d[p + 1] = 255 - d[p + 1];
                d[p + 2] = 255 - d[p + 2];
            }
            ctx.putImageData(imgData, 0, 0);

            const jpegBlob = await new Promise<Blob>((resolve, reject) => {
                canvas.toBlob(
                    (b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))),
                    'image/jpeg',
                    0.85
                );
            });
            const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
            const embedded = await outDoc.embedJpg(jpegBytes);
            const outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
            outPage.drawImage(embedded, {
                x: 0,
                y: 0,
                width: baseViewport.width,
                height: baseViewport.height,
            });
            page.cleanup();
        }

        const savedBytes = await outDoc.save({ useObjectStreams: false });
        return toPdfResult(savedBytes, outputFilename);
    } catch (error) {
        if (isEncryptedPdfError(error)) {
            return {
                success: false,
                error: 'This PDF is password-protected. Unlock it first.',
            };
        }
        return { success: false, error: (error as Error).message || 'Rasterization failed.' };
    } finally {
        if (pdf) {
            await pdf.destroy().catch(() => {});
        }
    }
}

export async function renderPdfThumbnailsWeb(
    file: File,
    onPageThumb: (pageIndex: number, dataUrl: string, totalPages: number) => void,
    maxPages: number = 60
): Promise<number> {
    let pdf: any = null;
    try {
        const arrayBuffer = await file.arrayBuffer();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
        pdf = await loadingTask.promise;
        const total = pdf.numPages;
        const limit = Math.min(total, maxPages);

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        if (ctx) {
            for (let pageNum = 1; pageNum <= limit; pageNum++) {
                const page = await pdf.getPage(pageNum);
                const baseViewport = page.getViewport({ scale: 1 });
                const scale = 220 / Math.max(1, baseViewport.width);
                const viewport = page.getViewport({ scale });

                canvas.width = Math.max(1, Math.round(viewport.width));
                canvas.height = Math.max(1, Math.round(viewport.height));
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
                const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
                onPageThumb(pageNum - 1, dataUrl, total);
                page.cleanup();
            }
        }

        return total;
    } finally {
        if (pdf) {
            await pdf.destroy().catch(() => {});
        }
    }
}

export async function renderSinglePagePreviewWeb(file: File, pageNum: number): Promise<string> {
    let pdf: any = null;
    try {
        const arrayBuffer = await file.arrayBuffer();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
        pdf = await loadingTask.promise;
        const page = await pdf.getPage(pageNum);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(2.0, 1100 / Math.max(1, baseViewport.width));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        page.cleanup();
        return dataUrl;
    } finally {
        if (pdf) {
            await pdf.destroy().catch(() => {});
        }
    }
}

export async function convertPdfToImagesWeb(
    file: File,
    pages: number[],
    format: ImageExportFormat,
    quality: number,
    outputPrefix: string,
    dpi: ImageExportDpi,
    onProgress?: ProgressCallback
): Promise<ImageExportResult> {
    let pdf: any = null;
    const images: GeneratedWebImageItem[] = [];
    try {
        if (file.size > MAX_FILE_SIZE) {
            return { success: false, error: 'File exceeds 50MB browser memory limit.' };
        }
        const arrayBuffer = await file.arrayBuffer();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
        pdf = await loadingTask.promise;

        const requestedScale = dpi / 72;
        const requestedMime =
            format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
        const cleanPrefix = (outputPrefix || 'page').replace(/\.(pdf|jpe?g|png|webp)$/i, '');
        const normalizedQuality = Math.max(0.1, Math.min(1.0, quality / 100));

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');

        for (let idx = 0; idx < pages.length; idx++) {
            const pageNum = pages[idx];
            onProgress?.(idx + 1, pages.length);

            const page = await pdf.getPage(pageNum);
            const baseViewport = page.getViewport({ scale: 1 });
            const safeScale = clampScaleForCanvas(
                baseViewport.width,
                baseViewport.height,
                requestedScale
            );
            const viewport = page.getViewport({ scale: safeScale });

            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;

            const blob = await new Promise<Blob>((resolve, reject) => {
                canvas.toBlob(
                    (b) => (b ? resolve(b) : reject(new Error('Image export failed'))),
                    requestedMime,
                    format === 'png' ? undefined : normalizedQuality
                );
            });

            const actualMime = blob.type || requestedMime;
            const actualExt =
                actualMime === 'image/png'
                    ? 'png'
                    : actualMime === 'image/webp'
                      ? 'webp'
                      : 'jpg';

            images.push({
                filename: `${cleanPrefix}_p${pageNum}.${actualExt}`,
                pageNumber: pageNum,
                width: canvas.width,
                height: canvas.height,
                mimeType: actualMime,
                blob,
                url: URL.createObjectURL(blob),
            });

            page.cleanup();
        }

        return { success: true, images };
    } catch (error) {
        images.forEach((img) => {
            try {
                URL.revokeObjectURL(img.url);
            } catch {
                // ignore
            }
        });
        if (isEncryptedPdfError(error)) {
            return {
                success: false,
                error: 'This PDF is password-protected. Unlock it first.',
            };
        }
        return { success: false, error: (error as Error).message || 'Image conversion failed.' };
    } finally {
        if (pdf) {
            await pdf.destroy().catch(() => {});
        }
    }
}



const loadImageFromFile = (file: File): Promise<{ image: HTMLImageElement; revoke: () => void }> =>
    new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => resolve({ image, revoke: () => URL.revokeObjectURL(objectUrl) });
        image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Failed to decode image. Check that the file is a valid image.'));
        };
        image.src = objectUrl;
    });

/**
 * Image compression: decode each image, optionally scale it down to a max long edge,
 * and re-encode it with the chosen format / quality. Fully local, no uploads.
 */
export async function compressImagesWeb(
    files: File[],
    format: ImageExportFormat,
    quality: number,
    maxSize: ImageMaxSize,
    outputPrefix: string,
    onProgress?: ProgressCallback
): Promise<ImageExportResult> {
    const images: GeneratedWebImageItem[] = [];
    try {
        if (files.length === 0) {
            return { success: false, error: 'No images selected.' };
        }

        const requestedMime =
            format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
        validateImageBatch(files.map((file) => file.size));
        const cleanPrefix = sanitizeImagePrefix(outputPrefix);
        const normalizedQuality = Math.max(0.1, Math.min(1, quality / 100));
        let totalOutputBytes = 0;

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');

        for (let i = 0; i < files.length; i++) {
            onProgress?.(i + 1, files.length);
            const file = files[i];
            const { image, revoke } = await loadImageFromFile(file);
            try {
                const naturalWidth = image.naturalWidth || image.width;
                const naturalHeight = image.naturalHeight || image.height;
                if (!naturalWidth || !naturalHeight) {
                    throw new Error(`Invalid image dimensions: ${file.name}`);
                }

                const { width, height } = getCompressionDimensions(naturalWidth, naturalHeight, maxSize);
                canvas.width = width;
                canvas.height = height;

                if (requestedMime === 'image/jpeg') {
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillRect(0, 0, width, height);
                } else {
                    ctx.clearRect(0, 0, width, height);
                }
                ctx.drawImage(image, 0, 0, width, height);

                const blob = await new Promise<Blob>((resolve, reject) => {
                    canvas.toBlob(
                        (b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))),
                        requestedMime,
                        format === 'png' ? undefined : normalizedQuality
                    );
                });

                const actualMime = blob.type || requestedMime;
                if (actualMime !== requestedMime) throw new Error('IMAGE_FORMAT_UNSUPPORTED');
                totalOutputBytes += blob.size;
                validateImageBatchBytes(totalOutputBytes);
                const ext =
                    actualMime === 'image/png'
                        ? 'png'
                        : actualMime === 'image/webp'
                          ? 'webp'
                          : 'jpg';

                images.push({
                    filename: `${cleanPrefix}_${i + 1}.${ext}`,
                    pageNumber: i + 1,
                    label: file.name,
                    width,
                    height,
                    mimeType: actualMime,
                    blob,
                    url: URL.createObjectURL(blob),
                    originalSize: file.size,
                    size: blob.size,
                });
            } finally {
                revoke();
                // Release the pixel buffer between images rather than retaining it until GC.
                canvas.width = 0;
                canvas.height = 0;
            }
        }

        return { success: true, images };
    } catch (error) {
        images.forEach((img) => {
            try {
                URL.revokeObjectURL(img.url);
            } catch {
                // ignore
            }
        });
        return { success: false, error: (error as Error).message || 'Image compression failed.' };
    }
}

export async function mergePdfsWeb(
    files: File[],
    outputFilename: string,
    onProgress?: ProgressCallback,
    perFilePages?: (number[] | undefined)[]
): Promise<PdfOperationResult> {
    try {
        const merged = await PDFDocument.create();
        for (let i = 0; i < files.length; i++) {
            onProgress?.(i + 1, files.length);
            const buf = await files[i].arrayBuffer();
            const doc = await PDFDocument.load(buf, { updateMetadata: false });
            const total = doc.getPageCount();
            const requested = perFilePages?.[i];
            const indices =
                requested !== undefined
                    ? requested.map((p) => p - 1).filter((idx) => idx >= 0 && idx < total)
                    : doc.getPageIndices();
            if (indices.length === 0) continue;
            const copied = await merged.copyPages(doc, indices);
            copied.forEach((p) => merged.addPage(p));
        }
        if (merged.getPageCount() === 0) {
            return { success: false, error: 'No pages selected to merge.' };
        }
        const saved = await merged.save({ useObjectStreams: false });
        return toPdfResult(saved, outputFilename);
    } catch (error) {
        if (isEncryptedPdfError(error)) {
            return {
                success: false,
                error: 'This PDF is password-protected. Unlock it first.',
            };
        }
        return { success: false, error: (error as Error).message || 'Merge failed.' };
    }
}

export async function splitPdfWeb(
    file: File,
    selectedPages: number[],
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const saved = await splitPdfBytes(await file.arrayBuffer(), selectedPages);
        return toPdfResult(saved, outputFilename);
    } catch (error) {
        if (isEncryptedPdfError(error)) {
            return {
                success: false,
                error: 'This PDF is password-protected. Unlock it first.',
            };
        }
        return { success: false, error: (error as Error).message || 'Page extraction failed.' };
    }
}

export async function rotatePdfWeb(
    file: File,
    angle: 90 | 180 | 270,
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const saved = await rotatePdfBytes(await file.arrayBuffer(), angle);
        return toPdfResult(saved, outputFilename);
    } catch (error) {
        if (isEncryptedPdfError(error)) {
            return {
                success: false,
                error: 'This PDF is password-protected. Unlock it first.',
            };
        }
        return { success: false, error: (error as Error).message || 'Rotation failed.' };
    }
}

export async function unlockPdfWeb(
    file: File,
    password: string,
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const decrypted = await fullDecryptPDF(bytes, password);
        return toPdfResult(decrypted, outputFilename);
    } catch (error) {
        return {
            success: false,
            error: (error as Error).message || 'Failed to unlock PDF. Check the password.',
        };
    }
}

export async function protectPdfWeb(
    file: File,
    password: string,
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const encrypted = await fullEncryptPDF(bytes, password);
        return toPdfResult(encrypted, outputFilename);
    } catch (error) {
        return {
            success: false,
            error: (error as Error).message || 'Failed to protect PDF.',
        };
    }
}
