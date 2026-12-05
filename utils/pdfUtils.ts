import * as FileSystem from 'expo-file-system/legacy';
import { BlendMode, degrees, PDFDocument, PDFName, rgb } from 'pdf-lib';
import { fullDecryptPDF } from '../shared/customPdfDecrypt';
import { fullEncryptPDF } from '../shared/customPdfEncrypt';
import {
    invertContentStreamColors as invertContentStreamColorsCore,
    invertSinglePage,
    uint8ArrayToBinaryString,
} from '../shared/pdfCore';

import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Image, NativeModules } from 'react-native';
import PdfThumbnail from 'react-native-pdf-thumbnail';

// Types for robust error handling
export type PDFConversionResult = {
    success: boolean;
    uri?: string;
    error?: string;
    errorType?: 'encrypted' | 'corrupted' | 'memory' | 'unknown';
};

export type ProgressCallback = (currentPage: number, totalPages: number) => void;

// Constants
const MAX_FILE_SIZE = 30 * 1024 * 1024; // 30MB limit to prevent memory crashes
const PROGRESS_THROTTLE_MS = 50;

// Helper: Yield back to UI thread without fixed delay overhead
const yieldToUi = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

const uint8ArrayToBase64 = (bytes: Uint8Array): string => {
    const binary = uint8ArrayToBinaryString(bytes);
    return btoa(binary);
};

const isEncryptionError = (error: unknown): boolean => {
    const msg = ((error as Error)?.message || '').toLowerCase();
    return msg.includes('encrypt') || msg.includes('password');
};

/**
 * Create a collision-free output URI inside a unique per-export subdirectory
 * while preserving the user-facing filename basename (including Unicode characters).
 */
const createUniqueOutputUri = async (outputFilename: string, defaultExt = '.pdf'): Promise<string> => {
    const trimmed = (outputFilename || '').trim();
    const cleaned = trimmed
        .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
        .replace(/^\.+/, '');
    let safeName = cleaned || `output${defaultExt}`;
    if (defaultExt && !safeName.toLowerCase().endsWith(defaultExt.toLowerCase())) {
        safeName += defaultExt;
    }
    const uniqueDir = `${FileSystem.documentDirectory}out_${Date.now()}_${Math.random().toString(36).slice(2, 8)}/`;
    await FileSystem.makeDirectoryAsync(uniqueDir, { intermediates: true });
    return uniqueDir + safeName;
};

// Re-export wrapper for compatibility
export const invertContentStreamColors = (text: string): string => {
    return invertContentStreamColorsCore(text).text;
};

// Helper: Check if PDF is encrypted
const checkEncryption = async (pdfDoc: PDFDocument): Promise<boolean> => {
    try {
        if ((pdfDoc as any).isEncrypted === true) {
            return true;
        }
        const catalog = pdfDoc.catalog;
        if (!catalog) {
            return true;
        }
        const pages = pdfDoc.getPages();
        if (!pages || pages.length === 0) {
            return true;
        }
        const firstPage = pages[0];
        if (!firstPage || !firstPage.node) {
            return true;
        }
        try {
            const contentsRef = firstPage.node.get(PDFName.of('Contents'));
            if (!contentsRef) {
                return false;
            }
        } catch {
            return true;
        }
        return false;
    } catch {
        return true;
    }
};

// Helper: Rasterize and Invert PDF (Image Mode)
const rasterizeAndInvertPdf = async (
    uri: string,
    outputFilename: string,
    onProgress?: ProgressCallback
): Promise<PDFConversionResult> => {
    const filename = outputFilename.replace('.pdf', '');
    try {
        console.log(`[RasterInvert][${filename}] ========== STARTING RASTER INVERSION (IMAGE MODE) ==========`);

        const nativeRenderer = NativeModules.PdfPageRenderer as NativePdfPageRenderer | undefined;
        const pdfDoc = await PDFDocument.create();
        const RASTER_DPI = 150;

        if (
            nativeRenderer?.openDocument &&
            nativeRenderer?.renderDocumentPage &&
            nativeRenderer?.closeDocument
        ) {
            const { docId, pageCount } = await nativeRenderer.openDocument(uri);
            if (!pageCount || pageCount <= 0) {
                await nativeRenderer.closeDocument(docId).catch(() => {});
                throw new Error('PDF has no pages to rasterize');
            }

            let lastUiUpdateTime = 0;

            try {
                for (let i = 0; i < pageCount; i++) {
                    const now = Date.now();
                    const isEdgePage = i === 0 || i === pageCount - 1;
                    if (isEdgePage || now - lastUiUpdateTime >= PROGRESS_THROTTLE_MS) {
                        if (onProgress) {
                            onProgress(i + 1, pageCount);
                        }
                        lastUiUpdateTime = now;
                        if (i > 0) {
                            await yieldToUi();
                        }
                    }

                    const rendered = await nativeRenderer.renderDocumentPage(
                        docId,
                        i,
                        RASTER_DPI,
                        'jpeg',
                        88,
                        true,
                        null
                    );
                    try {
                        const imgBytes = await FileSystem.readAsStringAsync(rendered.uri, {
                            encoding: FileSystem.EncodingType.Base64,
                        });
                        const img = await pdfDoc.embedJpg(imgBytes);
                        const pageWidthPt =
                            rendered.pageWidth && rendered.pageWidth > 0
                                ? rendered.pageWidth
                                : (img.width * 72) / RASTER_DPI;
                        const pageHeightPt =
                            rendered.pageHeight && rendered.pageHeight > 0
                                ? rendered.pageHeight
                                : (img.height * 72) / RASTER_DPI;
                        const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
                        page.drawImage(img, {
                            x: 0,
                            y: 0,
                            width: pageWidthPt,
                            height: pageHeightPt,
                        });
                    } finally {
                        FileSystem.deleteAsync(rendered.uri, { idempotent: true }).catch(() => {});
                    }
                }
            } finally {
                await nativeRenderer.closeDocument(docId).catch(() => {});
            }
        } else if (nativeRenderer?.getPageCount && nativeRenderer?.renderPage) {
            const pageCount = await nativeRenderer.getPageCount(uri);
            if (!pageCount || pageCount <= 0) {
                throw new Error('PDF has no pages to rasterize');
            }

            let lastUiUpdateTime = 0;

            for (let i = 0; i < pageCount; i++) {
                const now = Date.now();
                const isEdgePage = i === 0 || i === pageCount - 1;
                if (isEdgePage || now - lastUiUpdateTime >= PROGRESS_THROTTLE_MS) {
                    if (onProgress) {
                        onProgress(i + 1, pageCount);
                    }
                    lastUiUpdateTime = now;
                    if (i > 0) {
                        await yieldToUi();
                    }
                }

                const rendered = await nativeRenderer.renderPage(uri, i, RASTER_DPI, 'jpeg', 88, true);
                try {
                    const imgBytes = await FileSystem.readAsStringAsync(rendered.uri, {
                        encoding: FileSystem.EncodingType.Base64,
                    });
                    const img = await pdfDoc.embedJpg(imgBytes);
                    const pageWidthPt =
                        rendered.pageWidth && rendered.pageWidth > 0
                            ? rendered.pageWidth
                            : (img.width * 72) / RASTER_DPI;
                    const pageHeightPt =
                        rendered.pageHeight && rendered.pageHeight > 0
                            ? rendered.pageHeight
                            : (img.height * 72) / RASTER_DPI;
                    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
                    page.drawImage(img, {
                        x: 0,
                        y: 0,
                        width: pageWidthPt,
                        height: pageHeightPt,
                    });
                } finally {
                    FileSystem.deleteAsync(rendered.uri, { idempotent: true }).catch(() => {});
                }
            }
        } else {
            // Safe fallback when native PdfPageRenderer module is unavailable
            const thumbnails = await PdfThumbnail.generateAllPages(uri, 88);

            if (!thumbnails || thumbnails.length === 0) {
                throw new Error('Failed to generate page thumbnails');
            }

            let lastUiUpdateTime = 0;
            for (let i = 0; i < thumbnails.length; i++) {
                const now = Date.now();
                const isEdgePage = i === 0 || i === thumbnails.length - 1;
                if (isEdgePage || now - lastUiUpdateTime >= PROGRESS_THROTTLE_MS) {
                    if (onProgress) {
                        onProgress(i + 1, thumbnails.length);
                    }
                    lastUiUpdateTime = now;
                    if (i > 0) {
                        await yieldToUi();
                    }
                }

                const thumb = thumbnails[i];
                try {
                    const imgBytes = await FileSystem.readAsStringAsync(thumb.uri, {
                        encoding: FileSystem.EncodingType.Base64,
                    });
                    const img = await pdfDoc.embedJpg(imgBytes);
                    const page = pdfDoc.addPage([img.width, img.height]);
                    page.drawImage(img, {
                        x: 0,
                        y: 0,
                        width: img.width,
                        height: img.height,
                    });
                    page.drawRectangle({
                        x: 0,
                        y: 0,
                        width: img.width,
                        height: img.height,
                        color: rgb(1, 1, 1),
                        blendMode: BlendMode.Difference,
                        opacity: 1.0,
                    });
                } finally {
                    FileSystem.deleteAsync(thumb.uri, { idempotent: true }).catch(() => {});
                }
            }
        }

        const base64 = await pdfDoc.saveAsBase64({ useObjectStreams: false });
        const finalUri = await createUniqueOutputUri(outputFilename);

        await FileSystem.writeAsStringAsync(finalUri, base64, {
            encoding: 'base64',
        });

        console.log(`[RasterInvert] ========== SUCCESS (Saved to: ${finalUri}) ==========`);
        return {
            success: true,
            uri: finalUri,
        };
    } catch (error) {
        console.error(`[RasterInvert][${filename}] ========== FAILED ==========`, error);
        if (isEncryptionError(error)) {
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted',
            };
        }
        return {
            success: false,
            error: (error as Error).message || 'Rasterization failed',
            errorType: (error as any)?.message?.includes('OOM') ? 'memory' : 'unknown',
        };
    }
};

export const invertPdfColors = async (
    uri: string,
    outputFilename: string,
    useImageFallback: boolean = false,
    onProgress?: ProgressCallback
): Promise<PDFConversionResult> => {
    if (useImageFallback) {
        return rasterizeAndInvertPdf(uri, outputFilename, onProgress);
    }
    return invertPdfSmart(uri, outputFilename, onProgress, true);
};

export const invertPdfSmart = async (
    uri: string,
    outputFilename: string,
    onProgress?: ProgressCallback,
    invertImages: boolean = false
): Promise<PDFConversionResult> => {
    const filename = outputFilename.replace('.pdf', '');

    try {
        console.log(`[SmartInvert][${filename}] ========== STARTING PHYSICAL STREAM MUTATION ==========`);

        const fileInfo = await FileSystem.getInfoAsync(uri);
        if (fileInfo.exists && fileInfo.size) {
            if (fileInfo.size > MAX_FILE_SIZE) {
                return {
                    success: false,
                    error: 'FILE_SIZE_TOO_LARGE',
                    errorType: 'memory',
                };
            }
        }

        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });

        const padding = fileContent.endsWith('==') ? 2 : fileContent.endsWith('=') ? 1 : 0;
        const estimatedBytes = Math.floor((fileContent.length * 3) / 4) - padding;
        if (estimatedBytes > MAX_FILE_SIZE) {
            return {
                success: false,
                error: 'FILE_SIZE_TOO_LARGE',
                errorType: 'memory',
            };
        }

        let pdfDoc: PDFDocument;
        try {
            pdfDoc = await PDFDocument.load(fileContent, { updateMetadata: false });
        } catch (loadError) {
            if (isEncryptionError(loadError)) {
                return {
                    success: false,
                    error: 'PDF_ENCRYPTED',
                    errorType: 'encrypted',
                };
            }
            return {
                success: false,
                error: 'Failed to load PDF - file may be corrupted',
                errorType: 'corrupted',
            };
        }

        const isEncrypted = await checkEncryption(pdfDoc);
        if (isEncrypted) {
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted',
            };
        }

        const pages = pdfDoc.getPages();
        const visitedXObjects = new Set<string>();
        let lastUiUpdateTime = 0;

        for (let i = 0; i < pages.length; i++) {
            try {
                const now = Date.now();
                const isEdgePage = i === 0 || i === pages.length - 1;
                if (isEdgePage || now - lastUiUpdateTime >= PROGRESS_THROTTLE_MS) {
                    if (onProgress) {
                        onProgress(i + 1, pages.length);
                    }
                    lastUiUpdateTime = now;
                    if (i > 0) {
                        await yieldToUi();
                    }
                }

                invertSinglePage(pdfDoc, pages[i], invertImages, visitedXObjects);
            } catch (pageError) {
                console.error(`[SmartInvert][${filename}] Error on page ${i + 1}/${pages.length}:`, pageError);
                continue;
            }
        }

        const base64 = await pdfDoc.saveAsBase64({ useObjectStreams: false });
        const finalUri = await createUniqueOutputUri(outputFilename);

        await FileSystem.writeAsStringAsync(finalUri, base64, {
            encoding: 'base64',
        });

        console.log(`[SmartInvert][${filename}] ========== SUCCESS (Saved to: ${finalUri}) ==========`);
        return {
            success: true,
            uri: finalUri,
        };
    } catch (error) {
        console.error(`[SmartInvert][${filename}] ========== FAILED ==========`, error);
        return {
            success: false,
            error: (error as Error).message || 'Unknown error',
            errorType: 'unknown',
        };
    }
};

// ==========================================
// Extended PDF Tool Suite
// ==========================================

/**
 * Unlock / Decrypt password-protected PDF
 */
export const unlockPdf = async (
    uri: string,
    password: string,
    outputFilename: string
): Promise<PDFConversionResult> => {
    try {
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        const pdfBytes = Uint8Array.from(atob(fileContent), c => c.charCodeAt(0));

        const decryptedBytes = await fullDecryptPDF(pdfBytes, password);
        const base64 = uint8ArrayToBase64(decryptedBytes);

        const finalUri = await createUniqueOutputUri(outputFilename);
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[UnlockPdf] Failed:', error);
        return {
            success: false,
            error: (error as Error).message || 'Failed to decrypt PDF. Incorrect password?',
            errorType: 'encrypted',
        };
    }
};

/**
 * Protect / Encrypt PDF with password
 */
export const protectPdf = async (
    uri: string,
    password: string,
    outputFilename: string
): Promise<PDFConversionResult> => {
    try {
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        const pdfBytes = Uint8Array.from(atob(fileContent), c => c.charCodeAt(0));

        const encryptedBytes = await fullEncryptPDF(pdfBytes, password);
        const base64 = uint8ArrayToBase64(encryptedBytes);

        const finalUri = await createUniqueOutputUri(outputFilename);
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[ProtectPdf] Failed:', error);
        return {
            success: false,
            error: (error as Error).message || 'Failed to encrypt PDF',
            errorType: 'unknown',
        };
    }
};

/**
 * Merge multiple PDFs into one
 */
export const mergePdfs = async (
    uris: string[],
    outputFilename: string,
    onProgress?: ProgressCallback,
    perFilePages?: (number[] | undefined)[]
): Promise<PDFConversionResult> => {
    try {
        if (!uris || uris.length < 2) {
            return { success: false, error: 'Please select at least 2 PDF files to merge.' };
        }

        const mergedDoc = await PDFDocument.create();

        for (let i = 0; i < uris.length; i++) {
            if (onProgress) onProgress(i + 1, uris.length);

            const fileContent = await FileSystem.readAsStringAsync(uris[i], { encoding: 'base64' });
            let doc: PDFDocument;
            try {
                doc = await PDFDocument.load(fileContent, { updateMetadata: false });
            } catch (loadErr) {
                if (isEncryptionError(loadErr)) {
                    return {
                        success: false,
                        error: 'PDF_ENCRYPTED',
                        errorType: 'encrypted',
                    };
                }
                throw loadErr;
            }
            if (await checkEncryption(doc)) {
                return {
                    success: false,
                    error: 'PDF_ENCRYPTED',
                    errorType: 'encrypted',
                };
            }

            const total = doc.getPageCount();
            const requested = perFilePages?.[i];
            const indices =
                requested !== undefined
                    ? requested.map(p => p - 1).filter(idx => idx >= 0 && idx < total)
                    : doc.getPageIndices();
            if (indices.length === 0) continue;
            const copiedPages = await mergedDoc.copyPages(doc, indices);
            copiedPages.forEach(page => mergedDoc.addPage(page));
        }

        if (mergedDoc.getPageCount() === 0) {
            return { success: false, error: 'Please select at least 1 page to merge.' };
        }

        const base64 = await mergedDoc.saveAsBase64({ useObjectStreams: false });
        const finalUri = await createUniqueOutputUri(outputFilename);
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[MergePdfs] Failed:', error);
        if (isEncryptionError(error)) {
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted',
            };
        }
        return {
            success: false,
            error: (error as Error).message || 'Failed to merge PDFs',
            errorType: 'unknown',
        };
    }
};

/**
 * Parse page range strings like "1, 3-5, 8" into 0-indexed page numbers
 */
export const parsePageRanges = (rangeStr: string, totalPages: number): number[] => {
    const indices = new Set<number>();
    const parts = rangeStr.split(/[,;\s]+/);

    for (const part of parts) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        if (trimmed.includes('-')) {
            const segs = trimmed.split('-');
            if (segs.length !== 2 || !/^\d+$/.test(segs[0]) || !/^\d+$/.test(segs[1])) continue;
            const start = Math.max(1, parseInt(segs[0], 10));
            const end = Math.min(totalPages, parseInt(segs[1], 10));
            if (start <= end) {
                for (let p = start; p <= end; p++) {
                    indices.add(p - 1);
                }
            }
        } else {
            if (!/^\d+$/.test(trimmed)) continue;
            const page = parseInt(trimmed, 10);
            if (page >= 1 && page <= totalPages) {
                indices.add(page - 1);
            }
        }
    }
    return Array.from(indices).sort((a, b) => a - b);
};

/**
 * Split / Extract specific pages from PDF
 */
export const splitPdf = async (
    uri: string,
    pageRange: string,
    outputFilename: string
): Promise<PDFConversionResult> => {
    try {
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        let sourceDoc: PDFDocument;
        try {
            sourceDoc = await PDFDocument.load(fileContent, { updateMetadata: false });
        } catch (loadErr) {
            if (isEncryptionError(loadErr)) {
                return {
                    success: false,
                    error: 'PDF_ENCRYPTED',
                    errorType: 'encrypted',
                };
            }
            throw loadErr;
        }
        if (await checkEncryption(sourceDoc)) {
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted',
            };
        }

        const totalPages = sourceDoc.getPageCount();
        const selectedIndices = parsePageRanges(pageRange, totalPages);
        if (selectedIndices.length === 0) {
            return {
                success: false,
                error: `Invalid page range: "${pageRange}". Document has ${totalPages} page(s).`,
            };
        }

        const newDoc = await PDFDocument.create();
        const copiedPages = await newDoc.copyPages(sourceDoc, selectedIndices);
        copiedPages.forEach(p => newDoc.addPage(p));

        const base64 = await newDoc.saveAsBase64({ useObjectStreams: false });
        const finalUri = await createUniqueOutputUri(outputFilename);
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[SplitPdf] Failed:', error);
        if (isEncryptionError(error)) {
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted',
            };
        }
        return {
            success: false,
            error: (error as Error).message || 'Failed to extract pages from PDF',
            errorType: 'unknown',
        };
    }
};

/**
 * Rotate all pages of a PDF by 90, 180, or 270 degrees
 */
export const rotatePdf = async (
    uri: string,
    angle: 90 | 180 | 270,
    outputFilename: string
): Promise<PDFConversionResult> => {
    try {
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        let doc: PDFDocument;
        try {
            doc = await PDFDocument.load(fileContent, { updateMetadata: false });
        } catch (loadErr) {
            if (isEncryptionError(loadErr)) {
                return {
                    success: false,
                    error: 'PDF_ENCRYPTED',
                    errorType: 'encrypted',
                };
            }
            throw loadErr;
        }
        if (await checkEncryption(doc)) {
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted',
            };
        }

        const pages = doc.getPages();
        pages.forEach(page => {
            const currentRotation = page.getRotation().angle;
            const normalized = (((Math.round(currentRotation / 90) * 90 + angle) % 360) + 360) % 360;
            page.setRotation(degrees(normalized));
        });

        const base64 = await doc.saveAsBase64({ useObjectStreams: false });
        const finalUri = await createUniqueOutputUri(outputFilename);
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[RotatePdf] Failed:', error);
        if (isEncryptionError(error)) {
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted',
            };
        }
        return {
            success: false,
            error: (error as Error).message || 'Failed to rotate PDF',
            errorType: 'unknown',
        };
    }
};

// ==========================================
// PDF to Image Export
// ==========================================

export type ImageExportFormat = 'jpeg' | 'png' | 'webp';
export type ImageExportDpi = 100 | 150 | 200 | 300;
/** Maximum long-edge of a compressed image in px. 0 keeps the original size. */
export type ImageMaxSize = 0 | 500 | 1000 | 2000;

interface NativePdfPageRenderer {
    getPageCount?: (filePath: string) => Promise<number>;
    renderPage: (
        filePath: string,
        page: number,
        dpi: number,
        format: ImageExportFormat,
        quality: number,
        invert: boolean
    ) => Promise<{ uri: string; width: number; height: number; pageWidth?: number; pageHeight?: number }>;
    openDocument?: (filePath: string) => Promise<{ docId: string; pageCount: number }>;
    renderDocumentPage?: (
        docId: string,
        page: number,
        dpi: number,
        format: ImageExportFormat,
        quality: number,
        invert: boolean,
        outputPath?: string | null
    ) => Promise<{ uri: string; width: number; height: number; pageWidth?: number; pageHeight?: number }>;
    closeDocument?: (docId: string) => Promise<boolean>;
}

export type GeneratedImageItem = {
    pageNumber: number;
    uri: string;
    filename: string;
    mimeType: string;
    width: number;
    height: number;
    format: ImageExportFormat;
    /** Original source name / label shown in result grids */
    label?: string;
    /** Byte size before compression (image compression only) */
    originalSize?: number;
    /** Byte size after compression (image compression only) */
    size?: number;
};

export type PDFToImagesResult = {
    success: boolean;
    images?: GeneratedImageItem[];
    error?: string;
    errorType?: 'encrypted' | 'corrupted' | 'memory' | 'unknown';
};

const FORMAT_META: Record<
    ImageExportFormat,
    { ext: string; mimeType: string; saveFormat: SaveFormat }
> = {
    jpeg: { ext: 'jpg', mimeType: 'image/jpeg', saveFormat: SaveFormat.JPEG },
    png: { ext: 'png', mimeType: 'image/png', saveFormat: SaveFormat.PNG },
    webp: { ext: 'webp', mimeType: 'image/webp', saveFormat: SaveFormat.WEBP },
};



// ==========================================
// Image Compression
// ==========================================

const getLocalImageSize = (uri: string): Promise<{ width: number; height: number }> =>
    new Promise((resolve, reject) => {
        Image.getSize(
            uri,
            (width, height) => resolve({ width, height }),
            (error) => reject(error)
        );
    });

/**
 * Compress local images by optionally scaling the long edge down and re-encoding
 * with the chosen format / quality. Output shares the image-result pipeline used
 * by PDF-to-Image so both tools look and behave identically.
 */
export const compressImages = async (
    uris: string[],
    format: ImageExportFormat,
    quality: number,
    maxSize: ImageMaxSize,
    baseFilename: string,
    onProgress?: ProgressCallback
): Promise<PDFToImagesResult> => {
    let outputDir: string | null = null;
    try {
        if (!uris || uris.length === 0) {
            return { success: false, error: 'No images selected for compression.' };
        }

        const clampedQuality = Math.min(100, Math.max(10, Math.round(quality)));
        let activeMeta = FORMAT_META[format] || FORMAT_META.jpeg;
        const cleanBase =
            baseFilename
                .replace(/\.(pdf|jpe?g|png|webp)$/i, '')
                .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
                .trim() || 'image';

        outputDir = `${FileSystem.documentDirectory}compressed_images_${Date.now()}_${Math.random().toString(36).slice(2, 6)}/`;
        await FileSystem.makeDirectoryAsync(outputDir, { intermediates: true });

        const images: GeneratedImageItem[] = [];
        for (let i = 0; i < uris.length; i++) {
            if (onProgress) onProgress(i + 1, uris.length);
            const uri = uris[i];

            const sourceInfo = await FileSystem.getInfoAsync(uri);
            const originalSize = sourceInfo.exists ? sourceInfo.size || 0 : 0;

            let dimensions = { width: 0, height: 0 };
            try {
                dimensions = await getLocalImageSize(uri);
            } catch {
                // Some content URIs do not expose dimensions; keep the original size.
            }
            const longEdge = Math.max(dimensions.width, dimensions.height);
            const resizeActions =
                maxSize > 0 && longEdge > maxSize
                    ? [{ resize: { width: Math.max(1, Math.round((dimensions.width * maxSize) / longEdge)) } }]
                    : [];

            let manipulated;
            try {
                manipulated = await manipulateAsync(uri, resizeActions, {
                    format: activeMeta.saveFormat,
                    compress: format === 'png' ? 1 : clampedQuality / 100,
                });
            } catch (error) {
                // WebP encoding is not available on every OS version - fall back to JPEG.
                if (format === 'webp') {
                    activeMeta = FORMAT_META.jpeg;
                    manipulated = await manipulateAsync(uri, resizeActions, {
                        format: SaveFormat.JPEG,
                        compress: clampedQuality / 100,
                    });
                } else {
                    throw error;
                }
            }

            const filename = `${cleanBase}_${i + 1}.${activeMeta.ext}`;
            const finalUri = outputDir + filename;
            await FileSystem.copyAsync({ from: manipulated.uri, to: finalUri });
            if (manipulated.uri !== finalUri) {
                FileSystem.deleteAsync(manipulated.uri, { idempotent: true }).catch(() => {});
            }

            const outputInfo = await FileSystem.getInfoAsync(finalUri);
            images.push({
                pageNumber: i + 1,
                uri: finalUri,
                filename,
                mimeType: activeMeta.mimeType,
                width: manipulated.width,
                height: manipulated.height,
                format: activeMeta.ext === 'jpg' ? 'jpeg' : format,
                label: decodeURIComponent(uri.split('/').pop() || filename),
                originalSize,
                size: outputInfo.exists ? outputInfo.size || 0 : 0,
            });

            await yieldToUi();
        }

        return { success: true, images };
    } catch (error) {
        console.error('[ImageCompress] Failed:', error);
        if (outputDir) {
            FileSystem.deleteAsync(outputDir, { idempotent: true }).catch(() => {});
        }
        return {
            success: false,
            error: (error as Error).message || 'Failed to compress images',
            errorType: 'unknown',
        };
    }
};

export const convertPdfToImages = async (
    uri: string,
    pageNumbers: number[],
    format: ImageExportFormat,
    quality: number,
    baseFilename: string,
    onProgress?: ProgressCallback,
    dpi: number = 200
): Promise<PDFToImagesResult> => {
    let outputDir: string | null = null;
    try {
        if (!pageNumbers || pageNumbers.length === 0) {
            return {
                success: false,
                error: 'No pages selected for image conversion.',
            };
        }

        const clampedQuality = Math.min(100, Math.max(10, Math.round(quality)));
        const meta = FORMAT_META[format] || FORMAT_META.jpeg;
        const cleanBase =
            baseFilename
                .replace(/\.(pdf|jpe?g|png|webp)$/i, '')
                .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
                .trim() || 'page';

        outputDir = `${FileSystem.documentDirectory}pdf_images_${Date.now()}_${Math.random().toString(36).slice(2, 6)}/`;
        await FileSystem.makeDirectoryAsync(outputDir, { intermediates: true });

        const sortedPages = Array.from(new Set(pageNumbers)).sort((a, b) => a - b);
        const images: GeneratedImageItem[] = [];
        const nativeRenderer = NativeModules.PdfPageRenderer as NativePdfPageRenderer | undefined;
        const clampedDpi = Math.min(600, Math.max(72, Math.round(dpi)));
        const useSessionApi = Boolean(
            nativeRenderer?.openDocument &&
            nativeRenderer?.renderDocumentPage &&
            nativeRenderer?.closeDocument
        );

        let sessionDocId: string | null = null;
        if (useSessionApi && nativeRenderer?.openDocument) {
            const opened = await nativeRenderer.openDocument(uri);
            sessionDocId = opened.docId;
        }

        let lastUiUpdateTime = 0;

        try {
            for (let i = 0; i < sortedPages.length; i++) {
                const pageNum = sortedPages[i];
                const now = Date.now();
                const isEdgePage = i === 0 || i === sortedPages.length - 1;
                if (isEdgePage || now - lastUiUpdateTime >= PROGRESS_THROTTLE_MS) {
                    if (onProgress) {
                        onProgress(i + 1, sortedPages.length);
                    }
                    lastUiUpdateTime = now;
                    if (i > 0) {
                        await yieldToUi();
                    }
                }

                const filename = `${cleanBase}_p${pageNum}.${meta.ext}`;
                const finalUri = `${outputDir}${filename}`;

                let width = 0;
                let height = 0;

                if (sessionDocId && nativeRenderer?.renderDocumentPage) {
                    const rendered = await nativeRenderer.renderDocumentPage(
                        sessionDocId,
                        pageNum - 1,
                        clampedDpi,
                        format,
                        clampedQuality,
                        false,
                        finalUri
                    );
                    width = rendered.width;
                    height = rendered.height;
                } else if (nativeRenderer?.renderPage) {
                    const rendered = await nativeRenderer.renderPage(
                        uri,
                        pageNum - 1,
                        clampedDpi,
                        format,
                        clampedQuality,
                        false
                    );
                    width = rendered.width;
                    height = rendered.height;
                    await FileSystem.copyAsync({ from: rendered.uri, to: finalUri });
                    FileSystem.deleteAsync(rendered.uri, { idempotent: true }).catch(() => {});
                } else {
                    const renderQuality = format === 'jpeg' ? clampedQuality : 100;
                    const thumb = await PdfThumbnail.generate(uri, pageNum - 1, renderQuality);
                    width = thumb.width;
                    height = thumb.height;

                    if (format === 'jpeg') {
                        await FileSystem.copyAsync({ from: thumb.uri, to: finalUri });
                        FileSystem.deleteAsync(thumb.uri, { idempotent: true }).catch(() => {});
                    } else {
                        const manipulated = await manipulateAsync(thumb.uri, [], {
                            format: meta.saveFormat,
                            compress: format === 'png' ? 1 : clampedQuality / 100,
                        });
                        width = manipulated.width;
                        height = manipulated.height;

                        await FileSystem.copyAsync({ from: manipulated.uri, to: finalUri });
                        FileSystem.deleteAsync(thumb.uri, { idempotent: true }).catch(() => {});
                        FileSystem.deleteAsync(manipulated.uri, { idempotent: true }).catch(() => {});
                    }
                }

                images.push({
                    pageNumber: pageNum,
                    uri: finalUri,
                    filename,
                    mimeType: meta.mimeType,
                    width,
                    height,
                    format,
                });
            }
        } finally {
            if (sessionDocId && nativeRenderer?.closeDocument) {
                await nativeRenderer.closeDocument(sessionDocId).catch(() => {});
            }
        }

        return {
            success: true,
            images,
        };
    } catch (error) {
        console.error('[PdfToImages] Failed:', error);
        if (outputDir) {
            FileSystem.deleteAsync(outputDir, { idempotent: true }).catch(() => {});
        }
        const msg = (error as Error).message || 'Failed to convert PDF to images';
        return {
            success: false,
            error: msg,
            errorType: isEncryptionError(error)
                ? 'encrypted'
                : msg.includes('OOM')
                  ? 'memory'
                  : 'unknown',
        };
    }
};
