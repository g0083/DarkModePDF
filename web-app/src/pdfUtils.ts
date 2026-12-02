/* eslint-disable @typescript-eslint/no-explicit-any */
import { encryptPDF } from '@pdfsmaller/pdf-encrypt';
import * as pako from 'pako';
import {
    degrees,
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFName,
    PDFRawStream,
    PDFRef,
} from 'pdf-lib';
import { pdfjs } from 'react-pdf';
import { fullDecryptPDF } from './customPdfDecrypt';
import type { ImageExportDpi, ImageExportFormat } from './storage';

export type ProgressCallback = (current: number, total: number) => void;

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

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB browser limit

// Fast zero-copy Uint8Array -> Latin-1 binary string
const uint8ArrayToBinaryString = (u8: Uint8Array): string => {
    const CHUNK_SIZE = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < u8.length; i += CHUNK_SIZE) {
        const sub = u8.subarray(i, Math.min(i + CHUNK_SIZE, u8.length));
        chunks.push(String.fromCharCode.apply(null, sub as unknown as number[]));
    }
    return chunks.join('');
};

const binaryStringToUint8Array = (str: string): Uint8Array => {
    const len = str.length;
    const buf = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        buf[i] = str.charCodeAt(i) & 0xff;
    }
    return buf;
};

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const invertNum = (n: number) => clamp01(1.0 - n).toFixed(4);

// Tokenizer-based PDF content stream color inverter (matches mobile PR #3 + PR #4)
const invertContentStreamColors = (text: string): { text: string; changed: boolean } => {
    const len = text.length;
    const out: string[] = [];
    let lastEmit = 0;
    let i = 0;
    let changed = false;

    interface NumToken {
        start: number;
        end: number;
        val: number;
    }
    const numStack: NumToken[] = [];

    const isWhitespace = (c: number) =>
        c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 0;
    const isDelimiter = (c: number) =>
        c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;

    while (i < len) {
        const c = text.charCodeAt(i);

        if (isWhitespace(c)) {
            i++;
            continue;
        }

        // Comment
        if (c === 37) {
            while (i < len && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) i++;
            continue;
        }

        // Literal string (...)
        if (c === 40) {
            numStack.length = 0;
            let depth = 1;
            i++;
            while (i < len && depth > 0) {
                const ch = text.charCodeAt(i);
                if (ch === 92) {
                    i += 2;
                    continue;
                }
                if (ch === 40) depth++;
                else if (ch === 41) depth--;
                i++;
            }
            continue;
        }

        // Hex string <...> or Dict <<...>>
        if (c === 60) {
            numStack.length = 0;
            if (i + 1 < len && text.charCodeAt(i + 1) === 60) {
                i += 2;
            } else {
                i++;
                while (i < len && text.charCodeAt(i) !== 62) i++;
                if (i < len) i++;
            }
            continue;
        }

        if (c === 62) {
            numStack.length = 0;
            i += i + 1 < len && text.charCodeAt(i + 1) === 62 ? 2 : 1;
            continue;
        }

        if (c === 91 || c === 93 || c === 123 || c === 125) {
            numStack.length = 0;
            i++;
            continue;
        }

        // Name /...
        if (c === 47) {
            numStack.length = 0;
            i++;
            while (i < len && !isWhitespace(text.charCodeAt(i)) && !isDelimiter(text.charCodeAt(i))) {
                i++;
            }
            continue;
        }

        // Regular token (number or operator)
        const start = i;
        while (i < len && !isWhitespace(text.charCodeAt(i)) && !isDelimiter(text.charCodeAt(i))) {
            i++;
        }
        const tok = text.slice(start, i);

        // Check numeric
        const first = tok.charCodeAt(0);
        const maybeNum =
            (first >= 48 && first <= 57) ||
            first === 46 ||
            first === 45 ||
            first === 43;
        if (maybeNum) {
            const parsed = Number(tok);
            if (!Number.isNaN(parsed)) {
                numStack.push({ start, end: i, val: parsed });
                if (numStack.length > 8) numStack.shift();
                continue;
            }
        }

        // Color operators
        if ((tok === 'rg' || tok === 'RG') && numStack.length >= 3) {
            const b = numStack[numStack.length - 1];
            const g = numStack[numStack.length - 2];
            const r = numStack[numStack.length - 3];
            out.push(
                text.slice(lastEmit, r.start),
                `${invertNum(r.val)} ${invertNum(g.val)} ${invertNum(b.val)} ${tok}`
            );
            lastEmit = i;
            changed = true;
            numStack.length = 0;
            continue;
        }

        if ((tok === 'g' || tok === 'G') && numStack.length >= 1) {
            const v = numStack[numStack.length - 1];
            out.push(text.slice(lastEmit, v.start), `${invertNum(v.val)} ${tok}`);
            lastEmit = i;
            changed = true;
            numStack.length = 0;
            continue;
        }

        if ((tok === 'k' || tok === 'K') && numStack.length >= 4) {
            const k = numStack[numStack.length - 1];
            const y = numStack[numStack.length - 2];
            const m = numStack[numStack.length - 3];
            const cy = numStack[numStack.length - 4];
            out.push(
                text.slice(lastEmit, cy.start),
                `${clamp01(cy.val).toFixed(4)} ${clamp01(m.val).toFixed(4)} ${clamp01(y.val).toFixed(4)} ${invertNum(k.val)} ${tok}`
            );
            lastEmit = i;
            changed = true;
            numStack.length = 0;
            continue;
        }

        if (tok === 'sc' || tok === 'SC' || tok === 'scn' || tok === 'SCN') {
            if (numStack.length === 1) {
                const v = numStack[0];
                out.push(text.slice(lastEmit, v.start), `${invertNum(v.val)} ${tok}`);
                lastEmit = i;
                changed = true;
            } else if (numStack.length === 3) {
                const [r, g, b] = numStack;
                out.push(
                    text.slice(lastEmit, r.start),
                    `${invertNum(r.val)} ${invertNum(g.val)} ${invertNum(b.val)} ${tok}`
                );
                lastEmit = i;
                changed = true;
            } else if (numStack.length === 4) {
                const [cy, m, y, k] = numStack;
                out.push(
                    text.slice(lastEmit, cy.start),
                    `${clamp01(cy.val).toFixed(4)} ${clamp01(m.val).toFixed(4)} ${clamp01(y.val).toFixed(4)} ${invertNum(k.val)} ${tok}`
                );
                lastEmit = i;
                changed = true;
            }
            numStack.length = 0;
            continue;
        }

        // Inline image BI ... ID ... EI skip
        if (tok === 'ID') {
            numStack.length = 0;
            const eiIdx = text.indexOf('EI', i);
            if (eiIdx !== -1) i = eiIdx + 2;
            continue;
        }

        numStack.length = 0;
    }

    if (!changed) return { text, changed: false };
    out.push(text.slice(lastEmit));
    return { text: out.join(''), changed: true };
};

const getStreamFilterNames = (dict: PDFDict): string[] => {
    const filter = dict.get(PDFName.of('Filter'));
    if (!filter) return [];
    if (filter instanceof PDFArray) {
        return filter.asArray().map((f) => f.toString());
    }
    return [filter.toString()];
};

const getRawDecompressedBytes = (stream: any): Uint8Array | null => {
    try {
        if (!stream || !stream.getContents) return null;
        const bytes: Uint8Array = stream.getContents();
        if (!bytes || bytes.length === 0) return null;

        const filters = stream.dict ? getStreamFilterNames(stream.dict) : [];
        if (filters.length === 0) {
            if (bytes.length > 2 && bytes[0] === 0x78) {
                try {
                    return pako.inflate(bytes);
                } catch {
                    return bytes;
                }
            }
            return bytes;
        }
        if (filters.length === 1 && filters[0] === '/FlateDecode') {
            try {
                return pako.inflate(bytes);
            } catch {
                return null;
            }
        }
        return null; // Unsupported filter chain: skip safely
    } catch {
        return null;
    }
};

const setInvertedDecodeArray = (imageStream: any, context: any) => {
    try {
        const dict = imageStream.dict;
        if (!dict) return;

        // Skip /ImageMask
        const imageMask = dict.get(PDFName.of('ImageMask'));
        if (imageMask && imageMask.toString() === 'true') return;

        const csRaw = dict.get(PDFName.of('ColorSpace'));
        const csObj = csRaw ? context.lookup(csRaw) : null;
        let numComponents = 3;

        if (csObj instanceof PDFArray) {
            const csType = csObj.get(0)?.toString();
            if (csType === '/Indexed') return; // Do not corrupt palette indices
            if (csType === '/ICCBased') {
                const profile = context.lookup(csObj.get(1)) as any;
                const nVal = profile?.dict?.get(PDFName.of('N'));
                numComponents = nVal?.asNumber ? nVal.asNumber() : 3;
            }
        } else if (csObj) {
            const csName = csObj.toString();
            if (csName === '/DeviceGray') numComponents = 1;
            else if (csName === '/DeviceCMYK') numComponents = 4;
        }

        const decodeRaw = dict.get(PDFName.of('Decode'));
        const decodeObj = decodeRaw ? context.lookup(decodeRaw) : null;
        const newDecode: number[] = [];

        if (decodeObj instanceof PDFArray) {
            const arr = decodeObj.asArray();
            for (let k = 0; k < arr.length; k += 2) {
                const min = (arr[k] as any)?.asNumber?.() ?? 0;
                const max = (arr[k + 1] as any)?.asNumber?.() ?? 1;
                newDecode.push(max, min);
            }
        } else {
            for (let k = 0; k < numComponents; k++) {
                newDecode.push(1, 0);
            }
        }

        if (newDecode.length > 0) {
            dict.set(PDFName.of('Decode'), context.obj(newDecode));
        }
    } catch {
        // Ignore non-standard image dictionaries
    }
};

const processResourcesXObjects = (
    resources: PDFDict | undefined,
    pdfDoc: PDFDocument,
    invertImages: boolean,
    visitedRefs: Set<string>
) => {
    if (!resources) return;
    const xObjectsRaw = resources.get(PDFName.of('XObject'));
    const xObjects = xObjectsRaw ? pdfDoc.context.lookup(xObjectsRaw) : null;
    if (!(xObjects instanceof PDFDict)) return;

    for (const key of xObjects.keys()) {
        const xRef = xObjects.get(key);
        const refKey = xRef instanceof PDFRef ? xRef.toString() : null;
        if (refKey && visitedRefs.has(refKey)) continue;
        if (refKey) visitedRefs.add(refKey);

        const xObj = pdfDoc.context.lookup(xRef) as any;
        if (!xObj || !xObj.dict) continue;

        const subtype = xObj.dict.get(PDFName.of('Subtype'))?.toString();
        if (subtype === '/Form') {
            const xBytes = getRawDecompressedBytes(xObj);
            if (xBytes) {
                const xStr = uint8ArrayToBinaryString(xBytes);
                const { text: xInverted, changed } = invertContentStreamColors(xStr);
                if (changed) {
                    const compressed = pako.deflate(binaryStringToUint8Array(xInverted), {
                        level: 1,
                    });
                    const newDict = xObj.dict.clone();
                    newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
                    newDict.delete(PDFName.of('DecodeParms'));
                    newDict.set(PDFName.of('Length'), pdfDoc.context.obj(compressed.length));
                    const newStream = PDFRawStream.of(newDict, compressed);
                    if (xRef instanceof PDFRef) {
                        pdfDoc.context.assign(xRef, newStream);
                    } else {
                        const newRef = pdfDoc.context.register(newStream);
                        xObjects.set(key, newRef);
                    }
                }
            }
            const nestedResRaw = xObj.dict.get(PDFName.of('Resources'));
            const nestedRes = nestedResRaw ? pdfDoc.context.lookup(nestedResRaw) : null;
            if (nestedRes instanceof PDFDict) {
                processResourcesXObjects(nestedRes, pdfDoc, invertImages, visitedRefs);
            }
        } else if (subtype === '/Image' && invertImages) {
            setInvertedDecodeArray(xObj, pdfDoc.context);
        }
    }
};

/**
 * Smart / Standard Dark Mode PDF Inversion (matches mobile PR #3 + PR #4)
 */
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
        let pdfDoc: PDFDocument;
        try {
            pdfDoc = await PDFDocument.load(arrayBuffer);
        } catch (err) {
            const msg = (err as Error).message || '';
            if (msg.toLowerCase().includes('encrypt')) {
                return {
                    success: false,
                    error: 'This PDF is password-protected. Unlock it first.',
                };
            }
            return { success: false, error: 'Failed to load PDF (file may be corrupted).' };
        }

        const pages = pdfDoc.getPages();
        const visitedXObjects = new Set<string>();
        let lastYield = performance.now();

        for (let i = 0; i < pages.length; i++) {
            const now = performance.now();
            if (now - lastYield > 45) {
                onProgress?.(i + 1, pages.length);
                await new Promise((r) => setTimeout(r, 0));
                lastYield = performance.now();
            }

            const page = pages[i];
            page.node.delete(PDFName.of('Group'));

            const contentsRef = page.node.get(PDFName.of('Contents'));
            if (!contentsRef) continue;

            const contents = pdfDoc.context.lookup(contentsRef);
            if (!contents) continue;

            const streamRefs =
                contents instanceof PDFArray ? contents.asArray() : [contents];

            const parts: string[] = [];
            for (const ref of streamRefs) {
                const stream =
                    ref instanceof PDFRef ? pdfDoc.context.lookup(ref) : ref;
                const bytes = getRawDecompressedBytes(stream);
                if (bytes) {
                    parts.push(uint8ArrayToBinaryString(bytes));
                }
            }
            if (parts.length === 0) continue;

            const { text: invertedText } = invertContentStreamColors(parts.join('\n'));

            // CropBox / MediaBox origin handling
            const cropBox = page.getCropBox() || page.getMediaBox();
            const bx = cropBox.x;
            const by = cropBox.y;
            const bw = cropBox.width;
            const bh = cropBox.height;

            const bgCmd = `q 0 0 0 rg 0 0 0 RG ${bx.toFixed(2)} ${by.toFixed(2)} ${bw.toFixed(2)} ${bh.toFixed(2)} re f Q\n1 1 1 rg 1 1 1 RG\n`;
            const finalRaw = binaryStringToUint8Array(bgCmd + invertedText);
            const compressed = pako.deflate(finalRaw, { level: 1 });

            const newStreamDict = pdfDoc.context.obj({
                Filter: PDFName.of('FlateDecode'),
                Length: compressed.length,
            });
            const newStream = PDFRawStream.of(newStreamDict, compressed);
            const newStreamRef = pdfDoc.context.register(newStream);
            page.node.set(PDFName.of('Contents'), newStreamRef);

            const resources = page.node.Resources();
            processResourcesXObjects(resources, pdfDoc, invertImages, visitedXObjects);
        }

        onProgress?.(pages.length, pages.length);
        const savedBytes = await pdfDoc.save({
            useObjectStreams: false,
            updateFieldAppearances: false,
        });
        const blob = new Blob([new Uint8Array(savedBytes)], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        return {
            success: true,
            blob,
            url,
            filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
        };
    } catch (error) {
        console.error('[invertPdfSmartWeb]', error);
        return { success: false, error: (error as Error).message || 'Conversion failed.' };
    }
}

/**
 * Rasterize Dark Mode (renders each page via pdfjs + Canvas, inverts pixels, embeds JPEG in PDF)
 */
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

            // In-place pixel RGB inversion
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
        const blob = new Blob([new Uint8Array(savedBytes)], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        return {
            success: true,
            blob,
            url,
            filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
        };
    } catch (error) {
        console.error('[rasterizeAndInvertPdfWeb]', error);
        return { success: false, error: (error as Error).message || 'Rasterization failed.' };
    }
}

/**
 * Render PDF page thumbnails for visual selection (Split / PDF-to-Image)
 */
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
            const targetWidth = 220;
            const scale = targetWidth / baseViewport.width;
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

/**
 * Render a single high-res page preview for modal inspection
 */
export async function renderSinglePagePreviewWeb(
    file: File,
    pageNum: number
): Promise<string> {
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

/**
 * PDF to Image Export (JPEG / PNG / WebP + DPI 100/150/200/300 + Quality 10-100%)
 */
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
            format === 'png'
                ? 'image/png'
                : format === 'webp'
                  ? 'image/webp'
                  : 'image/jpeg';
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
        console.error('[convertPdfToImagesWeb]', error);
        return { success: false, error: (error as Error).message || 'Image conversion failed.' };
    }
}

/**
 * Merge multiple PDFs
 */
export async function mergePdfsWeb(
    files: File[],
    outputFilename: string,
    onProgress?: ProgressCallback
): Promise<PdfOperationResult> {
    try {
        const merged = await PDFDocument.create();
        for (let i = 0; i < files.length; i++) {
            onProgress?.(i + 1, files.length);
            const bytes = await files[i].arrayBuffer();
            const doc = await PDFDocument.load(bytes);
            const copied = await merged.copyPages(doc, doc.getPageIndices());
            copied.forEach((p) => merged.addPage(p));
        }
        const saved = await merged.save({ useObjectStreams: false });
        const blob = new Blob([new Uint8Array(saved)], { type: 'application/pdf' });
        return {
            success: true,
            blob,
            url: URL.createObjectURL(blob),
            filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
        };
    } catch (error) {
        return { success: false, error: (error as Error).message || 'Merge failed.' };
    }
}

/**
 * Extract selected pages (1-based page numbers)
 */
export async function splitPdfWeb(
    file: File,
    selectedPages: number[],
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const bytes = await file.arrayBuffer();
        const srcDoc = await PDFDocument.load(bytes);
        const total = srcDoc.getPageCount();
        const indices = selectedPages
            .map((p) => p - 1)
            .filter((idx) => idx >= 0 && idx < total);

        if (indices.length === 0) {
            return { success: false, error: 'No valid pages selected.' };
        }

        const outDoc = await PDFDocument.create();
        const copied = await outDoc.copyPages(srcDoc, indices);
        copied.forEach((p) => outDoc.addPage(p));

        const saved = await outDoc.save({ useObjectStreams: false });
        const blob = new Blob([new Uint8Array(saved)], { type: 'application/pdf' });
        return {
            success: true,
            blob,
            url: URL.createObjectURL(blob),
            filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
        };
    } catch (error) {
        return { success: false, error: (error as Error).message || 'Page extraction failed.' };
    }
}

/**
 * Rotate all pages by 90 / 180 / 270 degrees
 */
export async function rotatePdfWeb(
    file: File,
    angle: 90 | 180 | 270,
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const bytes = await file.arrayBuffer();
        const doc = await PDFDocument.load(bytes);
        for (const page of doc.getPages()) {
            const current = page.getRotation().angle;
            page.setRotation(degrees((current + angle) % 360));
        }
        const saved = await doc.save({ useObjectStreams: false });
        const blob = new Blob([new Uint8Array(saved)], { type: 'application/pdf' });
        return {
            success: true,
            blob,
            url: URL.createObjectURL(blob),
            filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
        };
    } catch (error) {
        return { success: false, error: (error as Error).message || 'Rotation failed.' };
    }
}

/**
 * Unlock / Decrypt password-protected PDF
 */
export async function unlockPdfWeb(
    file: File,
    password: string,
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const decrypted = await fullDecryptPDF(bytes, password);
        const blob = new Blob([new Uint8Array(decrypted)], { type: 'application/pdf' });
        return {
            success: true,
            blob,
            url: URL.createObjectURL(blob),
            filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
        };
    } catch (error) {
        return {
            success: false,
            error: (error as Error).message || 'Failed to unlock PDF. Check the password.',
        };
    }
}

/**
 * Protect / Encrypt PDF with password
 */
export async function protectPdfWeb(
    file: File,
    password: string,
    outputFilename: string
): Promise<PdfOperationResult> {
    try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const encrypted = await encryptPDF(bytes, password);
        const blob = new Blob([new Uint8Array(encrypted)], { type: 'application/pdf' });
        return {
            success: true,
            blob,
            url: URL.createObjectURL(blob),
            filename: outputFilename.endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`,
        };
    } catch (error) {
        return {
            success: false,
            error: (error as Error).message || 'Failed to protect PDF.',
        };
    }
}
