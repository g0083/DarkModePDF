/* eslint-disable @typescript-eslint/no-explicit-any */
import * as pdfDecryptPkg from '@pdfsmaller/pdf-decrypt';
import {
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFHexString,
    PDFName,
    PDFNumber,
    PDFRawStream,
    PDFString,
} from 'pdf-lib';
import {
    aesCbcEncryptNoPad,
    aesCbcEncryptPkcs7,
    aesEcbEncryptBlock,
    computeHash2BPure,
    randomBytes,
} from './cryptoPure';

const { bytesToHex } = pdfDecryptPkg as any;

export class AlreadyEncryptedError extends Error {
    constructor() {
        super('This PDF is already password-protected. Unlock it before applying a new password.');
        this.name = 'AlreadyEncryptedError';
    }
}

function encodePasswordAES256(password: string): Uint8Array {
    const bytes = new TextEncoder().encode(password.normalize('NFKC'));
    return bytes.length > 127 ? bytes.slice(0, 127) : bytes;
}

function getOrCreateFileId(context: any): Uint8Array {
    const trailer = context.trailerInfo;
    const idArray = trailer.ID;
    const first =
        idArray instanceof PDFArray
            ? idArray.get(0)
            : Array.isArray(idArray) && idArray.length > 0
              ? idArray[0]
              : undefined;

    if (first && typeof first.asBytes === 'function') {
        const bytes = first.asBytes();
        if (bytes.length > 0) return bytes;
    }

    const fileId = randomBytes(16);
    const idHex = PDFHexString.of(bytesToHex(fileId));
    trailer.ID = [idHex, PDFHexString.of(bytesToHex(fileId))];
    return fileId;
}

function computeUandUE(password: Uint8Array, fileKey: Uint8Array) {
    const validationSalt = randomBytes(8);
    const keySalt = randomBytes(8);

    const hash = computeHash2BPure(password, validationSalt, new Uint8Array(0));
    const U = new Uint8Array(48);
    U.set(hash, 0);
    U.set(validationSalt, 32);
    U.set(keySalt, 40);

    const ueKey = computeHash2BPure(password, keySalt, new Uint8Array(0));
    const UE = aesCbcEncryptNoPad(fileKey, ueKey, new Uint8Array(16));
    return { U, UE };
}

function computeOandOE(password: Uint8Array, fileKey: Uint8Array, U: Uint8Array) {
    const validationSalt = randomBytes(8);
    const keySalt = randomBytes(8);

    const hash = computeHash2BPure(password, validationSalt, U);
    const O = new Uint8Array(48);
    O.set(hash, 0);
    O.set(validationSalt, 32);
    O.set(keySalt, 40);

    const oeKey = computeHash2BPure(password, keySalt, U);
    const OE = aesCbcEncryptNoPad(fileKey, oeKey, new Uint8Array(16));
    return { O, OE };
}

function computePerms(permissions: number, fileKey: Uint8Array, encryptMetadata: boolean): Uint8Array {
    const perms = new Uint8Array(16);
    perms[0] = permissions & 0xff;
    perms[1] = (permissions >> 8) & 0xff;
    perms[2] = (permissions >> 16) & 0xff;
    perms[3] = (permissions >> 24) & 0xff;
    perms[4] = 0xff;
    perms[5] = 0xff;
    perms[6] = 0xff;
    perms[7] = 0xff;
    perms[8] = encryptMetadata ? 0x54 : 0x46; // 'T' or 'F'
    perms[9] = 0x61; // 'a'
    perms[10] = 0x64; // 'd'
    perms[11] = 0x62; // 'b'
    const rand = randomBytes(4);
    perms.set(rand, 12);
    return aesEcbEncryptBlock(perms, fileKey);
}

function encryptAES256Blob(data: Uint8Array, fileKey: Uint8Array): Uint8Array {
    const iv = randomBytes(16);
    const cipher = aesCbcEncryptPkcs7(data, fileKey, iv);
    const out = new Uint8Array(16 + cipher.length);
    out.set(iv, 0);
    out.set(cipher, 16);
    return out;
}

function encryptStringsRecursive(obj: any, fileKey: Uint8Array, seen: WeakSet<object>): void {
    if (!obj || typeof obj !== 'object') return;
    if (seen.has(obj)) return;
    seen.add(obj);

    if (obj instanceof PDFDict) {
        for (const [k, v] of obj.entries()) {
            const keyName = k.asString();
            if (keyName === '/Length' || keyName === '/Filter' || keyName === '/DecodeParms') {
                continue;
            }
            if (v instanceof PDFString || v instanceof PDFHexString) {
                if (seen.has(v)) continue;
                seen.add(v);
                const enc = encryptAES256Blob(v.asBytes(), fileKey);
                obj.set(k, PDFHexString.of(bytesToHex(enc)));
            } else {
                encryptStringsRecursive(v, fileKey, seen);
            }
        }
    } else if (obj instanceof PDFArray) {
        const len = obj.size();
        for (let idx = 0; idx < len; idx++) {
            const el = obj.get(idx);
            if (el instanceof PDFString || el instanceof PDFHexString) {
                if (seen.has(el)) continue;
                seen.add(el);
                const enc = encryptAES256Blob(el.asBytes(), fileKey);
                obj.set(idx, PDFHexString.of(bytesToHex(enc)));
            } else {
                encryptStringsRecursive(el, fileKey, seen);
            }
        }
    }
}

/**
 * Pure-JS AES-256 (V=5, R=6, ISO 32000-2:2020) PDF Encryption.
 * Works identically on React Native (Hermes / Android / iOS) and Web browsers
 * with zero Web Crypto (crypto.subtle) dependency.
 */
export async function fullEncryptPDF(
    pdfBytes: Uint8Array,
    userPassword: string,
    ownerPassword?: string
): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(pdfBytes, {
        ignoreEncryption: true,
        updateMetadata: false,
    });

    if (pdfDoc.isEncrypted || (pdfDoc.context.trailerInfo as any).Encrypt) {
        throw new AlreadyEncryptedError();
    }

    const context = pdfDoc.context;
    // Allow printing, copying, annotating, forms, assembly, high-quality print
    const permissions = (0xfffff0c0 | 0x00000f3c) | 0;

    getOrCreateFileId(context);

    const fileKey = randomBytes(32);
    const userPwdBytes = encodePasswordAES256(userPassword);
    const ownerPwdBytes = encodePasswordAES256(ownerPassword || userPassword);

    const { U, UE } = computeUandUE(userPwdBytes, fileKey);
    const { O, OE } = computeOandOE(ownerPwdBytes, fileKey, U);
    const Perms = computePerms(permissions, fileKey, true);

    const indirectObjects = context.enumerateIndirectObjects();
    const seen = new WeakSet<object>();

    for (const [ref, obj] of indirectObjects) {
        if (obj instanceof PDFDict && !(obj instanceof PDFRawStream)) {
            const filter = obj.get(PDFName.of('Filter'));
            if (filter && filter.toString() === '/Standard') continue;
            const type = obj.get(PDFName.of('Type'));
            if (type && type.toString() === '/Sig') continue;
        }

        if (obj instanceof PDFRawStream && obj.dict) {
            const type = obj.dict.get(PDFName.of('Type'));
            if (type) {
                const typeName = type.toString();
                if (typeName === '/XRef' || typeName === '/Sig') continue;
            }
        }

        if (obj instanceof PDFRawStream) {
            (obj as any).contents = encryptAES256Blob(obj.contents, fileKey);
            if (obj.dict) {
                encryptStringsRecursive(obj.dict, fileKey, seen);
            }
        } else if (obj instanceof PDFString || obj instanceof PDFHexString) {
            if (!seen.has(obj)) {
                seen.add(obj);
                const enc = encryptAES256Blob(obj.asBytes(), fileKey);
                context.assign(ref, PDFHexString.of(bytesToHex(enc)));
            }
        } else {
            encryptStringsRecursive(obj, fileKey, seen);
        }
    }

    const stdCF = context.obj({
        AuthEvent: PDFName.of('DocOpen'),
        CFM: PDFName.of('AESV3'),
        Length: PDFNumber.of(32),
    });
    const cfDict = context.obj({ StdCF: stdCF });

    const encryptDict = context.obj({
        Filter: PDFName.of('Standard'),
        V: PDFNumber.of(5),
        R: PDFNumber.of(6),
        Length: PDFNumber.of(256),
        P: PDFNumber.of(permissions),
        O: PDFHexString.of(bytesToHex(O)),
        U: PDFHexString.of(bytesToHex(U)),
        OE: PDFHexString.of(bytesToHex(OE)),
        UE: PDFHexString.of(bytesToHex(UE)),
        Perms: PDFHexString.of(bytesToHex(Perms)),
        StmF: PDFName.of('StdCF'),
        StrF: PDFName.of('StdCF'),
        CF: cfDict,
    });
    encryptDict.set(PDFName.of('EncryptMetadata'), context.obj(true));

    const encryptRef = context.register(encryptDict);
    (context.trailerInfo as any).Encrypt = encryptRef;

    return await pdfDoc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
