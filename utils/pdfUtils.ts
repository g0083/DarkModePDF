import * as FileSystem from 'expo-file-system/legacy';
import * as pako from 'pako';
import {
    BlendMode,
    degrees,
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFName,
    PDFNumber,
    PDFRawStream,
    PDFRef,
    rgb,
} from 'pdf-lib';
import { fullDecryptPDF } from '../shared/customPdfDecrypt';
import { fullEncryptPDF } from '../shared/customPdfEncrypt';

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
const PROGRESS_THROTTLE_MS = 50;

// Helper: Yield back to UI thread without fixed delay overhead
const yieldToUi = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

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
        } catch {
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
    const chunks: string[] = [];
    for (let i = 0; i < u8Array.length; i += CHUNK_SIZE) {
        const chunk = u8Array.subarray(i, i + CHUNK_SIZE);
        chunks.push(String.fromCharCode.apply(null, chunk as unknown as number[]));
    }
    return chunks.join('');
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

// ==========================================
// PDF Content Stream Tokenizer & Color Inversion
// ==========================================

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));
const formatComp = (n: number): string => clamp01(n).toFixed(4);
const invertComp = (n: number): string => formatComp(1.0 - clamp01(n));

const invertCmykToRgb = (c: number, m: number, y: number, k: number): string => {
    const cc = clamp01(c);
    const mm = clamp01(m);
    const yy = clamp01(y);
    const kk = clamp01(k);
    const r = (1 - cc) * (1 - kk);
    const g = (1 - mm) * (1 - kk);
    const b = (1 - yy) * (1 - kk);
    return `${invertComp(r)} ${invertComp(g)} ${invertComp(b)}`;
};

const isPdfWhitespace = (code: number): boolean =>
    code === 0x00 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0c ||
    code === 0x0d ||
    code === 0x20;

const isPdfDelimiter = (code: number): boolean =>
    code === 0x28 || // (
    code === 0x29 || // )
    code === 0x3c || // <
    code === 0x3e || // >
    code === 0x5b || // [
    code === 0x5d || // ]
    code === 0x7b || // {
    code === 0x7d || // }
    code === 0x2f || // /
    code === 0x25;   // %

// Equivalent to /^[+-]?(?:\d+\.?\d*|\.\d+)$/ without allocating token substrings or running RegExp
const isPdfNumber = (text: string, start: number, end: number): boolean => {
    let p = start;
    const first = text.charCodeAt(p);
    if (first === 0x2b || first === 0x2d) {
        p++;
        if (p >= end) return false;
    }
    let hasDigits = false;
    let hasDot = false;
    while (p < end) {
        const c = text.charCodeAt(p);
        if (c >= 0x30 && c <= 0x39) {
            hasDigits = true;
        } else if (c === 0x2e && !hasDot) {
            hasDot = true;
        } else {
            return false;
        }
        p++;
    }
    return hasDigits;
};

type StreamEdit = {
    start: number;
    end: number;
    replacement: string;
};

/**
 * Tokenizer-based PDF content stream color inverter.
 * Preserves literal strings (...), hex strings <...>, comments %...,
 * and inline images (BI ... ID <binary> EI) byte-for-byte.
 */
export const invertContentStreamColors = (text: string): string => {
    const len = text.length;
    const opIsNumber: boolean[] = [];
    const opStarts: number[] = [];
    const opEnds: number[] = [];
    let opCount = 0;
    const edits: StreamEdit[] = [];

    let i = 0;
    let arrayDepth = 0;
    let dictDepth = 0;
    let inInlineImageHeader = false;

    const pushOperand = (isNum: boolean, start: number, end: number): void => {
        opIsNumber[opCount] = isNum;
        opStarts[opCount] = start;
        opEnds[opCount] = end;
        opCount++;
    };

    const hasTrailingNumbers = (count: number): boolean => {
        if (opCount < count) return false;
        for (let idx = opCount - count; idx < opCount; idx++) {
            if (!opIsNumber[idx]) return false;
        }
        return true;
    };

    const parseOperandNumber = (idx: number): number =>
        parseFloat(text.slice(opStarts[idx], opEnds[idx]));

    const applyScOperator = (opStr: string, isLowerSc: boolean, end: number): void => {
        // Count consecutive trailing numeric operands (skip if last operand is a Pattern name)
        let numCount = 0;
        for (let idx = opCount - 1; idx >= 0; idx--) {
            if (opIsNumber[idx]) {
                numCount++;
            } else {
                break;
            }
        }

        if (numCount === 1) {
            const idx0 = opCount - 1;
            edits.push({
                start: opStarts[idx0],
                end,
                replacement: `${invertComp(parseOperandNumber(idx0))} ${opStr}`,
            });
        } else if (numCount === 3) {
            const base = opCount - 3;
            edits.push({
                start: opStarts[base],
                end,
                replacement: `${invertComp(parseOperandNumber(base))} ${invertComp(parseOperandNumber(base + 1))} ${invertComp(parseOperandNumber(base + 2))} ${opStr}`,
            });
        } else if (numCount === 4) {
            const base = opCount - 4;
            const rgbOp = isLowerSc ? 'rg' : 'RG';
            edits.push({
                start: opStarts[base],
                end,
                replacement: `${invertCmykToRgb(parseOperandNumber(base), parseOperandNumber(base + 1), parseOperandNumber(base + 2), parseOperandNumber(base + 3))} ${rgbOp}`,
            });
        }
    };

    while (i < len) {
        const code = text.charCodeAt(i);

        // Skip PDF whitespace
        if (isPdfWhitespace(code)) {
            i++;
            continue;
        }

        // Skip PDF comments (% ... EOL)
        if (code === 0x25) {
            i++;
            while (i < len) {
                const c = text.charCodeAt(i);
                if (c === 0x0a || c === 0x0d) break;
                i++;
            }
            continue;
        }

        // Literal string (...) with backslash escapes and nested parentheses
        if (code === 0x28) {
            const start = i;
            i++;
            let depth = 1;
            while (i < len && depth > 0) {
                const c = text.charCodeAt(i);
                if (c === 0x5c) {
                    // Backslash escape: skip next char as well
                    i += 2;
                } else if (c === 0x28) {
                    depth++;
                    i++;
                } else if (c === 0x29) {
                    depth--;
                    i++;
                } else {
                    i++;
                }
            }
            if (arrayDepth === 0 && dictDepth === 0 && !inInlineImageHeader) {
                pushOperand(false, start, i);
            }
            continue;
        }

        // Hex string <...> or dictionary start <<
        if (code === 0x3c) {
            if (i + 1 < len && text.charCodeAt(i + 1) === 0x3c) {
                dictDepth++;
                i += 2;
            } else {
                const start = i;
                i++;
                while (i < len && text.charCodeAt(i) !== 0x3e) {
                    i++;
                }
                if (i < len) i++; // consume '>'
                if (arrayDepth === 0 && dictDepth === 0 && !inInlineImageHeader) {
                    pushOperand(false, start, i);
                }
            }
            continue;
        }

        // Dictionary end >> or stray >
        if (code === 0x3e) {
            if (i + 1 < len && text.charCodeAt(i + 1) === 0x3e) {
                dictDepth = Math.max(0, dictDepth - 1);
                i += 2;
                if (arrayDepth === 0 && dictDepth === 0 && !inInlineImageHeader) {
                    pushOperand(false, i - 2, i);
                }
            } else {
                i++;
            }
            continue;
        }

        // Array delimiters [ and ]
        if (code === 0x5b) {
            arrayDepth++;
            i++;
            continue;
        }
        if (code === 0x5d) {
            arrayDepth = Math.max(0, arrayDepth - 1);
            i++;
            if (arrayDepth === 0 && dictDepth === 0 && !inInlineImageHeader) {
                pushOperand(false, i - 1, i);
            }
            continue;
        }

        // Stray delimiters { } )
        if (code === 0x7b || code === 0x7d || code === 0x29) {
            i++;
            continue;
        }

        // Name object /...
        if (code === 0x2f) {
            const start = i;
            i++;
            while (i < len) {
                const c = text.charCodeAt(i);
                if (isPdfWhitespace(c) || isPdfDelimiter(c)) break;
                i++;
            }
            if (arrayDepth === 0 && dictDepth === 0 && !inInlineImageHeader) {
                pushOperand(false, start, i);
            }
            continue;
        }

        // Regular token (number or operator/keyword)
        const start = i;
        while (i < len) {
            const c = text.charCodeAt(i);
            if (isPdfWhitespace(c) || isPdfDelimiter(c)) break;
            i++;
        }
        const end = i;
        const tokenLen = end - start;

        // Inside inline image dictionary (between BI and ID)
        if (inInlineImageHeader) {
            if (tokenLen === 2 && code === 0x49 && text.charCodeAt(start + 1) === 0x44) {
                inInlineImageHeader = false;
                // Skip the single mandatory whitespace after ID (or CRLF)
                if (
                    i < len &&
                    text.charCodeAt(i) === 0x0d &&
                    i + 1 < len &&
                    text.charCodeAt(i + 1) === 0x0a
                ) {
                    i += 2;
                } else if (i < len && isPdfWhitespace(text.charCodeAt(i))) {
                    i += 1;
                }

                // Scan binary data until matching EI preceded by whitespace and followed by whitespace/delimiter/EOF
                let foundEi = -1;
                for (let p = i; p + 1 < len; p++) {
                    if (
                        text.charCodeAt(p) === 0x45 && // 'E'
                        text.charCodeAt(p + 1) === 0x49 && // 'I'
                        p > 0 &&
                        isPdfWhitespace(text.charCodeAt(p - 1)) &&
                        (p + 2 >= len ||
                            isPdfWhitespace(text.charCodeAt(p + 2)) ||
                            isPdfDelimiter(text.charCodeAt(p + 2)))
                    ) {
                        foundEi = p;
                        break;
                    }
                }
                i = foundEi !== -1 ? foundEi + 2 : len;
                opCount = 0;
            }
            continue;
        }

        // Ignore tokens nested inside arrays or dictionaries
        if (arrayDepth > 0 || dictDepth > 0) {
            continue;
        }

        // Fast numeric operand check by leading character code
        if (
            (code >= 0x30 && code <= 0x39) ||
            code === 0x2e ||
            code === 0x2b ||
            code === 0x2d
        ) {
            if (isPdfNumber(text, start, end)) {
                pushOperand(true, start, end);
                continue;
            }
        }

        // Fast boolean / null literal operand check
        if (tokenLen === 4) {
            if (
                (code === 0x74 && // true
                    text.charCodeAt(start + 1) === 0x72 &&
                    text.charCodeAt(start + 2) === 0x75 &&
                    text.charCodeAt(start + 3) === 0x65) ||
                (code === 0x6e && // null
                    text.charCodeAt(start + 1) === 0x75 &&
                    text.charCodeAt(start + 2) === 0x6c &&
                    text.charCodeAt(start + 3) === 0x6c)
            ) {
                pushOperand(false, start, end);
                continue;
            }
        } else if (
            tokenLen === 5 &&
            code === 0x66 && // false
            text.charCodeAt(start + 1) === 0x61 &&
            text.charCodeAt(start + 2) === 0x6c &&
            text.charCodeAt(start + 3) === 0x73 &&
            text.charCodeAt(start + 4) === 0x65
        ) {
            pushOperand(false, start, end);
            continue;
        }

        // Fast operator dispatch for lengths 1..3 (BI and color operators)
        if (tokenLen === 1) {
            if (code === 0x67 || code === 0x47) {
                // g / G
                if (hasTrailingNumbers(1)) {
                    const idx0 = opCount - 1;
                    edits.push({
                        start: opStarts[idx0],
                        end,
                        replacement: `${invertComp(parseOperandNumber(idx0))} ${code === 0x67 ? 'g' : 'G'}`,
                    });
                }
            } else if (code === 0x6b || code === 0x4b) {
                // k / K
                if (hasTrailingNumbers(4)) {
                    const base = opCount - 4;
                    const rgbOp = code === 0x6b ? 'rg' : 'RG';
                    edits.push({
                        start: opStarts[base],
                        end,
                        replacement: `${invertCmykToRgb(
                            parseOperandNumber(base),
                            parseOperandNumber(base + 1),
                            parseOperandNumber(base + 2),
                            parseOperandNumber(base + 3)
                        )} ${rgbOp}`,
                    });
                }
            }
        } else if (tokenLen === 2) {
            const c1 = text.charCodeAt(start + 1);
            if (code === 0x42 && c1 === 0x49) {
                // BI (Begin Inline Image)
                inInlineImageHeader = true;
                opCount = 0;
                continue;
            } else if ((code === 0x72 && c1 === 0x67) || (code === 0x52 && c1 === 0x47)) {
                // rg / RG
                if (hasTrailingNumbers(3)) {
                    const base = opCount - 3;
                    const opStr = code === 0x72 ? 'rg' : 'RG';
                    edits.push({
                        start: opStarts[base],
                        end,
                        replacement: `${invertComp(parseOperandNumber(base))} ${invertComp(parseOperandNumber(base + 1))} ${invertComp(parseOperandNumber(base + 2))} ${opStr}`,
                    });
                }
            } else if (code === 0x73 && c1 === 0x63) {
                // sc
                applyScOperator('sc', true, end);
            } else if (code === 0x53 && c1 === 0x43) {
                // SC
                applyScOperator('SC', false, end);
            }
        } else if (tokenLen === 3) {
            const c1 = text.charCodeAt(start + 1);
            const c2 = text.charCodeAt(start + 2);
            if (code === 0x73 && c1 === 0x63 && c2 === 0x6e) {
                // scn
                applyScOperator('scn', true, end);
            } else if (code === 0x53 && c1 === 0x43 && c2 === 0x4e) {
                // SCN
                applyScOperator('SCN', false, end);
            }
        }

        // Clear operand stack after every operator
        opCount = 0;
    }

    if (edits.length === 0) {
        return text;
    }

    const parts: string[] = [];
    let lastPos = 0;
    for (const edit of edits) {
        if (edit.start > lastPos) {
            parts.push(text.slice(lastPos, edit.start));
        }
        parts.push(edit.replacement);
        lastPos = edit.end;
    }
    if (lastPos < len) {
        parts.push(text.slice(lastPos));
    }
    return parts.join('');
};

// Helper: Decompress stream safely (only uncompressed or single /FlateDecode)
const getRawDecompressedBytes = (stream: any, context: any): Uint8Array | null => {
    try {
        if (!stream || !stream.dict) return null;
        const bytes: Uint8Array | undefined = stream.getContents();
        if (!bytes || bytes.length === 0) return null;

        const rawFilter = stream.dict.get(PDFName.of('Filter'));
        const filter = rawFilter ? context.lookup(rawFilter) : undefined;

        if (!filter) {
            return bytes;
        }

        if (filter instanceof PDFName) {
            if (filter.toString() === '/FlateDecode') {
                try {
                    return pako.inflate(bytes);
                } catch {
                    return null;
                }
            }
            return null;
        }

        if (filter instanceof PDFArray) {
            const filterArr = filter.asArray();
            if (filterArr.length === 0) {
                return bytes;
            }
            if (filterArr.length === 1) {
                const firstFilter = context.lookup(filterArr[0]);
                if (firstFilter && firstFilter.toString() === '/FlateDecode') {
                    try {
                        return pako.inflate(bytes);
                    } catch {
                        return null;
                    }
                }
            }
            return null;
        }

        return null;
    } catch {
        return null;
    }
};

// Helper: Invert Decode Array for an Image XObject safely
const setInvertedDecodeArray = (imageStream: any, context: any) => {
    try {
        const dict = imageStream.dict;

        // Skip ImageMask true (stencil masks should not have Decode inverted)
        const imageMaskRaw = dict.get(PDFName.of('ImageMask'));
        const imageMask = imageMaskRaw ? context.lookup(imageMaskRaw) : undefined;
        if (imageMask && imageMask.toString() === 'true') {
            return;
        }

        const csRaw = dict.get(PDFName.of('ColorSpace'));
        const cs = csRaw ? context.lookup(csRaw) : undefined;

        // Skip Indexed color spaces (inverting palette indices corrupts image colors)
        if (cs instanceof PDFName && cs.toString() === '/Indexed') {
            return;
        }
        if (cs instanceof PDFArray) {
            const csArr = cs.asArray();
            const firstEl = csArr.length > 0 ? context.lookup(csArr[0]) : undefined;
            if (firstEl && firstEl.toString() === '/Indexed') {
                return;
            }
        }

        const decodeRaw = dict.get(PDFName.of('Decode'));
        const decode = decodeRaw ? context.lookup(decodeRaw) : undefined;
        const newDecodeArray: number[] = [];

        if (decode instanceof PDFArray) {
            const decodeArr = decode.asArray();
            for (let k = 0; k + 1 < decodeArr.length; k += 2) {
                const minObj = context.lookup(decodeArr[k]);
                const maxObj = context.lookup(decodeArr[k + 1]);
                const min = minObj instanceof PDFNumber ? minObj.asNumber() : 0;
                const max = maxObj instanceof PDFNumber ? maxObj.asNumber() : 1;
                newDecodeArray.push(max, min);
            }
        } else {
            let numComponents = 3;
            if (cs instanceof PDFName) {
                const csName = cs.toString();
                if (csName === '/DeviceGray' || csName === '/CalGray') {
                    numComponents = 1;
                } else if (csName === '/DeviceCMYK') {
                    numComponents = 4;
                } else if (csName === '/DeviceRGB' || csName === '/CalRGB') {
                    numComponents = 3;
                }
            } else if (cs instanceof PDFArray) {
                const csArr = cs.asArray();
                const csType = csArr.length > 0 ? context.lookup(csArr[0])?.toString() : undefined;
                if (csType === '/ICCBased' && csArr.length >= 2) {
                    const iccStream = context.lookup(csArr[1]) as any;
                    const nRaw = iccStream?.dict?.get(PDFName.of('N'));
                    const nObj = nRaw ? context.lookup(nRaw) : undefined;
                    if (nObj instanceof PDFNumber) {
                        const nVal = nObj.asNumber();
                        if (nVal === 1 || nVal === 3 || nVal === 4) {
                            numComponents = nVal;
                        } else {
                            return;
                        }
                    } else {
                        return;
                    }
                } else if (csType === '/CalGray' || csType === '/Separation' || csType === '/DeviceGray') {
                    numComponents = 1;
                } else if (csType === '/DeviceCMYK') {
                    numComponents = 4;
                } else if (csType === '/CalRGB' || csType === '/Lab' || csType === '/DeviceRGB') {
                    numComponents = 3;
                }
            }

            for (let k = 0; k < numComponents; k++) {
                newDecodeArray.push(1, 0);
            }
        }

        if (newDecodeArray.length > 0) {
            dict.set(PDFName.of('Decode'), context.obj(newDecodeArray));
        }
    } catch (e) {
        console.warn('[ImageInvert] Failed to set inverted decode array:', e);
    }
};

// Recursively process XObjects in a Resources dictionary with document-wide deduplication
const processResourcesXObjects = (
    pdfDoc: PDFDocument,
    resourcesObj: any,
    invertImages: boolean,
    visitedXObjects: Set<string>
): void => {
    const resources = resourcesObj instanceof PDFRef ? pdfDoc.context.lookup(resourcesObj) : resourcesObj;
    if (!resources || !(resources instanceof PDFDict)) return;

    const xObjectsRaw = resources.get(PDFName.of('XObject'));
    const xObjects = xObjectsRaw instanceof PDFRef ? pdfDoc.context.lookup(xObjectsRaw) : xObjectsRaw;
    if (!xObjects || !(xObjects instanceof PDFDict)) return;

    const xObjectKeys = Array.from(xObjects.keys());
    for (const key of xObjectKeys) {
        const xRef = xObjects.get(key);
        if (!xRef) continue;

        const refKey = xRef instanceof PDFRef ? xRef.toString() : null;
        if (refKey && visitedXObjects.has(refKey)) {
            continue;
        }

        const xObj = (xRef instanceof PDFRef ? pdfDoc.context.lookup(xRef) : xRef) as any;
        if (!xObj || !xObj.dict) continue;

        // Mark as visited before recursing to avoid double inversion and circular loops
        if (refKey) {
            visitedXObjects.add(refKey);
        }

        const subtypeRaw = xObj.dict.get(PDFName.of('Subtype'));
        const subtype = subtypeRaw instanceof PDFRef ? pdfDoc.context.lookup(subtypeRaw) : subtypeRaw;
        const subtypeStr = subtype?.toString();

        if (subtypeStr === '/Form') {
            const formResources = xObj.dict.get(PDFName.of('Resources'));
            if (formResources) {
                processResourcesXObjects(pdfDoc, formResources, invertImages, visitedXObjects);
            }

            const xBytes = getRawDecompressedBytes(xObj, pdfDoc.context);
            if (xBytes) {
                const xStr = uint8ArrayToBinaryString(xBytes);
                const xInverted = invertContentStreamColors(xStr);
                // Skip re-encoding, recompression, and stream rebuild when no colors changed
                if (xInverted !== xStr) {
                    const xInvertedBytes = binaryStringToUint8Array(xInverted);
                    const compressedBytes = pako.deflate(xInvertedBytes, { level: 1 });
                    const newDict = xObj.dict.clone();
                    newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
                    newDict.delete(PDFName.of('DecodeParms'));
                    newDict.set(PDFName.of('Length'), pdfDoc.context.obj(compressedBytes.length));

                    const newXStream = PDFRawStream.of(newDict, compressedBytes);
                    if (xRef instanceof PDFRef) {
                        pdfDoc.context.assign(xRef, newXStream);
                    } else {
                        const newXRef = pdfDoc.context.register(newXStream);
                        xObjects.set(key, newXRef);
                    }
                }
            }
        } else if (subtypeStr === '/Image') {
            if (invertImages) {
                setInvertedDecodeArray(xObj, pdfDoc.context);
            }
        }
    }
};

// Core logic: Invert single page
const invertSinglePageCore = async (
    pdfDoc: PDFDocument,
    page: any,
    invertImages: boolean = false,
    visitedXObjects: Set<string> = new Set<string>()
): Promise<void> => {
    const contentsRef = page.node.get(PDFName.of('Contents'));
    if (contentsRef) {
        const contents = pdfDoc.context.lookup(contentsRef);
        if (contents) {
            let streams: any[] = [];
            const contentsType = contents.constructor.name;
            if (contentsType === 'PDFStream' || contentsType === 'PDFRawStream') {
                streams = [contents];
            } else if (contentsType === 'PDFArray') {
                streams = (contents as any).asArray();
            }

            const chunks: string[] = [];
            let hasContent = false;
            let hasUnsupportedStream = false;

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

                const rawContents: Uint8Array | undefined = stream.getContents?.();
                if (!rawContents || rawContents.length === 0) {
                    continue;
                }

                const bytes = getRawDecompressedBytes(stream, pdfDoc.context);
                if (!bytes) {
                    // Unsupported filter or failed decompression: skip mutating page contents to prevent corruption
                    hasUnsupportedStream = true;
                    break;
                }

                const text = uint8ArrayToBinaryString(bytes);
                chunks.push(text);
                hasContent = true;
            }

            if (hasContent && !hasUnsupportedStream) {
                const fullText = chunks.join('\n');
                const invertedText = invertContentStreamColors(fullText);
                const box = page.getCropBox() || page.getMediaBox();
                const { x, y, width, height } = box;
                const bgCmd = `q 0 0 0 rg ${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f Q\n1 1 1 rg 1 1 1 RG\n`;
                const finalText = bgCmd + invertedText;

                const finalBytes = binaryStringToUint8Array(finalText);
                const compressedBytes = pako.deflate(finalBytes, { level: 1 });
                const streamDict = pdfDoc.context.obj({
                    Filter: PDFName.of('FlateDecode'),
                    Length: compressedBytes.length,
                });
                const newStream = PDFRawStream.of(streamDict, compressedBytes);
                const newStreamRef = pdfDoc.context.register(newStream);

                page.node.set(PDFName.of('Contents'), newStreamRef);
            }
        }
    }

    const resources = page.node.Resources();
    if (resources) {
        processResourcesXObjects(pdfDoc, resources, invertImages, visitedXObjects);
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

            console.log(`[RasterInvert] Rendering ${pageCount} page(s) at 150 DPI with native session inversion...`);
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
                        150,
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
                        const page = pdfDoc.addPage([img.width, img.height]);
                        page.drawImage(img, {
                            x: 0,
                            y: 0,
                            width: img.width,
                            height: img.height,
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

            console.log(`[RasterInvert] Rendering ${pageCount} page(s) at 150 DPI with native inversion...`);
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

                const rendered = await nativeRenderer.renderPage(uri, i, 150, 'jpeg', 88, true);
                try {
                    const imgBytes = await FileSystem.readAsStringAsync(rendered.uri, {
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
                } finally {
                    FileSystem.deleteAsync(rendered.uri, { idempotent: true }).catch(() => {});
                }
            }
        } else {
            // Safe fallback when native PdfPageRenderer module is unavailable
            console.log('[RasterInvert] Native renderer unavailable; falling back to PdfThumbnail with Difference blend inversion...');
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

        console.log('[RasterInvert] Saving rasterized PDF...');
        const base64 = await pdfDoc.saveAsBase64({ useObjectStreams: false });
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
    // If Image Mode (Raster) is selected, use the rasterization logic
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

        // Estimate byte size from Base64 length without allocating a full Uint8Array copy
        const padding = fileContent.endsWith('==') ? 2 : fileContent.endsWith('=') ? 1 : 0;
        const estimatedBytes = Math.floor((fileContent.length * 3) / 4) - padding;
        if (estimatedBytes > MAX_FILE_SIZE) {
            console.log(`[SmartInvert][${filename}] File size (${(estimatedBytes / 1024 / 1024).toFixed(2)}MB) exceeds limit (${MAX_FILE_SIZE / 1024 / 1024}MB)`);
            return {
                success: false,
                error: 'FILE_SIZE_TOO_LARGE',
                errorType: 'memory'
            };
        }

        let pdfDoc: PDFDocument;
        try {
            pdfDoc = await PDFDocument.load(fileContent, { updateMetadata: false });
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

        // Document-wide visited XObject set to prevent double-inversion of shared XObjects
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

                await invertSinglePageCore(pdfDoc, pages[i], invertImages, visitedXObjects);
            } catch (pageError) {
                console.error(`[SmartInvert][${filename}] Error on page ${i + 1}/${pages.length}:`, pageError);
                console.error(`[SmartInvert][${filename}] Skipping page ${i + 1} and continuing...`);
                continue;
            }
        }

        console.log(`[SmartInvert][${filename}] Processed ${pages.length} page(s). Saving modified PDF...`);
        const base64 = await pdfDoc.saveAsBase64({ useObjectStreams: false });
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
        const encryptedBytes = await fullEncryptPDF(pdfBytes, password);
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
    onProgress?: ProgressCallback,
    perFilePages?: (number[] | undefined)[]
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
            const doc = await PDFDocument.load(fileContent, { updateMetadata: false });
            const total = doc.getPageCount();
            const requested = perFilePages?.[i];
            const indices =
                requested && requested.length > 0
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
        const sourceDoc = await PDFDocument.load(fileContent, { updateMetadata: false });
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

        const base64 = await newDoc.saveAsBase64({ useObjectStreams: false });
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
        const doc = await PDFDocument.load(fileContent, { updateMetadata: false });
        const pages = doc.getPages();

        pages.forEach(page => {
            const currentRotation = page.getRotation().angle;
            page.setRotation(degrees((currentRotation + angle) % 360));
        });

        const base64 = await doc.saveAsBase64({ useObjectStreams: false });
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
    getPageCount?: (filePath: string) => Promise<number>;
    renderPage: (
        filePath: string,
        page: number,
        dpi: number,
        format: ImageExportFormat,
        quality: number,
        invert: boolean
    ) => Promise<{ uri: string; width: number; height: number }>;
    openDocument?: (filePath: string) => Promise<{ docId: string; pageCount: number }>;
    renderDocumentPage?: (
        docId: string,
        page: number,
        dpi: number,
        format: ImageExportFormat,
        quality: number,
        invert: boolean,
        outputPath?: string | null
    ) => Promise<{ uri: string; width: number; height: number }>;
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
        const nativeRenderer = NativeModules.PdfPageRenderer as NativePdfPageRenderer | undefined;
        const clampedDpi = Math.min(600, Math.max(72, Math.round(dpi)));
        const useSessionApi = Boolean(
            nativeRenderer?.openDocument &&
            nativeRenderer?.renderDocumentPage &&
            nativeRenderer?.closeDocument
        );

        console.log(
            `[PdfToImages] Converting ${sortedPages.length} page(s) to ${format.toUpperCase()} (quality: ${clampedQuality}%)`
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
                    // Direct session render straight to destination path (no PdfRenderer reopen, no copy/delete)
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
                    // High-resolution direct native render at requested DPI and format (no double-JPEG loss)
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
            }
        } finally {
            if (sessionDocId && nativeRenderer?.closeDocument) {
                await nativeRenderer.closeDocument(sessionDocId).catch(() => {});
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
