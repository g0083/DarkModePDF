/* eslint-disable @typescript-eslint/no-explicit-any */
import { fullEncryptPDF } from '../../shared/customPdfEncrypt';
import { PDFDocument } from 'pdf-lib';
import { pdfjs } from 'react-pdf';
import { fullDecryptPDF } from '../../shared/customPdfDecrypt';
import {
    invertPdfBytes,
    mergePdfBytes,
    rotatePdfBytes,
    splitPdfBytes,
    type CoreProgressCallback,
} from '../../shared/pdfCore';
import type { ImageExportDpi, ImageExportFormat } from '../../shared/tokens';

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
}

export interface ImageExportResult {
    success: boolean;
    images?: GeneratedWebImageItem[];
    error?: string;
}

const MAX_FILE_SIZE = 50 * 1024 * 1024;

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
        const msg = (error as Error).message || '';
        if (msg.toLowerCase().includes('encrypt')) {
            return {
                success: false,
                error: 'This PDF is password-protected. Unlock it first.',
            };
        }
        return { success: false, error: msg || 'Conversion failed.' };
    }
}

export async function rasterizeAndInvertPdfWeb(
    file: File,
    outputFilename: string,
    onProgress?: ProgressCallback,
    dpi: number = 150
): Promise<PdfOperationResult> {
    try {
        const arrayBuffer = await file.arrayBuffer();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
        const pdf = await loadingTask.promise;
        const total = pdf.numPages;

        const outDoc = await PDFDocument.create();
        const scale = dpi / 72;

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable');

        for (let pageNum = 1; pageNum <= total; pageNum++) {
            onProgress?.(pageNum, total);
            const page = await pdf.getPage(pageNum);
            const baseViewport = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale });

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

        await pdf.destroy();
        const savedBytes = await outDoc.save({ useObjectStreams: false });
        return toPdfResult(savedBytes, outputFilename);
    } catch (error) {
        return { success: false, error: (error as Error).message || 'Rasterization failed.' };
    }
}

export async function renderPdfThumbnailsWeb(
    file: File,
    onPageThumb: (pageIndex: number, dataUrl: string, totalPages: number) => void,
    maxPages: number = 60
): Promise<number> {
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;
    const total = pdf.numPages;
    const limit = Math.min(total, maxPages);

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    if (ctx) {
        for (let pageNum = 1; pageNum <= limit; pageNum++) {
            const page = await pdf.getPage(pageNum);
            const baseViewport = page.getViewport({ scale: 1 });
            const scale = 220 / baseViewport.width;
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

    await pdf.destroy();
    return total;
}

export async function renderSinglePagePreviewWeb(file: File, pageNum: number): Promise<string> {
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2.0, 1100 / baseViewport.width);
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
    await pdf.destroy();
    return dataUrl;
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
    try {
        const arrayBuffer = await file.arrayBuffer();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
        const pdf = await loadingTask.promise;

        const scale = dpi / 72;
        const mimeType =
            format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
        const ext = format === 'jpeg' ? 'jpg' : format;
        const cleanPrefix = (outputPrefix || 'page').replace(/\.(pdf|jpe?g|png|webp)$/i, '');
        const normalizedQuality = Math.max(0.1, Math.min(1.0, quality / 100));

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');

        const images: GeneratedWebImageItem[] = [];

        for (let idx = 0; idx < pages.length; idx++) {
            const pageNum = pages[idx];
            onProgress?.(idx + 1, pages.length);

            const page = await pdf.getPage(pageNum);
            const viewport = page.getViewport({ scale });

            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;

            const blob = await new Promise<Blob>((resolve, reject) => {
                canvas.toBlob(
                    (b) => (b ? resolve(b) : reject(new Error('Image export failed'))),
                    mimeType,
                    format === 'png' ? undefined : normalizedQuality
                );
            });

            images.push({
                filename: `${cleanPrefix}_p${pageNum}.${ext}`,
                pageNumber: pageNum,
                width: canvas.width,
                height: canvas.height,
                mimeType,
                blob,
                url: URL.createObjectURL(blob),
            });

            page.cleanup();
        }

        await pdf.destroy();
        return { success: true, images };
    } catch (error) {
        return { success: false, error: (error as Error).message || 'Image conversion failed.' };
    }
}

export async function mergePdfsWeb(
    files: File[],
    outputFilename: string,
    onProgress?: ProgressCallback,
    perFilePages?: (number[] | undefined)[]
): Promise<PdfOperationResult> {
    try {
        const buffers = await Promise.all(files.map((f) => f.arrayBuffer()));
        const saved = await mergePdfBytes(buffers, onProgress, perFilePages);
        return toPdfResult(saved, outputFilename);
    } catch (error) {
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
