/* eslint-disable @typescript-eslint/no-explicit-any */
import * as pdfDecryptPkg from '@pdfsmaller/pdf-decrypt';
import {
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFHexString,
    PDFName,
    PDFRawStream,
    PDFRef,
    PDFString,
} from 'pdf-lib';
import {
    aesCbcDecryptNoPad,
    aesCbcDecryptPkcs7,
    computeHash2BPure,
    concatBytes,
    sha256,
} from './cryptoPure';

const { md5, RC4, hexToBytes, bytesToHex } = pdfDecryptPkg as any;

const PADDING = new Uint8Array([
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
    0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
    0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
    0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

type CipherMethod = 'NONE' | 'RC4' | 'AES-128' | 'AES-256';

function arraysEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

function extractBytes(pdfObj: any): Uint8Array | null {
    if (!pdfObj) return null;
    if (pdfObj instanceof PDFHexString) {
        return hexToBytes(pdfObj.asString());
    }
    if (pdfObj instanceof PDFString) {
        return pdfObj.asBytes();
    }
    const str = pdfObj.toString();
    if (str.startsWith('<') && str.endsWith('>')) {
        return hexToBytes(str.slice(1, -1));
    }
    return null;
}

/**
 * Encode password as PDFDocEncoding (Latin-1 compatible for R=2..4) or UTF-8 fallback.
 */
function encodeLegacyPasswordBytes(password: string): Uint8Array {
    const out = new Uint8Array(password.length);
    for (let i = 0; i < password.length; i++) {
        const code = password.charCodeAt(i);
        out[i] = code <= 0xff ? code : 0x3f;
    }
    return out;
}

function padPassword(password: string | Uint8Array, useUtf8: boolean = false): Uint8Array {
    const pwdBytes =
        typeof password === 'string'
            ? useUtf8
                ? new TextEncoder().encode(password)
                : encodeLegacyPasswordBytes(password)
            : password;
    const padded = new Uint8Array(32);
    if (pwdBytes.length >= 32) {
        padded.set(pwdBytes.slice(0, 32));
    } else {
        padded.set(pwdBytes);
        padded.set(PADDING.slice(0, 32 - pwdBytes.length), pwdBytes.length);
    }
    return padded;
}

function saslPrepPassword(password: string): Uint8Array {
    const bytes = new TextEncoder().encode(password.normalize('NFKC'));
    return bytes.length > 127 ? bytes.slice(0, 127) : bytes;
}

/**
 * Safely encode decrypted bytes back into a PDFString or PDFHexString.
 * Using PDFHexString when bytes contain parens, backslashes, control chars, or non-ASCII
 * prevents corrupting PDF syntax (bookmarks, titles, UTF-16BE annotations).
 */
function needsHexEncoding(bytes: Uint8Array): boolean {
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        if (b < 0x20 || b > 0x7e || b === 0x28 || b === 0x29 || b === 0x5c) {
            return true;
        }
    }
    return false;
}

function toSafePdfStringValue(decrypted: Uint8Array): PDFString | PDFHexString {
    if (needsHexEncoding(decrypted)) {
        return PDFHexString.of(bytesToHex(decrypted));
    }
    let ascii = '';
    for (let i = 0; i < decrypted.length; i++) {
        ascii += String.fromCharCode(decrypted[i]);
    }
    return PDFString.of(ascii);
}

export interface EncryptParams {
    version: number;
    revision: number;
    algorithm: 'RC4' | 'AES-128' | 'AES-256';
    stmCipher: CipherMethod;
    strCipher: CipherMethod;
    keyLength: number;
    ownerKey: Uint8Array;
    userKey: Uint8Array;
    permissions: number;
    fileId: Uint8Array;
    encryptRef: any;
    encryptDict: PDFDict;
    encryptMetadata: boolean;
    ownerEncryptKey?: Uint8Array;
    userEncryptKey?: Uint8Array;
    perms?: Uint8Array;
}

function resolveCryptFilterMethod(
    encryptDict: PDFDict,
    context: any,
    filterNameObj: any,
    defaultCipher: CipherMethod
): CipherMethod {
    if (!filterNameObj) return defaultCipher;
    const filterName = filterNameObj.toString();
    if (filterName === '/Identity') return 'NONE';

    const cfRaw = encryptDict.get(PDFName.of('CF'));
    const cfDict = cfRaw ? context.lookup(cfRaw) : null;
    if (!(cfDict instanceof PDFDict)) return defaultCipher;

    const cleanName = filterName.startsWith('/') ? filterName.slice(1) : filterName;
    const entryRaw = cfDict.get(PDFName.of(cleanName));
    const entry = entryRaw ? context.lookup(entryRaw) : null;
    if (!(entry instanceof PDFDict)) return defaultCipher;

    const cfm = entry.get(PDFName.of('CFM'))?.toString();
    if (cfm === '/None') return 'NONE';
    if (cfm === '/V2') return 'RC4';
    if (cfm === '/AESV2') return 'AES-128';
    if (cfm === '/AESV3') return 'AES-256';
    return defaultCipher;
}

function readEncryptParams(context: any): EncryptParams | null {
    const trailer = context.trailerInfo;
    const encryptRef = trailer.Encrypt;
    if (!encryptRef) return null;

    const encryptDict =
        encryptRef instanceof PDFRef ? context.lookup(encryptRef) : encryptRef;
    if (!encryptDict || !(encryptDict instanceof PDFDict)) return null;

    // Verify Standard security handler (reject Adobe.PubSec / DRM)
    const filterObj = encryptDict.get(PDFName.of('Filter'));
    if (filterObj && filterObj.toString() !== '/Standard') {
        throw new Error(
            `Unsupported security handler (${filterObj.toString()}). Only standard password-protected PDFs are supported.`
        );
    }

    const V = encryptDict.get(PDFName.of('V'));
    const R = encryptDict.get(PDFName.of('R'));
    const Length = encryptDict.get(PDFName.of('Length'));
    const P = encryptDict.get(PDFName.of('P'));
    const O = encryptDict.get(PDFName.of('O'));
    const U = encryptDict.get(PDFName.of('U'));
    const EncryptMetadata = encryptDict.get(PDFName.of('EncryptMetadata'));

    const numOf = (x: any, fallback: number) =>
        x ? (typeof x.asNumber === 'function' ? x.asNumber() : Number(x.toString())) : fallback;

    const version = numOf(V, 0);
    const revision = numOf(R, 0);
    const permissions = numOf(P, 0);

    const ownerKey = extractBytes(O);
    const userKey = extractBytes(U);
    if (!ownerKey || !userKey) {
        throw new Error('Could not read /O or /U values from encryption dictionary.');
    }

    let fileId: Uint8Array = new Uint8Array(0);
    const idArray = trailer.ID;
    if (idArray) {
        if (Array.isArray(idArray) && idArray.length > 0) {
            fileId = extractBytes(idArray[0]) || new Uint8Array(0);
        } else if (idArray instanceof PDFArray) {
            fileId = extractBytes(idArray.lookup(0)) || new Uint8Array(0);
        }
    }

    const encryptMetadata = EncryptMetadata ? EncryptMetadata.toString() !== 'false' : true;

    const params: EncryptParams = {
        version,
        revision,
        ownerKey,
        userKey,
        permissions,
        fileId,
        encryptRef,
        encryptDict,
        encryptMetadata,
        algorithm: 'RC4',
        stmCipher: 'RC4',
        strCipher: 'RC4',
        keyLength: 16,
    };

    if (version === 5 && (revision === 5 || revision === 6)) {
        params.algorithm = 'AES-256';
        params.keyLength = 32;
        params.stmCipher = resolveCryptFilterMethod(
            encryptDict,
            context,
            encryptDict.get(PDFName.of('StmF')),
            'AES-256'
        );
        params.strCipher = resolveCryptFilterMethod(
            encryptDict,
            context,
            encryptDict.get(PDFName.of('StrF')),
            'AES-256'
        );
        params.ownerEncryptKey = extractBytes(encryptDict.get(PDFName.of('OE'))) || undefined;
        params.userEncryptKey = extractBytes(encryptDict.get(PDFName.of('UE'))) || undefined;
        params.perms = extractBytes(encryptDict.get(PDFName.of('Perms'))) || undefined;
        if (!params.ownerEncryptKey || !params.userEncryptKey) {
            throw new Error('Missing /OE or /UE in AES-256 encryption dictionary.');
        }
    } else if (version === 4 && revision === 4) {
        const keyLengthBits = numOf(Length, 128);
        params.keyLength = keyLengthBits / 8;
        params.stmCipher = resolveCryptFilterMethod(
            encryptDict,
            context,
            encryptDict.get(PDFName.of('StmF')),
            'AES-128'
        );
        params.strCipher = resolveCryptFilterMethod(
            encryptDict,
            context,
            encryptDict.get(PDFName.of('StrF')),
            'AES-128'
        );
        params.algorithm =
            params.stmCipher === 'RC4' && params.strCipher === 'RC4' ? 'RC4' : 'AES-128';
    } else if (version <= 3 && revision <= 4) {
        const keyLengthBits = numOf(Length, revision >= 3 ? 128 : 40);
        params.keyLength = keyLengthBits / 8;
        params.algorithm = 'RC4';
        params.stmCipher = 'RC4';
        params.strCipher = 'RC4';
    } else {
        throw new Error(`Unsupported encryption: V=${version}, R=${revision}`);
    }

    return params;
}

function computeEncryptionKey(
    password: string | Uint8Array,
    ownerKey: Uint8Array,
    permissions: number,
    fileId: Uint8Array,
    revision: number,
    keyLength: number,
    encryptMetadata: boolean,
    useUtf8: boolean = false
): Uint8Array {
    const paddedPwd = padPassword(password, useUtf8);
    const extraLen = !encryptMetadata && revision >= 4 ? 4 : 0;
    const hashInput = new Uint8Array(
        paddedPwd.length + ownerKey.length + 4 + fileId.length + extraLen
    );

    let offset = 0;
    hashInput.set(paddedPwd, offset);
    offset += paddedPwd.length;
    hashInput.set(ownerKey, offset);
    offset += ownerKey.length;

    hashInput[offset++] = permissions & 0xff;
    hashInput[offset++] = (permissions >> 8) & 0xff;
    hashInput[offset++] = (permissions >> 16) & 0xff;
    hashInput[offset++] = (permissions >> 24) & 0xff;

    hashInput.set(fileId, offset);
    offset += fileId.length;

    if (!encryptMetadata && revision >= 4) {
        hashInput[offset++] = 0xff;
        hashInput[offset++] = 0xff;
        hashInput[offset++] = 0xff;
        hashInput[offset++] = 0xff;
    }

    let hash = md5(hashInput);
    if (revision >= 3) {
        for (let i = 0; i < 50; i++) {
            hash = md5(hash.slice(0, keyLength));
        }
    }
    return hash.slice(0, keyLength);
}

function validateUserPasswordStandard(
    password: string | Uint8Array,
    params: EncryptParams,
    useUtf8: boolean = false
): Uint8Array | null {
    const { ownerKey, userKey, permissions, fileId, revision, keyLength, encryptMetadata } = params;
    const encryptionKey = computeEncryptionKey(
        password,
        ownerKey,
        permissions,
        fileId,
        revision,
        keyLength,
        encryptMetadata,
        useUtf8
    );

    if (revision === 2) {
        const computed = new RC4(encryptionKey).process(new Uint8Array(PADDING));
        if (arraysEqual(computed, userKey)) return encryptionKey;
    } else {
        const hash = md5(concatBytes(PADDING, fileId));
        let result = new RC4(encryptionKey).process(hash);
        for (let i = 1; i <= 19; i++) {
            const iterKey = new Uint8Array(encryptionKey.length);
            for (let j = 0; j < encryptionKey.length; j++) iterKey[j] = encryptionKey[j] ^ i;
            result = new RC4(iterKey).process(result);
        }
        if (arraysEqual(result.slice(0, 16), userKey.slice(0, 16))) {
            return encryptionKey;
        }
    }
    return null;
}

function validateOwnerPasswordStandard(
    ownerPassword: string | Uint8Array,
    params: EncryptParams,
    useUtf8: boolean = false
): Uint8Array | null {
    const { ownerKey, revision, keyLength } = params;
    const paddedOwner = padPassword(ownerPassword, useUtf8);
    let hash = md5(paddedOwner);
    if (revision >= 3) {
        for (let i = 0; i < 50; i++) hash = md5(hash);
    }

    const ownerDecryptKey = hash.slice(0, keyLength);
    let recoveredUserPwd: Uint8Array;
    if (revision === 2) {
        recoveredUserPwd = new RC4(ownerDecryptKey).process(new Uint8Array(ownerKey));
    } else {
        let result = new Uint8Array(ownerKey);
        for (let i = 19; i >= 0; i--) {
            const iterKey = new Uint8Array(ownerDecryptKey.length);
            for (let j = 0; j < ownerDecryptKey.length; j++) iterKey[j] = ownerDecryptKey[j] ^ i;
            result = new RC4(iterKey).process(result);
        }
        recoveredUserPwd = result;
    }

    return validateUserPasswordStandard(recoveredUserPwd, params);
}

// ============================================================
// AES-256 (V=5, R=5 and R=6) Password Validation (Pure-JS)
// ============================================================
function validateUserPasswordAES256(
    password: Uint8Array,
    params: EncryptParams
): Uint8Array | null {
    const { userKey, userEncryptKey, revision } = params;
    if (!userEncryptKey || userKey.length < 48) return null;

    const validationSalt = userKey.slice(32, 40);
    const keySalt = userKey.slice(40, 48);

    const hash =
        revision === 5
            ? sha256(concatBytes(password, validationSalt))
            : computeHash2BPure(password, validationSalt, new Uint8Array(0));

    if (!arraysEqual(hash, userKey.slice(0, 32))) return null;

    const ueKey =
        revision === 5
            ? sha256(concatBytes(password, keySalt))
            : computeHash2BPure(password, keySalt, new Uint8Array(0));

    return aesCbcDecryptNoPad(userEncryptKey, ueKey, new Uint8Array(16));
}

function validateOwnerPasswordAES256(
    password: Uint8Array,
    params: EncryptParams
): Uint8Array | null {
    const { ownerKey, userKey, ownerEncryptKey, revision } = params;
    if (!ownerEncryptKey || ownerKey.length < 48) return null;

    const validationSalt = ownerKey.slice(32, 40);
    const keySalt = ownerKey.slice(40, 48);

    const hash =
        revision === 5
            ? sha256(concatBytes(password, validationSalt, userKey))
            : computeHash2BPure(password, validationSalt, userKey);

    if (!arraysEqual(hash, ownerKey.slice(0, 32))) return null;

    const oeKey =
        revision === 5
            ? sha256(concatBytes(password, keySalt, userKey))
            : computeHash2BPure(password, keySalt, userKey);

    return aesCbcDecryptNoPad(ownerEncryptKey, oeKey, new Uint8Array(16));
}

// ============================================================
// Unified Object / String Decryption
// ============================================================
function decryptBytes(
    data: Uint8Array,
    cipher: CipherMethod,
    objectNum: number,
    generationNum: number,
    key: Uint8Array
): Uint8Array {
    if (cipher === 'NONE' || data.length === 0) return data;

    if (cipher === 'RC4') {
        const keyInput = new Uint8Array(key.length + 5);
        keyInput.set(key);
        keyInput[key.length] = objectNum & 0xff;
        keyInput[key.length + 1] = (objectNum >> 8) & 0xff;
        keyInput[key.length + 2] = (objectNum >> 16) & 0xff;
        keyInput[key.length + 3] = generationNum & 0xff;
        keyInput[key.length + 4] = (generationNum >> 8) & 0xff;
        const objKey = md5(keyInput);
        return new RC4(objKey.slice(0, Math.min(key.length + 5, 16))).process(data);
    }

    if (cipher === 'AES-128') {
        if (data.length <= 16) return data;
        const keyInput = new Uint8Array(key.length + 9);
        keyInput.set(key);
        let offset = key.length;
        keyInput[offset++] = objectNum & 0xff;
        keyInput[offset++] = (objectNum >> 8) & 0xff;
        keyInput[offset++] = (objectNum >> 16) & 0xff;
        keyInput[offset++] = generationNum & 0xff;
        keyInput[offset++] = (generationNum >> 8) & 0xff;
        // "sAlT"
        keyInput[offset++] = 0x73;
        keyInput[offset++] = 0x41;
        keyInput[offset++] = 0x6c;
        keyInput[offset++] = 0x54;

        const objKey = md5(keyInput).slice(0, 16);
        const iv = data.slice(0, 16);
        const ciphertext = data.slice(16);
        if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) return data;
        try {
            return aesCbcDecryptPkcs7(ciphertext, objKey, iv);
        } catch {
            return data;
        }
    }

    // AES-256 (fileKey used directly, no per-object derivation)
    if (data.length <= 16) return data;
    const iv = data.slice(0, 16);
    const ciphertext = data.slice(16);
    if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) return data;
    try {
        return aesCbcDecryptPkcs7(ciphertext, key, iv);
    } catch {
        return data;
    }
}

function decryptStringsRecursive(
    obj: any,
    cipher: CipherMethod,
    objectNum: number,
    generationNum: number,
    key: Uint8Array,
    seen: WeakSet<object>
): void {
    if (!obj || typeof obj !== 'object' || cipher === 'NONE') return;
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
                const dec = decryptBytes(v.asBytes(), cipher, objectNum, generationNum, key);
                obj.set(k, toSafePdfStringValue(dec));
            } else {
                decryptStringsRecursive(v, cipher, objectNum, generationNum, key, seen);
            }
        }
    } else if (obj instanceof PDFArray) {
        const len = obj.size();
        for (let idx = 0; idx < len; idx++) {
            const el = obj.get(idx);
            if (el instanceof PDFString || el instanceof PDFHexString) {
                if (seen.has(el)) continue;
                seen.add(el);
                const dec = decryptBytes(el.asBytes(), cipher, objectNum, generationNum, key);
                obj.set(idx, toSafePdfStringValue(dec));
            } else {
                decryptStringsRecursive(el, cipher, objectNum, generationNum, key, seen);
            }
        }
    }
}

function decryptAllObjects(
    context: any,
    key: Uint8Array,
    params: EncryptParams,
    encryptRefNum: number | null
) {
    const indirectObjects = context.enumerateIndirectObjects();
    const seen = new WeakSet<object>();

    for (const [ref, obj] of indirectObjects) {
        const objectNum = ref.objectNumber;
        const generationNum = ref.generationNumber || 0;

        if (encryptRefNum !== null && objectNum === encryptRefNum) continue;

        if (obj instanceof PDFDict && !(obj instanceof PDFRawStream)) {
            const type = obj.get(PDFName.of('Type'));
            if (type && type.toString() === '/Sig') continue;
        }

        if (obj instanceof PDFRawStream && obj.dict) {
            const type = obj.dict.get(PDFName.of('Type'));
            if (type) {
                const typeName = type.toString();
                if (typeName === '/XRef' || typeName === '/Sig') continue;
                if (typeName === '/Metadata' && !params.encryptMetadata) continue;
            }
        }

        if (obj instanceof PDFRawStream) {
            (obj as any).contents = decryptBytes(
                obj.contents,
                params.stmCipher,
                objectNum,
                generationNum,
                key
            );
            if (obj.dict) {
                decryptStringsRecursive(
                    obj.dict,
                    params.strCipher,
                    objectNum,
                    generationNum,
                    key,
                    seen
                );
            }
        } else if (obj instanceof PDFString || obj instanceof PDFHexString) {
            if (!seen.has(obj)) {
                seen.add(obj);
                const dec = decryptBytes(
                    obj.asBytes(),
                    params.strCipher,
                    objectNum,
                    generationNum,
                    key
                );
                context.assign(ref, toSafePdfStringValue(dec));
            }
        } else {
            decryptStringsRecursive(obj, params.strCipher, objectNum, generationNum, key, seen);
        }
    }
}

/**
 * Full pure-JS PDF Decryption supporting:
 * - RC4 40-bit & 128-bit (V=1..2, R=2..3)
 * - V=4, R=4 with Crypt Filter inspection (AES-128 /AESV2, RC4 /V2, /Identity)
 * - AES-256 PDF 1.7 Ext3 (V=5, R=5) & PDF 2.0 (V=5, R=6)
 * - Empty user password (permission-locked PDFs) and Owner password
 * - Works on both React Native (Hermes) and Web browsers without crypto.subtle
 */
export async function fullDecryptPDF(
    pdfBytes: Uint8Array,
    password: string
): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(pdfBytes, {
        ignoreEncryption: true,
        updateMetadata: false,
    });

    const context = pdfDoc.context;
    const params = readEncryptParams(context);

    if (!params) {
        throw new Error('This PDF is not encrypted. No /Encrypt dictionary found.');
    }

    const encryptRefNum =
        params.encryptRef instanceof PDFRef ? params.encryptRef.objectNumber : null;

    let key: Uint8Array | null = null;

    if (params.algorithm === 'AES-256') {
        const pwdBytes = saslPrepPassword(password);
        key =
            validateUserPasswordAES256(pwdBytes, params) ||
            validateOwnerPasswordAES256(pwdBytes, params);
        // Also try empty user password if caller supplied none or mismatched on permission-locked PDF
        if (!key && password !== '') {
            const empty = new Uint8Array(0);
            key = validateUserPasswordAES256(empty, params);
        }
    } else {
        // Try PDFDocEncoding (spec) first, then UTF-8 fallback for legacy non-conforming tools
        key =
            validateUserPasswordStandard(password, params, false) ||
            validateOwnerPasswordStandard(password, params, false) ||
            validateUserPasswordStandard(password, params, true) ||
            validateOwnerPasswordStandard(password, params, true);
    }

    if (!key) {
        throw new Error('Incorrect password. The provided password does not match.');
    }

    decryptAllObjects(context, key, params, encryptRefNum);

    delete (context.trailerInfo as any).Encrypt;

    return await pdfDoc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
