import * as FileSystem from 'expo-file-system/legacy';
import * as pako from 'pako';
import { degrees, PDFDict, PDFDocument, PDFName, rgb } from 'pdf-lib';
import { fullDecryptPDF } from './customPdfDecrypt';
import { encryptPDF } from '@pdfsmaller/pdf-encrypt';

import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { NativeModules } from 'react-native';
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

// Helper: Check if PDF is encrypted
const checkEncryption = async (pdfDoc: PDFDocument): Promise<boolean> => {
    try {
        // Check if pdf-lib exposes isEncrypted property
        if ((pdfDoc as any).isEncrypted === true) {
            console.log('[Encryption Check] PDF has isEncrypted flag set to true');
            return true;
        }

        // Try to access basic PDF structures
        const catalog = pdfDoc.catalog;
        if (!catalog) {
            console.log('[Encryption Check] No catalog found - possibly encrypted');
            return true;
        }

        // Try to get pages - encrypted PDFs may fail here
        const pages = pdfDoc.getPages();
        if (!pages || pages.length === 0) {
            console.log('[Encryption Check] No pages accessible - possibly encrypted');
            return true;
        }

        // Try to access first page content - encrypted PDFs will fail
        const firstPage = pages[0];
        if (!firstPage || !firstPage.node) {
            console.log('[Encryption Check] Cannot access page nodes - possibly encrypted');
            return true;
        }

        // Try to get page contents
        try {
            const contentsRef = firstPage.node.get(PDFName.of('Contents'));
            if (!contentsRef) {
                // Some PDFs legitimately have no contents, this is OK
                return false;
            }
        } catch (contentsError) {
            console.log('[Encryption Check] Cannot access page contents - likely encrypted');
            return true;
        }

        return false;
    } catch (error) {
        console.log('[Encryption Check] PDF appears to be encrypted or corrupted:', error);
        return true;
    }
};

// Helper to safely convert Uint8Array to Binary String (Chunked to avoid Stack Overflow)
const uint8ArrayToBinaryString = (u8Array: Uint8Array): string => {
    const CHUNK_SIZE = 0x8000; // 32k chunks
    let result = '';
    for (let i = 0; i < u8Array.length; i += CHUNK_SIZE) {
        const chunk = u8Array.subarray(i, i + CHUNK_SIZE);
        result += String.fromCharCode.apply(null, Array.from(chunk));
    }
    return result;
};

// Helper: Inverse of above, String to Uint8Array (Binary/Latin-1)
const binaryStringToUint8Array = (str: string): Uint8Array => {
    const buf = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
        buf[i] = str.charCodeAt(i) & 0xff;
    }
    return buf;
};

// Helper: Convert Uint8Array to Base64
const uint8ArrayToBase64 = (bytes: Uint8Array): string => {
    const binaryString = uint8ArrayToBinaryString(bytes);
    return btoa(binaryString);
};

// Helper: Create temp directory for page-by-page processing
const createTempDir = async (baseFilename: string): Promise<string> => {
    const tempDir = `${FileSystem.cacheDirectory}pdf_temp_${Date.now()}_${baseFilename}/`;
    await FileSystem.makeDirectoryAsync(tempDir, { intermediates: true });
    console.log(`[TempDir] Created: ${tempDir}`);
    return tempDir;
};

// Helper: Clean up temp directory
const cleanupTempDir = async (tempDir: string): Promise<void> => {
    try {
        const info = await FileSystem.getInfoAsync(tempDir);
        if (info.exists) {
            await FileSystem.deleteAsync(tempDir, { idempotent: true });
            console.log(`[TempDir] Cleaned up: ${tempDir}`);
        }
    } catch (error) {
        console.warn('[TempDir] Failed to cleanup:', error);
    }
};

// Helper: Extract PDF pages to individual files
const extractPagesToFiles = async (
    pdfDoc: PDFDocument,
    tempDir: string,
    filename: string,
    onProgress?: ProgressCallback
): Promise<string[]> => {
    const pages = pdfDoc.getPages();
    const pageFiles: string[] = [];

    console.log(`[PageExtract][${filename}] Extracting ${pages.length} pages...`);

    for (let i = 0; i < pages.length; i++) {
        if (onProgress) {
            onProgress(i + 1, pages.length);
        }

        // Create new PDF with just this page
        const singlePageDoc = await PDFDocument.create();
        const [copiedPage] = await singlePageDoc.copyPages(pdfDoc, [i]);
        singlePageDoc.addPage(copiedPage);

        // Save to temp file
        const pageFilePath = `${tempDir}page_${String(i).padStart(4, '0')}.pdf`;
        const pdfBytes = await singlePageDoc.save({ useObjectStreams: false });
        const base64 = uint8ArrayToBase64(pdfBytes);

        await FileSystem.writeAsStringAsync(pageFilePath, base64, {
            encoding: FileSystem.EncodingType.Base64
        });

        pageFiles.push(pageFilePath);

        // Memory cleanup
        let cleanupBytes: Uint8Array | null = pdfBytes;
        cleanupBytes = null;

        // Yield every 5 pages
        if (i % 5 === 0) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    }

    console.log(`[PageExtract][${filename}] Extracted ${pageFiles.length} page files`);
    return pageFiles;
};

// Helper: Merge processed page files into final PDF
const mergeProcessedPages = async (
    processedPageFiles: string[],
    filename: string,
    onProgress?: ProgressCallback
): Promise<PDFDocument> => {
    console.log(`[PageMerge][${filename}] Merging ${processedPageFiles.length} processed pages...`);
    const finalDoc = await PDFDocument.create();

    for (let i = 0; i < processedPageFiles.length; i++) {
        if (onProgress) {
            onProgress(i + 1, processedPageFiles.length);
        }

        const fileContent = await FileSystem.readAsStringAsync(
            processedPageFiles[i],
            { encoding: FileSystem.EncodingType.Base64 }
        );

        const pageDoc = await PDFDocument.load(fileContent);
        const [copiedPage] = await finalDoc.copyPages(pageDoc, [0]);
        finalDoc.addPage(copiedPage);

        // Memory cleanup
        if (i % 5 === 0) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    }

    console.log(`[PageMerge][${filename}] Merge complete`);
    return finalDoc;
};

// Main page-by-page processing function for large PDFs
const processLargePdfPageByPage = async (
    uri: string,
    outputFilename: string,
    pdfDoc: PDFDocument,
    mode: 'smart' | 'standard',
    onProgress?: ProgressCallback,
    invertImages: boolean = false
): Promise<PDFConversionResult> => {
    const filename = outputFilename.replace('.pdf', '');
    let tempDir = '';

    try {
        // 1. Create temp directory
        tempDir = await createTempDir(filename);

        // 2. Extract pages to files
        console.log(`[PageByPage][${filename}] Extracting pages...`);
        const pageFiles = await extractPagesToFiles(pdfDoc, tempDir, filename, onProgress);

        // 3. Process each page individually
        console.log(`[PageByPage][${filename}] Processing ${pageFiles.length} pages individually (Mode: ${mode})...`);
        const processedFiles: string[] = [];

        for (let i = 0; i < pageFiles.length; i++) {
            if (onProgress) {
                onProgress(i + 1, pageFiles.length);
            }

            try {
                // Read the single-page PDF
                const pageContent = await FileSystem.readAsStringAsync(pageFiles[i], {
                    encoding: FileSystem.EncodingType.Base64
                });

                // Load and process this page
                const pagePdfDoc = await PDFDocument.load(pageContent);

                // Dispatch to specific processing logic
                let processed: PDFDocument;
                if (mode === 'standard') {
                    // Apply Blend Mode Inversion to single page
                    const page = pagePdfDoc.getPages()[0];
                    const { width, height } = page.getSize();
                    page.drawRectangle({
                        x: 0,
                        y: 0,
                        width: width,
                        height: height,
                        color: rgb(1, 1, 1),
                        blendMode: 'Difference' as any,
                        opacity: 1.0,
                    });
                    processed = pagePdfDoc;
                } else {
                    // Smart Mode (Regex)
                    processed = await singlePageProcessing(pagePdfDoc, true, i + 1, filename, invertImages);
                }

                // Save processed page
                const processedPath = pageFiles[i].replace('.pdf', '_processed.pdf');
                const processedBytes = await processed.save({ useObjectStreams: false });
                const processedBase64 = uint8ArrayToBase64(processedBytes);

                await FileSystem.writeAsStringAsync(processedPath, processedBase64, {
                    encoding: FileSystem.EncodingType.Base64
                });

                processedFiles.push(processedPath);

                // Clean up original page file
                await FileSystem.deleteAsync(pageFiles[i], { idempotent: true });

                // Memory cleanup
                let cleanupBytes: Uint8Array | null = processedBytes;
                cleanupBytes = null;

            } catch (pageError) {
                console.error(`[PageByPage][${filename}] Error processing page ${i + 1}:`, pageError);
                // For failed pages, copy original
                processedFiles.push(pageFiles[i]);
            }

            // Yield every 3 pages
            if (i % 3 === 0) {
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        }

        // 4. Merge processed pages
        console.log(`[PageByPage][${filename}] Merging processed pages...`);
        const finalDoc = await mergeProcessedPages(processedFiles, filename, onProgress);

        // 5. Save final PDF
        const finalBytes = await finalDoc.save({ useObjectStreams: false });
        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;
        const base64 = uint8ArrayToBase64(finalBytes);

        await FileSystem.writeAsStringAsync(finalUri, base64, {
            encoding: FileSystem.EncodingType.Base64
        });

        console.log(`[PageByPage][${filename}] ========== SUCCESS (Saved to: ${finalUri}) ==========`);
        return {
            success: true,
            uri: finalUri
        };

    } catch (error) {
        console.error(`[PageByPage][${filename}] ========== FAILED ==========`);
        console.error(`[PageByPage][${filename}] Error:`, error);
        return {
            success: false,
            error: (error as Error).message || 'Unknown error during page-by-page processing',
            errorType: 'unknown'
        };
    } finally {
        // 6. Cleanup temp directory (always execute)
        if (tempDir) {
            await cleanupTempDir(tempDir);
        }
    }
};

// Helper: Precision Rounding
const f = (n: number) => Math.max(0, Math.min(1, n)).toFixed(4);
const invert = (n: number) => f(1.0 - n);

// Helper: Process Text (Strict User Regex)
const processText = (text: string, filename: string = '') => {
    let matchCount = 0;

    // 1. Invert RGB (rg, RG)
    let modified = text.replace(/(\d+(?:\.\d+)?)([\s\0]+)(\d+(?:\.\d+)?)([\s\0]+)(\d+(?:\.\d+)?)([\s\0]+)(rg|RG)/g,
        (match, r, s1, g, s2, b, s3, op) => {
            matchCount++;
            return `${invert(parseFloat(r))}${s1}${invert(parseFloat(g))}${s2}${invert(parseFloat(b))}${s3}${op}`;
        }
    );

    // 2. Invert Grayscale (g, G)
    let grayMatches = 0;
    modified = modified.replace(/(\d+(?:\.\d+)?)([\s\0]+)(g|G)/g,
        (match, v, s1, op) => {
            grayMatches++;
            return `${invert(parseFloat(v))}${s1}${op}`;
        }
    );

    // 3. CMYK
    modified = modified.replace(/(\d+(?:\.\d+)?)([\s\0]+)(\d+(?:\.\d+)?)([\s\0]+)(\d+(?:\.\d+)?)([\s\0]+)(\d+(?:\.\d+)?)([\s\0]+)(k|K)/g,
        (match, c, s1, m, s2, y, s3, k, s4, op) => {
            matchCount++;
            return `${c}${s1}${m}${s2}${y}${s3}${invert(parseFloat(k))}${s4}${op}`;
        }
    );

    // 4. SC / SCN (General)
    modified = modified.replace(/(\d+(?:\.\d+)?)([\s\0]+)(\d+(?:\.\d+)?)([\s\0]+)(\d+(?:\.\d+)?)([\s\0]+)(sc|scn|SC|SCN)/g,
        (match, r, s1, g, s2, b, s3, op) => {
            matchCount++;
            return `${invert(parseFloat(r))}${s1}${invert(parseFloat(g))}${s2}${invert(parseFloat(b))}${s3}${op}`;
        }
    );

    return modified;
};

// Helper: Decompress stream
const getRawDecompressedBytes = (stream: any, pageNum: number, filename: string = ''): Uint8Array | null => {
    try {
        if (!stream) return null;
        let bytes = stream.getContents();
        if (!bytes || bytes.length === 0) return null;

        const filter = stream.dict.get(PDFName.of('Filter'));
        let isFlate = false;

        if (filter) {
            if (filter.toString() === '/FlateDecode') isFlate = true;
            else if (Array.isArray(filter) && filter.find((item: any) => item.toString() === '/FlateDecode')) isFlate = true;
        }
        if (!isFlate && bytes.length > 2 && bytes[0] === 0x78) isFlate = true;

        if (isFlate) {
            try {
                return pako.inflate(bytes);
            } catch (inflateError) {
                return bytes;
            }
        }
        return bytes;
    } catch (error) {
        return null;
    }
};

// Helper: Invert Decode Array for an Image XObject
const setInvertedDecodeArray = (imageStream: any, context: any) => {
    try {
        const dict = imageStream.dict;
        let decode = dict.get(PDFName.of('Decode'));
        let newDecodeArray: number[] = [];

        if (decode) {
            const decodeArr = (decode as any).asArray();
            for (let k = 0; k < decodeArr.length; k += 2) {
                const min = decodeArr[k]?.asNumber() || 0;
                const max = decodeArr[k + 1]?.asNumber() || 1;
                newDecodeArray.push(max);
                newDecodeArray.push(min);
            }
        } else {
            const cs = dict.get(PDFName.of('ColorSpace'));
            let numComponents = 3;
            if (cs) {
                const csName = cs.toString();
                if (csName === '/DeviceGray') numComponents = 1;
                else if (csName === '/DeviceCMYK') numComponents = 4;
            }
            for (let k = 0; k < numComponents; k++) {
                newDecodeArray.push(1);
                newDecodeArray.push(0);
            }
        }
        if (newDecodeArray.length > 0) {
            dict.set(PDFName.of('Decode'), context.obj(newDecodeArray));
        }
    } catch (e) {
        console.warn('[ImageInvert] Failed to set inverted decode array:', e);
    }
};

// Core logic: Invert single page
const invertSinglePageCore = async (
    pdfDoc: PDFDocument,
    page: any,
    pageNum: number,
    filename: string,
    invertImages: boolean = false
): Promise<void> => {
    page.node.delete(PDFName.of('Group'));

    const contentsRef = page.node.get(PDFName.of('Contents'));
    if (!contentsRef) return;

    const contents = pdfDoc.context.lookup(contentsRef);
    if (!contents) return;

    let streams: any[] = [];
    const contentsType = contents.constructor.name;
    if (contentsType === 'PDFStream' || contentsType === 'PDFRawStream') {
        streams = [contents];
    } else if (contentsType === 'PDFArray') {
        streams = (contents as any).asArray();
    } else {
        return;
    }

    let fullText = '';
    let hasContent = false;

    for (let j = 0; j < streams.length; j++) {
        let stream = streams[j];
        const streamType = stream.constructor.name;
        if (streamType !== 'PDFStream' && streamType !== 'PDFRawStream') {
            stream = pdfDoc.context.lookup(stream);
        }
        const finalStreamType = stream?.constructor.name;
        if (!stream || (finalStreamType !== 'PDFStream' && finalStreamType !== 'PDFRawStream')) {
            continue;
        }

        const bytes = getRawDecompressedBytes(stream, pageNum, filename);
        if (bytes) {
            const text = uint8ArrayToBinaryString(bytes);
            fullText += text + '\n';
            hasContent = true;
        }
    }

    if (!hasContent) return;

    const invertedText = processText(fullText, filename);
    const { width, height } = page.getSize();
    const bgCmd = `q 0 0 0 rg 0 0 0 RG 0 0 0 sc 0 0 0 SC 0 0 ${width.toFixed(2)} ${height.toFixed(2)} re f Q\n1 1 1 rg 1 1 1 RG 1 1 1 sc 1 1 1 SC\n`;
    const finalText = bgCmd + invertedText;

    const finalBytes = binaryStringToUint8Array(finalText);
    const newStream = pdfDoc.context.flateStream(finalBytes);
    const newStreamRef = pdfDoc.context.register(newStream);

    page.node.set(PDFName.of('Contents'), newStreamRef);

    const resources = page.node.Resources();
    if (resources) {
        const xObjects = resources.get(PDFName.of('XObject'));
        if (xObjects && (xObjects instanceof PDFDict || (xObjects as any).keys)) {
            const xObjectsDict = xObjects as any;
            const xObjectKeys = Array.from(xObjectsDict.keys()) as any[];

            for (const key of xObjectKeys) {
                const xRef = xObjectsDict.get(key);
                const xObj = pdfDoc.context.lookup(xRef) as any;
                if (xObj && xObj.dict) {
                    const subtype = xObj.dict.get(PDFName.of('Subtype'));
                    if (subtype && subtype.toString() === '/Form') {
                        const xBytes = getRawDecompressedBytes(xObj, pageNum, filename);
                        if (xBytes) {
                            const xStr = uint8ArrayToBinaryString(xBytes);
                            const xInverted = processText(xStr, filename);
                            const xInvertedBytes = binaryStringToUint8Array(xInverted);

                            const newDict = xObj.dict.clone();
                            newDict.delete(PDFName.of('Filter'));
                            newDict.delete(PDFName.of('DecodeParms'));
                            newDict.set(PDFName.of('Length'), pdfDoc.context.obj(xInvertedBytes.length));

                            const newXStream = pdfDoc.context.flateStream(xInvertedBytes, newDict);
                            const newXRef = pdfDoc.context.register(newXStream);
                            xObjectsDict.set(key, newXRef);
                        }
                    } else if (subtype && subtype.toString() === '/Image') {
                        if (invertImages) {
                            setInvertedDecodeArray(xObj, pdfDoc.context);
                        }
                    }
                }
            }
        }
    }
};

// Helper: Process a single page PDF document (Smart Mode Logic)
const singlePageProcessing = async (
    pagePdfDoc: PDFDocument,
    isSmartMode: boolean,
    pageNumber: number,
    filename: string,
    invertImages: boolean = false
): Promise<PDFDocument> => {
    const pages = pagePdfDoc.getPages();
    if (pages.length > 0) {
        await invertSinglePageCore(pagePdfDoc, pages[0], pageNumber, filename, invertImages);
    }
    return pagePdfDoc;
};

// Helper: Rasterize and Invert PDF (Image Mode)
const rasterizeAndInvertPdf = async (uri: string, outputFilename: string, onProgress?: ProgressCallback): Promise<PDFConversionResult> => {
    const filename = outputFilename.replace('.pdf', '');
    try {
        console.log(`[RasterInvert][${filename}] ========== STARTING RASTER INVERSION (IMAGE MODE) ==========`);

        // 1. Generate Inverted Thumbnails
        console.log(`[RasterInvert] Generating inverted thumbnails...`);
        const thumbnails = await (PdfThumbnail.generateAllPages as any)(uri, 90, true);

        if (!thumbnails || thumbnails.length === 0) {
            throw new Error("Failed to generate thumbnails");
        }

        console.log(`[RasterInvert] Generated ${thumbnails.length} page images.`);

        // 2. Create New PDF
        const pdfDoc = await PDFDocument.create();

        for (let i = 0; i < thumbnails.length; i++) {
            if (onProgress) {
                onProgress(i + 1, thumbnails.length);
            }

            const thumb = thumbnails[i];
            const imgBytes = await FileSystem.readAsStringAsync(thumb.uri, { encoding: FileSystem.EncodingType.Base64 });

            // Allow event loop to breathe
            if (i % 3 === 0) await new Promise(resolve => setTimeout(resolve, 10));

            const img = await pdfDoc.embedJpg(imgBytes);
            const page = pdfDoc.addPage([img.width, img.height]);
            page.drawImage(img, {
                x: 0,
                y: 0,
                width: img.width,
                height: img.height,
            });

            // Clean up temp image file
            FileSystem.deleteAsync(thumb.uri, { idempotent: true }).catch(() => { });
        }

        console.log(`[RasterInvert] Saving rasterized PDF...`);
        const base64 = await pdfDoc.saveAsBase64();
        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;

        await FileSystem.writeAsStringAsync(finalUri, base64, {
            encoding: 'base64',
        });

        console.log(`[RasterInvert] ========== SUCCESS (Saved to: ${finalUri}) ==========`);
        return {
            success: true,
            uri: finalUri
        };

    } catch (error) {
        console.error(`[RasterInvert][${filename}] ========== FAILED ==========`);
        console.error(error);
        return {
            success: false,
            error: (error as Error).message || 'Rasterization failed',
            errorType: (error as any)?.message?.includes('OOM') ? 'memory' : 'unknown'
        };
    }
};

export const invertPdfColors = async (uri: string, outputFilename: string, useImageFallback: boolean = false, onProgress?: ProgressCallback): Promise<PDFConversionResult> => {
    // If Image Mode (Raster) is selected, use the new rasterization logic
    if (useImageFallback) {
        return rasterizeAndInvertPdf(uri, outputFilename, onProgress);
    }

    // For Standard Mode, we use the same robust logic as Smart Mode but WITH Image Inversion enabled.
    return invertPdfSmart(uri, outputFilename, onProgress, true);
};

export const invertPdfSmart = async (uri: string, outputFilename: string, onProgress?: ProgressCallback, invertImages: boolean = false): Promise<PDFConversionResult> => {
    const filename = outputFilename.replace('.pdf', ''); // For logging

    try {
        console.log(`[SmartInvert][${filename}] ========== STARTING PHYSICAL STREAM MUTATION ==========`);

        // Pre-check file size BEFORE loading file to prevent OutOfMemoryError
        const fileInfo = await FileSystem.getInfoAsync(uri);
        if (fileInfo.exists && fileInfo.size) {
            const fileSizeMB = fileInfo.size / 1024 / 1024;
            console.log(`[SmartInvert][${filename}] File size: ${fileSizeMB.toFixed(2)}MB`);

            if (fileInfo.size > MAX_FILE_SIZE) {
                console.log(`[SmartInvert][${filename}] File size exceeds limit`);
                return {
                    success: false,
                    error: 'FILE_SIZE_TOO_LARGE',
                    errorType: 'memory'
                };
            }
        }

        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });

        // Check file size before processing
        const pdfBytes = Uint8Array.from(atob(fileContent), c => c.charCodeAt(0));
        if (pdfBytes.length > MAX_FILE_SIZE) {
            console.log(`[SmartInvert][${filename}] File size (${(pdfBytes.length / 1024 / 1024).toFixed(2)}MB) exceeds limit (${MAX_FILE_SIZE / 1024 / 1024}MB)`);
            return {
                success: false,
                error: 'FILE_SIZE_TOO_LARGE',
                errorType: 'memory'
            };
        }

        let pdfDoc: PDFDocument;
        try {
            pdfDoc = await PDFDocument.load(fileContent);
        } catch (loadError) {
            console.error(`[SmartInvert][${filename}] Failed to load PDF:`, loadError);

            // Check if error message contains 'encrypted'
            const errorMsg = (loadError as Error).message || '';
            if (errorMsg.toLowerCase().includes('encrypt')) {
                console.log(`[SmartInvert][${filename}] Detected encryption error`);
                return {
                    success: false,
                    error: 'PDF_ENCRYPTED',
                    errorType: 'encrypted'
                };
            }

            return {
                success: false,
                error: 'Failed to load PDF - file may be corrupted',
                errorType: 'corrupted'
            };
        }

        // Check for encryption
        const isEncrypted = await checkEncryption(pdfDoc);
        if (isEncrypted) {
            console.log(`[SmartInvert][${filename}] PDF is encrypted or protected`);
            return {
                success: false,
                error: 'PDF_ENCRYPTED',
                errorType: 'encrypted'
            };
        }

        const pages = pdfDoc.getPages();
        console.log(`[SmartInvert][${filename}] PDF loaded. Total pages: ${pages.length}`);

        // Continue with standard in-memory processing for small files
        console.log(`[SmartInvert][${filename}] Using fast in-memory processing`);

        for (let i = 0; i < pages.length; i++) {
            try {
                if (onProgress) {
                    onProgress(i + 1, pages.length);
                }

                console.log(`[SmartInvert][${filename}] --- Processing Page ${i + 1}/${pages.length} ---`);
                await invertSinglePageCore(pdfDoc, pages[i], i + 1, filename, invertImages);
            } catch (pageError) {
                console.error(`[SmartInvert][${filename}] Error on page ${i + 1}/${pages.length}:`, pageError);
                console.error(`[SmartInvert][${filename}] Skipping page ${i + 1} and continuing...`);
                continue;
            } finally {
                if (i % 5 === 0) {
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
            }
        }

        console.log('[SmartInvert] Saving modified PDF...');
        const base64 = await pdfDoc.saveAsBase64();
        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;

        await FileSystem.writeAsStringAsync(finalUri, base64, {
            encoding: 'base64',
        });

        console.log(`[SmartInvert][${filename}] ========== SUCCESS (Saved to: ${finalUri}) ==========`);
        return {
            success: true,
            uri: finalUri
        };

    } catch (error) {
        console.error(`[SmartInvert][${filename}] ========== FAILED ==========`);
        console.error(`[SmartInvert][${filename}] Error:`, error);
        return {
            success: false,
            error: (error as Error).message || 'Unknown error',
            errorType: 'unknown'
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
        console.log('[UnlockPdf] Reading file...');
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        const pdfBytes = Uint8Array.from(atob(fileContent), c => c.charCodeAt(0));

        console.log('[UnlockPdf] Decrypting with password (supporting RC4, AES-128 V=4/R=4, AES-256)...');
        const decryptedBytes = await fullDecryptPDF(pdfBytes, password);
        const base64 = uint8ArrayToBase64(decryptedBytes);

        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        console.log('[UnlockPdf] Decryption successful! Saved to:', finalUri);
        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[UnlockPdf] Failed:', error);
        return {
            success: false,
            error: (error as Error).message || 'Failed to decrypt PDF. Incorrect password?',
            errorType: 'encrypted'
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
        console.log('[ProtectPdf] Reading file...');
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        const pdfBytes = Uint8Array.from(atob(fileContent), c => c.charCodeAt(0));

        console.log('[ProtectPdf] Encrypting with password...');
        const encryptedBytes = await encryptPDF(pdfBytes, password);
        const base64 = uint8ArrayToBase64(encryptedBytes);

        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        console.log('[ProtectPdf] Encryption successful! Saved to:', finalUri);
        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[ProtectPdf] Failed:', error);
        return {
            success: false,
            error: (error as Error).message || 'Failed to encrypt PDF',
            errorType: 'unknown'
        };
    }
};

/**
 * Merge multiple PDFs into one
 */
export const mergePdfs = async (
    uris: string[],
    outputFilename: string,
    onProgress?: ProgressCallback
): Promise<PDFConversionResult> => {
    try {
        if (!uris || uris.length < 2) {
            return { success: false, error: 'Please select at least 2 PDF files to merge.' };
        }

        console.log(`[MergePdfs] Merging ${uris.length} files...`);
        const mergedDoc = await PDFDocument.create();

        for (let i = 0; i < uris.length; i++) {
            if (onProgress) onProgress(i + 1, uris.length);

            const fileContent = await FileSystem.readAsStringAsync(uris[i], { encoding: 'base64' });
            const doc = await PDFDocument.load(fileContent);
            const copiedPages = await mergedDoc.copyPages(doc, doc.getPageIndices());
            copiedPages.forEach(page => mergedDoc.addPage(page));
        }

        const base64 = await mergedDoc.saveAsBase64();
        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        console.log('[MergePdfs] Merged successfully! Saved to:', finalUri);
        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[MergePdfs] Failed:', error);
        return {
            success: false,
            error: (error as Error).message || 'Failed to merge PDFs',
            errorType: 'unknown'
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
        if (!part.trim()) continue;
        if (part.includes('-')) {
            const [startStr, endStr] = part.split('-');
            const start = Math.max(1, parseInt(startStr, 10));
            const end = Math.min(totalPages, parseInt(endStr, 10));
            if (!isNaN(start) && !isNaN(end) && start <= end) {
                for (let p = start; p <= end; p++) {
                    indices.add(p - 1);
                }
            }
        } else {
            const page = parseInt(part, 10);
            if (!isNaN(page) && page >= 1 && page <= totalPages) {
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
        console.log('[SplitPdf] Extracting pages:', pageRange);
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        const sourceDoc = await PDFDocument.load(fileContent);
        const totalPages = sourceDoc.getPageCount();

        const selectedIndices = parsePageRanges(pageRange, totalPages);
        if (selectedIndices.length === 0) {
            return {
                success: false,
                error: `Invalid page range: "${pageRange}". Document has ${totalPages} page(s).`
            };
        }

        const newDoc = await PDFDocument.create();
        const copiedPages = await newDoc.copyPages(sourceDoc, selectedIndices);
        copiedPages.forEach(p => newDoc.addPage(p));

        const base64 = await newDoc.saveAsBase64();
        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        console.log(`[SplitPdf] Extracted ${selectedIndices.length} pages. Saved to:`, finalUri);
        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[SplitPdf] Failed:', error);
        return {
            success: false,
            error: (error as Error).message || 'Failed to extract pages from PDF',
            errorType: 'unknown'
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
        console.log('[RotatePdf] Rotating pages by', angle, 'degrees');
        const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
        const doc = await PDFDocument.load(fileContent);
        const pages = doc.getPages();

        pages.forEach(page => {
            const currentRotation = page.getRotation().angle;
            page.setRotation(degrees((currentRotation + angle) % 360));
        });

        const base64 = await doc.saveAsBase64();
        const safeFilename = outputFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const finalUri = FileSystem.documentDirectory + safeFilename;
        await FileSystem.writeAsStringAsync(finalUri, base64, { encoding: 'base64' });

        console.log('[RotatePdf] Rotated successfully. Saved to:', finalUri);
        return { success: true, uri: finalUri };
    } catch (error) {
        console.error('[RotatePdf] Failed:', error);
        return {
            success: false,
            error: (error as Error).message || 'Failed to rotate PDF',
            errorType: 'unknown'
        };
    }
};

// ==========================================
// PDF to Image Export
// ==========================================

export type ImageExportFormat = 'jpeg' | 'png' | 'webp';
export type ImageExportDpi = 100 | 150 | 200 | 300;

interface NativePdfPageRenderer {
    renderPage: (
        filePath: string,
        page: number,
        dpi: number,
        format: ImageExportFormat,
        quality: number
    ) => Promise<{ uri: string; width: number; height: number }>;
}

export type GeneratedImageItem = {
    pageNumber: number;
    uri: string;
    filename: string;
    mimeType: string;
    width: number;
    height: number;
    format: ImageExportFormat;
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

/**
 * Convert selected PDF pages to standalone image files (JPEG / PNG / WebP)
 * without color inversion.
 *
 * @param uri Source PDF URI
 * @param pageNumbers 1-indexed page numbers to convert
 * @param format Output image format ('jpeg' | 'png' | 'webp')
 * @param quality Quality percentage (10-100); ignored for lossless PNG
 * @param baseFilename Base prefix for output filenames
 * @param onProgress Optional progress callback (current, total)
 */
export const convertPdfToImages = async (
    uri: string,
    pageNumbers: number[],
    format: ImageExportFormat,
    quality: number,
    baseFilename: string,
    onProgress?: ProgressCallback,
    dpi: number = 200
): Promise<PDFToImagesResult> => {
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
                .replace(/[^a-zA-Z0-9_.-]/g, '_') || 'page';

        const outputDir = `${FileSystem.documentDirectory}pdf_images_${Date.now()}/`;
        await FileSystem.makeDirectoryAsync(outputDir, { intermediates: true });

        const sortedPages = Array.from(new Set(pageNumbers)).sort((a, b) => a - b);
        const images: GeneratedImageItem[] = [];

        console.log(
            `[PdfToImages] Converting ${sortedPages.length} page(s) to ${format.toUpperCase()} (quality: ${clampedQuality}%)`
        );

        for (let i = 0; i < sortedPages.length; i++) {
            const pageNum = sortedPages[i];
            if (onProgress) {
                onProgress(i + 1, sortedPages.length);
            }

            const filename = `${cleanBase}_p${pageNum}.${meta.ext}`;
            const finalUri = `${outputDir}${filename}`;

            let width = 0;
            let height = 0;

            const nativeRenderer = NativeModules.PdfPageRenderer as NativePdfPageRenderer | undefined;
            const clampedDpi = Math.min(600, Math.max(72, Math.round(dpi)));

            if (nativeRenderer?.renderPage) {
                // High-resolution direct native render at requested DPI and format (no double-JPEG loss)
                const rendered = await nativeRenderer.renderPage(
                    uri,
                    pageNum - 1,
                    clampedDpi,
                    format,
                    clampedQuality
                );
                width = rendered.width;
                height = rendered.height;
                await FileSystem.copyAsync({ from: rendered.uri, to: finalUri });
                FileSystem.deleteAsync(rendered.uri, { idempotent: true }).catch(() => {});
            } else {
                // Fallback when native high-DPI renderer is unavailable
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

            if (i % 3 === 0) {
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        }

        console.log(`[PdfToImages] Successfully generated ${images.length} image(s).`);
        return {
            success: true,
            images,
        };
    } catch (error) {
        console.error('[PdfToImages] Failed:', error);
        const msg = (error as Error).message || 'Failed to convert PDF pages to images';
        return {
            success: false,
            error: msg,
            errorType: msg.includes('OOM') ? 'memory' : 'unknown',
        };
    }
};
