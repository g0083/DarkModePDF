/* eslint-disable @typescript-eslint/no-explicit-any */
import * as pako from 'pako';
import {
    degrees,
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFName,
    PDFNumber,
    PDFRawStream,
    PDFRef,
} from 'pdf-lib';

export type CoreProgressCallback = (current: number, total: number) => void;
export type ColorSpaceKind = 'gray' | 'rgb' | 'cmyk' | 'other';

/**
 * Fast zero-copy Uint8Array -> Latin-1 binary string conversion.
 */
export const uint8ArrayToBinaryString = (u8: Uint8Array): string => {
    const CHUNK_SIZE = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < u8.length; i += CHUNK_SIZE) {
        const sub = u8.subarray(i, Math.min(i + CHUNK_SIZE, u8.length));
        chunks.push(String.fromCharCode.apply(null, sub as unknown as number[]));
    }
    return chunks.join('');
};

export const binaryStringToUint8Array = (str: string): Uint8Array => {
    const len = str.length;
    const buf = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        buf[i] = str.charCodeAt(i) & 0xff;
    }
    return buf;
};

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const invertNum = (n: number) => clamp01(1.0 - n).toFixed(4);

const cmykToInvertedRgb = (c: number, m: number, y: number, k: number): [string, string, string] => {
    const cc = clamp01(c);
    const mm = clamp01(m);
    const yy = clamp01(y);
    const kk = clamp01(k);
    const r = (1 - cc) * (1 - kk);
    const g = (1 - mm) * (1 - kk);
    const b = (1 - yy) * (1 - kk);
    return [invertNum(r), invertNum(g), invertNum(b)];
};

const cmykToInvertedCmyk = (
    c: number,
    m: number,
    y: number,
    k: number
): [string, string, string, string] => {
    const cc = clamp01(c);
    const mm = clamp01(m);
    const yy = clamp01(y);
    const kk = clamp01(k);
    const rInv = clamp01(1 - (1 - cc) * (1 - kk));
    const gInv = clamp01(1 - (1 - mm) * (1 - kk));
    const bInv = clamp01(1 - (1 - yy) * (1 - kk));
    const kOut = 1 - Math.max(rInv, gInv, bInv);
    if (kOut >= 0.9999) {
        return ['0.0000', '0.0000', '0.0000', '1.0000'];
    }
    const denom = 1 - kOut;
    const cOut = clamp01((1 - rInv - kOut) / denom);
    const mOut = clamp01((1 - gInv - kOut) / denom);
    const yOut = clamp01((1 - bInv - kOut) / denom);
    return [cOut.toFixed(4), mOut.toFixed(4), yOut.toFixed(4), clamp01(kOut).toFixed(4)];
};

const classifyColorSpaceObject = (csRaw: any, context: any): ColorSpaceKind => {
    const csObj = csRaw ? context.lookup(csRaw) : null;
    if (!csObj) return 'other';

    if (csObj instanceof PDFArray) {
        const firstRaw = csObj.get(0);
        const first = firstRaw ? context.lookup(firstRaw) : null;
        const csType = first?.toString?.() ?? '';
        if (csType === '/CalGray') return 'gray';
        if (csType === '/CalRGB') return 'rgb';
        if (csType === '/ICCBased') {
            const profile = context.lookup(csObj.get(1)) as any;
            const nRaw = profile?.dict?.get(PDFName.of('N'));
            const nObj = nRaw ? context.lookup(nRaw) : null;
            const n = nObj instanceof PDFNumber ? nObj.asNumber() : nObj?.asNumber?.();
            if (n === 1) return 'gray';
            if (n === 3) return 'rgb';
            if (n === 4) return 'cmyk';
            return 'other';
        }
        return 'other';
    }

    const csName = csObj.toString?.() ?? '';
    if (csName === '/DeviceGray' || csName === '/CalGray') return 'gray';
    if (csName === '/DeviceRGB' || csName === '/CalRGB') return 'rgb';
    if (csName === '/DeviceCMYK') return 'cmyk';
    return 'other';
};

export const extractResourceColorSpaces = (
    resources: PDFDict | undefined,
    context: any
): Map<string, ColorSpaceKind> => {
    const map = new Map<string, ColorSpaceKind>();
    if (!resources) return map;
    const csDictRaw = resources.get(PDFName.of('ColorSpace'));
    const csDict = csDictRaw ? context.lookup(csDictRaw) : null;
    if (!(csDict instanceof PDFDict)) return map;

    for (const key of csDict.keys()) {
        const name = key.toString();
        map.set(name, classifyColorSpaceObject(csDict.get(key), context));
    }
    return map;
};

const resolveNamedColorSpace = (
    name: string,
    resourceMap?: Map<string, ColorSpaceKind>
): ColorSpaceKind => {
    if (name === '/DeviceGray' || name === '/CalGray') return 'gray';
    if (name === '/DeviceRGB' || name === '/CalRGB') return 'rgb';
    if (name === '/DeviceCMYK') return 'cmyk';
    if (
        name === '/Indexed' ||
        name === '/Separation' ||
        name === '/DeviceN' ||
        name === '/Lab' ||
        name === '/Pattern'
    ) {
        return 'other';
    }
    return resourceMap?.get(name) ?? 'other';
};

/**
 * Tokenizer-based PDF content stream color inverter.
 * Shared between Mobile (React Native) and Web/PWA.
 */
export const invertContentStreamColors = (
    text: string,
    resourceColorSpaces?: Map<string, ColorSpaceKind>
): { text: string; changed: boolean } => {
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
    let lastName = '';
    let inInlineImageHeader = false;

    // Graphics state stack tracking active fill/stroke color spaces
    let fillCS: ColorSpaceKind = 'gray';
    let strokeCS: ColorSpaceKind = 'gray';
    const gsStack: Array<{ fillCS: ColorSpaceKind; strokeCS: ColorSpaceKind }> = [];

    const isWhitespace = (c: number) =>
        c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 0;
    const isDelimiter = (c: number) =>
        c === 40 ||
        c === 41 ||
        c === 60 ||
        c === 62 ||
        c === 91 ||
        c === 93 ||
        c === 123 ||
        c === 125 ||
        c === 47 ||
        c === 37;

    const findInlineImageEnd = (startIdx: number): number => {
        // After 'ID', PDF spec allows a single whitespace byte (or CRLF) before binary payload.
        let pos = startIdx;
        if (pos < len) {
            if (text.charCodeAt(pos) === 13 && pos + 1 < len && text.charCodeAt(pos + 1) === 10) {
                pos += 2;
            } else if (isWhitespace(text.charCodeAt(pos))) {
                pos += 1;
            }
        }

        let searchFrom = pos;
        while (searchFrom < len) {
            const candidate = text.indexOf('EI', searchFrom);
            if (candidate === -1) return len;

            const prevOk = candidate === pos || isWhitespace(text.charCodeAt(candidate - 1));
            const afterIdx = candidate + 2;
            const nextOk =
                afterIdx >= len ||
                isWhitespace(text.charCodeAt(afterIdx)) ||
                isDelimiter(text.charCodeAt(afterIdx));

            if (prevOk && nextOk) {
                // Verify the next few non-whitespace characters look like ASCII PDF syntax, not raw binary
                let probe = afterIdx;
                while (probe < len && isWhitespace(text.charCodeAt(probe))) probe++;
                let looksAscii = true;
                const checkEnd = Math.min(len, probe + 6);
                for (let k = probe; k < checkEnd; k++) {
                    const ch = text.charCodeAt(k);
                    if (ch > 126 || (ch < 32 && !isWhitespace(ch))) {
                        looksAscii = false;
                        break;
                    }
                }
                if (looksAscii) {
                    return afterIdx;
                }
            }
            searchFrom = candidate + 2;
        }
        return len;
    };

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
            const nameStart = i;
            i++;
            while (
                i < len &&
                !isWhitespace(text.charCodeAt(i)) &&
                !isDelimiter(text.charCodeAt(i))
            ) {
                i++;
            }
            lastName = text.slice(nameStart, i);
            continue;
        }

        const start = i;
        while (i < len && !isWhitespace(text.charCodeAt(i)) && !isDelimiter(text.charCodeAt(i))) {
            i++;
        }
        const tok = text.slice(start, i);

        // Inline image state machine
        if (tok === 'BI') {
            inInlineImageHeader = true;
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if (tok === 'ID' && inInlineImageHeader) {
            inInlineImageHeader = false;
            numStack.length = 0;
            lastName = '';
            i = findInlineImageEnd(i);
            continue;
        }

        if (inInlineImageHeader) {
            numStack.length = 0;
            continue;
        }

        const first = tok.charCodeAt(0);
        const maybeNum =
            (first >= 48 && first <= 57) || first === 46 || first === 45 || first === 43;
        if (maybeNum) {
            const parsed = Number(tok);
            if (!Number.isNaN(parsed)) {
                numStack.push({ start, end: i, val: parsed });
                if (numStack.length > 8) numStack.shift();
                continue;
            }
        }

        if (tok === 'q') {
            gsStack.push({ fillCS, strokeCS });
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if (tok === 'Q') {
            const prev = gsStack.pop();
            if (prev) {
                fillCS = prev.fillCS;
                strokeCS = prev.strokeCS;
            }
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if (tok === 'cs') {
            fillCS = resolveNamedColorSpace(lastName, resourceColorSpaces);
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if (tok === 'CS') {
            strokeCS = resolveNamedColorSpace(lastName, resourceColorSpaces);
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if ((tok === 'rg' || tok === 'RG') && numStack.length >= 3) {
            const b = numStack[numStack.length - 1];
            const g = numStack[numStack.length - 2];
            const r = numStack[numStack.length - 3];
            if (tok === 'rg') fillCS = 'rgb';
            else strokeCS = 'rgb';
            out.push(
                text.slice(lastEmit, r.start),
                `${invertNum(r.val)} ${invertNum(g.val)} ${invertNum(b.val)} ${tok}`
            );
            lastEmit = i;
            changed = true;
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if ((tok === 'g' || tok === 'G') && numStack.length >= 1) {
            const v = numStack[numStack.length - 1];
            if (tok === 'g') fillCS = 'gray';
            else strokeCS = 'gray';
            out.push(text.slice(lastEmit, v.start), `${invertNum(v.val)} ${tok}`);
            lastEmit = i;
            changed = true;
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if ((tok === 'k' || tok === 'K') && numStack.length >= 4) {
            const k = numStack[numStack.length - 1];
            const y = numStack[numStack.length - 2];
            const m = numStack[numStack.length - 3];
            const cy = numStack[numStack.length - 4];
            const [ir, ig, ib] = cmykToInvertedRgb(cy.val, m.val, y.val, k.val);
            const rgbOp = tok === 'k' ? 'rg' : 'RG';
            if (tok === 'k') fillCS = 'rgb';
            else strokeCS = 'rgb';
            out.push(text.slice(lastEmit, cy.start), `${ir} ${ig} ${ib} ${rgbOp}`);
            lastEmit = i;
            changed = true;
            numStack.length = 0;
            lastName = '';
            continue;
        }

        if (tok === 'sc' || tok === 'SC' || tok === 'scn' || tok === 'SCN') {
            const activeCS = tok === 'sc' || tok === 'scn' ? fillCS : strokeCS;
            if (activeCS === 'gray' && numStack.length === 1) {
                const v = numStack[0];
                out.push(text.slice(lastEmit, v.start), `${invertNum(v.val)} ${tok}`);
                lastEmit = i;
                changed = true;
            } else if (activeCS === 'rgb' && numStack.length === 3) {
                const [r, g, b] = numStack;
                out.push(
                    text.slice(lastEmit, r.start),
                    `${invertNum(r.val)} ${invertNum(g.val)} ${invertNum(b.val)} ${tok}`
                );
                lastEmit = i;
                changed = true;
            } else if (activeCS === 'cmyk' && numStack.length === 4) {
                const [cy, m, y, k] = numStack;
                const [ic, im, iy, ik] = cmykToInvertedCmyk(cy.val, m.val, y.val, k.val);
                out.push(text.slice(lastEmit, cy.start), `${ic} ${im} ${iy} ${ik} ${tok}`);
                lastEmit = i;
                changed = true;
            }
            numStack.length = 0;
            lastName = '';
            continue;
        }

        numStack.length = 0;
        lastName = '';
    }

    if (!changed) return { text, changed: false };
    out.push(text.slice(lastEmit));
    return { text: out.join(''), changed: true };
};

const getStreamFilterNames = (dict: PDFDict, context?: any): string[] => {
    const rawFilter = dict.get(PDFName.of('Filter'));
    if (!rawFilter) return [];
    const filter = context ? context.lookup(rawFilter) : rawFilter;
    if (!filter) return [];
    if (filter instanceof PDFArray) {
        return filter.asArray().map((f) => {
            const resolved = context ? context.lookup(f) : f;
            return resolved ? resolved.toString() : f.toString();
        });
    }
    return [filter.toString()];
};

const hasUnsupportedFlatePredictor = (dict: PDFDict, context?: any): boolean => {
    const rawParms = dict.get(PDFName.of('DecodeParms'));
    if (!rawParms) return false;
    const parms = context ? context.lookup(rawParms) : rawParms;
    if (!parms) return false;

    const checkDict = (d: any): boolean => {
        if (!(d instanceof PDFDict)) return false;
        const rawPred = d.get(PDFName.of('Predictor'));
        const pred = rawPred && context ? context.lookup(rawPred) : rawPred;
        const predVal = pred instanceof PDFNumber ? pred.asNumber() : (pred as any)?.asNumber?.();
        return typeof predVal === 'number' && predVal > 1;
    };

    if (parms instanceof PDFArray) {
        return parms.asArray().some((item) => checkDict(context ? context.lookup(item) : item));
    }
    return checkDict(parms);
};

export const getRawDecompressedBytes = (stream: any, context?: any): Uint8Array | null => {
    try {
        if (!stream || !stream.getContents) return null;
        const bytes: Uint8Array = stream.getContents();
        if (!bytes || bytes.length === 0) return null;

        const filters = stream.dict ? getStreamFilterNames(stream.dict, context) : [];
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
        if (filters.length === 1 && (filters[0] === '/FlateDecode' || filters[0] === '/Fl')) {
            if (stream.dict && hasUnsupportedFlatePredictor(stream.dict, context)) {
                return null;
            }
            try {
                return pako.inflate(bytes);
            } catch {
                return null;
            }
        }
        return null;
    } catch {
        return null;
    }
};

export const setInvertedDecodeArray = (imageStream: any, context: any) => {
    try {
        const dict = imageStream.dict;
        if (!dict) return;

        const imageMaskRaw = dict.get(PDFName.of('ImageMask'));
        const imageMask = imageMaskRaw ? context.lookup(imageMaskRaw) : null;
        if (imageMask && imageMask.toString() === 'true') return;

        const csRaw = dict.get(PDFName.of('ColorSpace'));
        const csKind = classifyColorSpaceObject(csRaw, context);
        // Only safely invert DeviceGray/CalGray/1-ch ICC and DeviceRGB/CalRGB/3-ch ICC images.
        // Skipping Indexed, Separation, Lab, DeviceN, Pattern, CMYK, and unknown spaces prevents corruption.
        let numComponents = 0;
        if (csKind === 'gray') numComponents = 1;
        else if (csKind === 'rgb') numComponents = 3;
        else return;

        const decodeRaw = dict.get(PDFName.of('Decode'));
        const decodeObj = decodeRaw ? context.lookup(decodeRaw) : null;
        const newDecode: number[] = [];

        if (decodeObj instanceof PDFArray) {
            const arr = decodeObj.asArray();
            if (arr.length !== numComponents * 2) return;
            for (let k = 0; k < arr.length; k += 2) {
                const minObj = context.lookup(arr[k]) as any;
                const maxObj = context.lookup(arr[k + 1]) as any;
                const min = minObj?.asNumber?.() ?? 0;
                const max = maxObj?.asNumber?.() ?? 1;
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

export const processResourcesXObjects = (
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

        const subtypeRaw = xObj.dict.get(PDFName.of('Subtype'));
        const subtype = (subtypeRaw ? pdfDoc.context.lookup(subtypeRaw) : null)?.toString();
        if (subtype === '/Form') {
            const nestedResRaw = xObj.dict.get(PDFName.of('Resources'));
            const nestedRes = nestedResRaw ? pdfDoc.context.lookup(nestedResRaw) : null;
            const formColorSpaces =
                nestedRes instanceof PDFDict
                    ? extractResourceColorSpaces(nestedRes, pdfDoc.context)
                    : undefined;

            const xBytes = getRawDecompressedBytes(xObj, pdfDoc.context);
            if (xBytes) {
                const xStr = uint8ArrayToBinaryString(xBytes);
                const { text: xInverted, changed } = invertContentStreamColors(
                    xStr,
                    formColorSpaces
                );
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
            if (nestedRes instanceof PDFDict) {
                processResourcesXObjects(nestedRes, pdfDoc, invertImages, visitedRefs);
            }
        } else if (subtype === '/Image' && invertImages) {
            setInvertedDecodeArray(xObj, pdfDoc.context);
        }
    }
};

/**
 * Invert a single PDFPage in-place within an already-loaded PDFDocument.
 * Used by both Web and Mobile pipelines.
 */
export const invertSinglePage = (
    pdfDoc: PDFDocument,
    page: any,
    invertImages: boolean,
    visitedXObjects: Set<string>
): void => {
    const resources = page.node.Resources();
    const pageColorSpaces = extractResourceColorSpaces(resources, pdfDoc.context);

    const contentsRef = page.node.get(PDFName.of('Contents'));
    if (contentsRef) {
        const contents = pdfDoc.context.lookup(contentsRef);
        if (contents) {
            const streamRefs = contents instanceof PDFArray ? contents.asArray() : [contents];

            const parts: string[] = [];
            let hasUnsupportedStream = false;

            for (const ref of streamRefs) {
                const stream = ref instanceof PDFRef ? pdfDoc.context.lookup(ref) : ref;
                if (!stream || typeof (stream as any).getContents !== 'function') {
                    continue;
                }
                const rawContents: Uint8Array | undefined = (stream as any).getContents();
                if (!rawContents || rawContents.length === 0) {
                    continue;
                }
                const bytes = getRawDecompressedBytes(stream, pdfDoc.context);
                if (!bytes) {
                    // Abort mutating this page's contents rather than silently dropping a stream
                    hasUnsupportedStream = true;
                    break;
                }
                parts.push(uint8ArrayToBinaryString(bytes));
            }

            if (parts.length > 0 && !hasUnsupportedStream) {
                const { text: invertedText } = invertContentStreamColors(
                    parts.join('\n'),
                    pageColorSpaces
                );

                const cropBox = page.getCropBox() || page.getMediaBox();
                const bgCmd = `q 0 0 0 rg 0 0 0 RG ${cropBox.x.toFixed(2)} ${cropBox.y.toFixed(2)} ${cropBox.width.toFixed(2)} ${cropBox.height.toFixed(2)} re f Q\n1 1 1 rg 1 1 1 RG\n`;
                const finalRaw = binaryStringToUint8Array(bgCmd + invertedText);
                const compressed = pako.deflate(finalRaw, { level: 1 });

                const newStreamDict = pdfDoc.context.obj({
                    Filter: PDFName.of('FlateDecode'),
                    Length: compressed.length,
                });
                const newStream = PDFRawStream.of(newStreamDict, compressed);
                const newStreamRef = pdfDoc.context.register(newStream);
                page.node.set(PDFName.of('Contents'), newStreamRef);
            }
        }
    }

    if (resources) {
        processResourcesXObjects(resources, pdfDoc, invertImages, visitedXObjects);
    }
};

/**
 * Invert PDF bytes in Smart (preserve images) or Standard (invert images) mode.
 */
export async function invertPdfBytes(
    inputBytes: Uint8Array | ArrayBuffer,
    invertImages: boolean,
    onProgress?: CoreProgressCallback
): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(inputBytes, { updateMetadata: false });
    const pages = pdfDoc.getPages();
    const visitedXObjects = new Set<string>();
    let lastYield = Date.now();

    for (let i = 0; i < pages.length; i++) {
        const now = Date.now();
        if (now - lastYield > 50) {
            onProgress?.(i + 1, pages.length);
            await new Promise((r) => setTimeout(r, 0));
            lastYield = Date.now();
        }

        invertSinglePage(pdfDoc, pages[i], invertImages, visitedXObjects);
    }

    onProgress?.(pages.length, pages.length);
    return pdfDoc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

/**
 * Merge multiple PDF byte arrays into one.
 */
export async function mergePdfBytes(
    pdfInputs: (Uint8Array | ArrayBuffer)[],
    onProgress?: CoreProgressCallback,
    perFilePages?: (number[] | undefined)[]
): Promise<Uint8Array> {
    const merged = await PDFDocument.create();
    for (let i = 0; i < pdfInputs.length; i++) {
        onProgress?.(i + 1, pdfInputs.length);
        const doc = await PDFDocument.load(pdfInputs[i], { updateMetadata: false });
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
        throw new Error('No pages selected to merge.');
    }
    return merged.save({ useObjectStreams: false });
}

/**
 * Extract 1-based page numbers into a new PDF.
 */
export async function splitPdfBytes(
    inputBytes: Uint8Array | ArrayBuffer,
    pageNumbers1Based: number[]
): Promise<Uint8Array> {
    const srcDoc = await PDFDocument.load(inputBytes, { updateMetadata: false });
    const total = srcDoc.getPageCount();
    const indices = pageNumbers1Based
        .map((p) => p - 1)
        .filter((idx) => idx >= 0 && idx < total);

    if (indices.length === 0) {
        throw new Error('No valid pages selected.');
    }

    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, indices);
    copied.forEach((p) => outDoc.addPage(p));
    return outDoc.save({ useObjectStreams: false });
}

/**
 * Rotate all pages by 90 / 180 / 270 degrees.
 */
export async function rotatePdfBytes(
    inputBytes: Uint8Array | ArrayBuffer,
    angle: 90 | 180 | 270
): Promise<Uint8Array> {
    const doc = await PDFDocument.load(inputBytes, { updateMetadata: false });
    for (const page of doc.getPages()) {
        const current = page.getRotation().angle;
        const normalized = (((Math.round(current / 90) * 90 + angle) % 360) + 360) % 360;
        page.setRotation(degrees(normalized));
    }
    return doc.save({ useObjectStreams: false });
}
