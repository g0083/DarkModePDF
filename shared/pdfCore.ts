/* eslint-disable @typescript-eslint/no-explicit-any */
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

export type CoreProgressCallback = (current: number, total: number) => void;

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

/**
 * Tokenizer-based PDF content stream color inverter.
 * Shared between Mobile (React Native) and Web/PWA.
 */
export const invertContentStreamColors = (text: string): { text: string; changed: boolean } => {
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
            while (
                i < len &&
                !isWhitespace(text.charCodeAt(i)) &&
                !isDelimiter(text.charCodeAt(i))
            ) {
                i++;
            }
            continue;
        }

        const start = i;
        while (i < len && !isWhitespace(text.charCodeAt(i)) && !isDelimiter(text.charCodeAt(i))) {
            i++;
        }
        const tok = text.slice(start, i);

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

export const getRawDecompressedBytes = (stream: any): Uint8Array | null => {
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
        return null;
    } catch {
        return null;
    }
};

export const setInvertedDecodeArray = (imageStream: any, context: any) => {
    try {
        const dict = imageStream.dict;
        if (!dict) return;

        const imageMask = dict.get(PDFName.of('ImageMask'));
        if (imageMask && imageMask.toString() === 'true') return;

        const csRaw = dict.get(PDFName.of('ColorSpace'));
        const csObj = csRaw ? context.lookup(csRaw) : null;
        let numComponents = 3;

        if (csObj instanceof PDFArray) {
            const csType = csObj.get(0)?.toString();
            if (csType === '/Indexed') return;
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

        const page = pages[i];
        page.node.delete(PDFName.of('Group'));

        const contentsRef = page.node.get(PDFName.of('Contents'));
        if (!contentsRef) continue;

        const contents = pdfDoc.context.lookup(contentsRef);
        if (!contents) continue;

        const streamRefs = contents instanceof PDFArray ? contents.asArray() : [contents];

        const parts: string[] = [];
        for (const ref of streamRefs) {
            const stream = ref instanceof PDFRef ? pdfDoc.context.lookup(ref) : ref;
            const bytes = getRawDecompressedBytes(stream);
            if (bytes) {
                parts.push(uint8ArrayToBinaryString(bytes));
            }
        }
        if (parts.length === 0) continue;

        const { text: invertedText } = invertContentStreamColors(parts.join('\n'));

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

        const resources = page.node.Resources();
        processResourcesXObjects(resources, pdfDoc, invertImages, visitedXObjects);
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
            requested && requested.length > 0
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
        page.setRotation(degrees((current + angle) % 360));
    }
    return doc.save({ useObjectStreams: false });
}
