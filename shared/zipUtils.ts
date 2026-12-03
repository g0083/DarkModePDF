/**
 * Minimal, zero-dependency pure-JS ZIP (STORE / method 0) archiver.
 * Ideal for bundling already-compressed images (JPEG / PNG / WebP) on both Web and React Native.
 */

export interface ZipEntryInput {
    filename: string;
    data: Uint8Array;
}

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[i] = c >>> 0;
    }
    return table;
})();

const crc32 = (data: Uint8Array): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < data.length; i++) {
        crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
};

const encodeUtf8 = (str: string): Uint8Array => {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(str);
    }
    const bytes: number[] = [];
    for (let i = 0; i < str.length; i++) {
        let code = str.charCodeAt(i);
        if (code < 0x80) {
            bytes.push(code);
        } else if (code < 0x800) {
            bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
            const next = str.charCodeAt(++i);
            const cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
            bytes.push(
                0xf0 | (cp >> 18),
                0x80 | ((cp >> 12) & 0x3f),
                0x80 | ((cp >> 6) & 0x3f),
                0x80 | (cp & 0x3f)
            );
        } else {
            bytes.push(
                0xe0 | (code >> 12),
                0x80 | ((code >> 6) & 0x3f),
                0x80 | (code & 0x3f)
            );
        }
    }
    return new Uint8Array(bytes);
};

export const createZipArchive = (entries: ZipEntryInput[]): Uint8Array => {
    const now = new Date();
    const dosTime =
        ((now.getHours() & 0x1f) << 11) |
        ((now.getMinutes() & 0x3f) << 5) |
        ((now.getSeconds() >> 1) & 0x1f);
    const dosDate =
        (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
        (((now.getMonth() + 1) & 0x0f) << 5) |
        (now.getDate() & 0x1f);

    const prepared = entries.map((entry) => {
        const nameBytes = encodeUtf8(entry.filename);
        const crc = crc32(entry.data);
        return { nameBytes, data: entry.data, crc };
    });

    let localTotal = 0;
    let centralTotal = 0;
    for (const item of prepared) {
        localTotal += 30 + item.nameBytes.length + item.data.length;
        centralTotal += 46 + item.nameBytes.length;
    }

    const totalSize = localTotal + centralTotal + 22;
    const out = new Uint8Array(totalSize);
    const view = new DataView(out.buffer);

    let offset = 0;
    const localOffsets: number[] = [];

    // Local file headers + file data
    for (const item of prepared) {
        localOffsets.push(offset);
        view.setUint32(offset, 0x04034b50, true); // Local file header signature
        view.setUint16(offset + 4, 20, true); // Version needed (2.0)
        view.setUint16(offset + 6, 0x0800, true); // General purpose flag: UTF-8 filename
        view.setUint16(offset + 8, 0, true); // Compression method: STORE (0)
        view.setUint16(offset + 10, dosTime, true);
        view.setUint16(offset + 12, dosDate, true);
        view.setUint32(offset + 14, item.crc, true);
        view.setUint32(offset + 18, item.data.length, true); // Compressed size
        view.setUint32(offset + 22, item.data.length, true); // Uncompressed size
        view.setUint16(offset + 26, item.nameBytes.length, true);
        view.setUint16(offset + 28, 0, true); // Extra field length
        out.set(item.nameBytes, offset + 30);
        offset += 30 + item.nameBytes.length;
        out.set(item.data, offset);
        offset += item.data.length;
    }

    const centralStart = offset;

    // Central directory headers
    for (let i = 0; i < prepared.length; i++) {
        const item = prepared[i];
        view.setUint32(offset, 0x02014b50, true); // Central directory signature
        view.setUint16(offset + 4, 20, true); // Version made by
        view.setUint16(offset + 6, 20, true); // Version needed
        view.setUint16(offset + 8, 0x0800, true); // UTF-8 filename flag
        view.setUint16(offset + 10, 0, true); // STORE
        view.setUint16(offset + 12, dosTime, true);
        view.setUint16(offset + 14, dosDate, true);
        view.setUint32(offset + 16, item.crc, true);
        view.setUint32(offset + 20, item.data.length, true);
        view.setUint32(offset + 24, item.data.length, true);
        view.setUint16(offset + 28, item.nameBytes.length, true);
        view.setUint16(offset + 30, 0, true); // Extra length
        view.setUint16(offset + 32, 0, true); // Comment length
        view.setUint16(offset + 34, 0, true); // Disk number
        view.setUint16(offset + 36, 0, true); // Internal attrs
        view.setUint32(offset + 38, 0, true); // External attrs
        view.setUint32(offset + 42, localOffsets[i], true); // Relative offset of local header
        out.set(item.nameBytes, offset + 46);
        offset += 46 + item.nameBytes.length;
    }

    // End of central directory record
    view.setUint32(offset, 0x06054b50, true);
    view.setUint16(offset + 4, 0, true);
    view.setUint16(offset + 6, 0, true);
    view.setUint16(offset + 8, prepared.length, true);
    view.setUint16(offset + 10, prepared.length, true);
    view.setUint32(offset + 12, centralTotal, true);
    view.setUint32(offset + 16, centralStart, true);
    view.setUint16(offset + 20, 0, true);

    return out;
};
