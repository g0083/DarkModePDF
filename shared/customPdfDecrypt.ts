/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
import aesjs from 'aes-js';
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

// Import primitives from existing packages
import * as pdfDecryptPkg from '@pdfsmaller/pdf-decrypt';

const {
    md5,
    RC4,
    hexToBytes,
    bytesToHex,
    importAES256DecryptKey,
    aes256CbcDecryptWithKey,
    computeHash2B,
    aes256CbcDecryptNoPad,
} = pdfDecryptPkg as any;

const PADDING = new Uint8Array([
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41,
    0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
    0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80,
    0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A
]);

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

function padPassword(password: string | Uint8Array): Uint8Array {
    const pwdBytes = typeof password === 'string' ? new TextEncoder().encode(password) : password;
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
    const bytes = new TextEncoder().encode(password);
    return bytes.length > 127 ? bytes.slice(0, 127) : bytes;
}

export interface EncryptParams {
    version: number;
    revision: number;
    algorithm: 'RC4' | 'AES-128' | 'AES-256';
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

function readEncryptParams(context: any): EncryptParams | null {
    const trailer = context.trailerInfo;
    const encryptRef = trailer.Encrypt;
    if (!encryptRef) return null;

    let encryptDict: any;
    if (encryptRef instanceof PDFRef) {
        encryptDict = context.lookup(encryptRef);
    } else if (encryptRef instanceof PDFDict) {
        encryptDict = encryptRef;
    } else {
        return null;
    }

    if (!encryptDict || !(encryptDict instanceof PDFDict)) return null;

    const V = encryptDict.get(PDFName.of('V'));
    const R = encryptDict.get(PDFName.of('R'));
    const Length = encryptDict.get(PDFName.of('Length'));
    const P = encryptDict.get(PDFName.of('P'));
    const O = encryptDict.get(PDFName.of('O'));
    const U = encryptDict.get(PDFName.of('U'));
    const EncryptMetadata = encryptDict.get(PDFName.of('EncryptMetadata'));

    const version = V ? (typeof (V as any).asNumber === 'function' ? (V as any).asNumber() : Number(V.toString())) : 0;
    const revision = R ? (typeof (R as any).asNumber === 'function' ? (R as any).asNumber() : Number(R.toString())) : 0;
    const permissions = P ? (typeof (P as any).asNumber === 'function' ? (P as any).asNumber() : Number(P.toString())) : 0;

    const ownerKey = extractBytes(O);
    const userKey = extractBytes(U);
    if (!ownerKey || !userKey) {
        throw new Error('Could not read /O or /U values from encryption dictionary');
    }

    let fileId = new Uint8Array(0);
    const idArray = trailer.ID;
    if (idArray) {
        if (Array.isArray(idArray) && idArray.length > 0) {
            fileId = (extractBytes(idArray[0]) as any) || new Uint8Array(0);
        } else if (idArray instanceof PDFArray) {
            fileId = (extractBytes(idArray.lookup(0)) as any) || new Uint8Array(0);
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
        keyLength: 16,
    };

    if (version === 5 && revision === 6) {
        // AES-256 (PDF 2.0)
        params.algorithm = 'AES-256';
        params.keyLength = 32;
        params.ownerEncryptKey = extractBytes(encryptDict.get(PDFName.of('OE'))) || undefined;
        params.userEncryptKey = extractBytes(encryptDict.get(PDFName.of('UE'))) || undefined;
        params.perms = extractBytes(encryptDict.get(PDFName.of('Perms'))) || undefined;
        if (!params.ownerEncryptKey || !params.userEncryptKey || !params.perms) {
            throw new Error('Missing /OE, /UE, or /Perms in AES-256 encryption dictionary');
        }
    } else if (version === 4 && revision === 4) {
        // AES-128 / Standard Security Handler (PDF 1.5 - 1.6)
        params.algorithm = 'AES-128';
        const keyLengthBits = Length ? (typeof (Length as any).asNumber === 'function' ? (Length as any).asNumber() : Number(Length.toString())) : 128;
        params.keyLength = keyLengthBits / 8;
    } else if (version <= 3 && revision <= 4) {
        // RC4 (V=1-2, R=2-3)
        let keyLengthBits = Length ? (typeof (Length as any).asNumber === 'function' ? (Length as any).asNumber() : Number(Length.toString())) : 40;
        if (revision >= 3 && !Length) keyLengthBits = 128;
        params.keyLength = keyLengthBits / 8;
        params.algorithm = 'RC4';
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
    encryptMetadata: boolean = true
): Uint8Array {
    const paddedPwd = padPassword(password);
    const extraLen = (!encryptMetadata && revision >= 4) ? 4 : 0;
    const hashInput = new Uint8Array(paddedPwd.length + ownerKey.length + 4 + fileId.length + extraLen);

    let offset = 0;
    hashInput.set(paddedPwd, offset); offset += paddedPwd.length;
    hashInput.set(ownerKey, offset); offset += ownerKey.length;

    hashInput[offset++] = permissions & 0xFF;
    hashInput[offset++] = (permissions >> 8) & 0xFF;
    hashInput[offset++] = (permissions >> 16) & 0xFF;
    hashInput[offset++] = (permissions >> 24) & 0xFF;

    hashInput.set(fileId, offset); offset += fileId.length;

    if (!encryptMetadata && revision >= 4) {
        hashInput[offset++] = 0xFF;
        hashInput[offset++] = 0xFF;
        hashInput[offset++] = 0xFF;
        hashInput[offset++] = 0xFF;
    }

    let hash = md5(hashInput);

    if (revision >= 3) {
        for (let i = 0; i < 50; i++) {
            hash = md5(hash.slice(0, keyLength));
        }
    }

    return hash.slice(0, keyLength);
}

function validateUserPasswordStandard(password: string | Uint8Array, params: EncryptParams): Uint8Array | null {
    const { ownerKey, userKey, permissions, fileId, revision, keyLength, encryptMetadata } = params;
    const encryptionKey = computeEncryptionKey(password, ownerKey, permissions, fileId, revision, keyLength, encryptMetadata);

    if (revision === 2) {
        const rc4 = new RC4(encryptionKey);
        const computed = rc4.process(new Uint8Array(PADDING));
        if (arraysEqual(computed, userKey)) return encryptionKey;
    } else {
        // Revision 3 & 4
        const hashInput = new Uint8Array(PADDING.length + fileId.length);
        hashInput.set(PADDING);
        hashInput.set(fileId, PADDING.length);
        const hash = md5(hashInput);

        let result = new RC4(encryptionKey).process(hash);
        for (let i = 1; i <= 19; i++) {
            const iterKey = new Uint8Array(encryptionKey.length);
            for (let j = 0; j < encryptionKey.length; j++) {
                iterKey[j] = encryptionKey[j] ^ i;
            }
            result = new RC4(iterKey).process(result);
        }

        if (arraysEqual(result.slice(0, 16), userKey.slice(0, 16))) {
            return encryptionKey;
        }
    }

    return null;
}

function validateOwnerPasswordStandard(ownerPassword: string | Uint8Array, params: EncryptParams): Uint8Array | null {
    const { ownerKey, revision, keyLength } = params;
    const paddedOwner = padPassword(ownerPassword);
    let hash = md5(paddedOwner);

    if (revision >= 3) {
        for (let i = 0; i < 50; i++) {
            hash = md5(hash);
        }
    }

    const ownerDecryptKey = hash.slice(0, keyLength);
    let recoveredUserPwd: Uint8Array;

    if (revision === 2) {
        const rc4 = new RC4(ownerDecryptKey);
        recoveredUserPwd = rc4.process(new Uint8Array(ownerKey));
    } else {
        let result = new Uint8Array(ownerKey);
        for (let i = 19; i >= 0; i--) {
            const iterKey = new Uint8Array(ownerDecryptKey.length);
            for (let j = 0; j < ownerDecryptKey.length; j++) {
                iterKey[j] = ownerDecryptKey[j] ^ i;
            }
            result = new RC4(iterKey).process(result);
        }
        recoveredUserPwd = result;
    }

    return validateUserPasswordStandard(recoveredUserPwd, params);
}

// AES-128 object decrypt
function decryptObjectAES128(data: Uint8Array, objectNum: number, generationNum: number, encryptionKey: Uint8Array): Uint8Array {
    if (data.length <= 16) return data;

    const keyInput = new Uint8Array(encryptionKey.length + 5 + 4);
    keyInput.set(encryptionKey);
    let offset = encryptionKey.length;

    keyInput[offset++] = objectNum & 0xFF;
    keyInput[offset++] = (objectNum >> 8) & 0xFF;
    keyInput[offset++] = (objectNum >> 16) & 0xFF;

    keyInput[offset++] = generationNum & 0xFF;
    keyInput[offset++] = (generationNum >> 8) & 0xFF;

    // "sAlT" = [0x73, 0x41, 0x6C, 0x54]
    keyInput[offset++] = 0x73;
    keyInput[offset++] = 0x41;
    keyInput[offset++] = 0x6C;
    keyInput[offset++] = 0x54;

    const objKey = md5(keyInput).slice(0, 16);

    const iv = data.slice(0, 16);
    const ciphertext = data.slice(16);

    if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
        return data;
    }

    try {
        const aesCbc = new aesjs.ModeOfOperation.cbc(objKey, iv);
        const decrypted = aesCbc.decrypt(ciphertext);
        return aesjs.padding.pkcs7.strip(decrypted);
    } catch {
        return data;
    }
}

function decryptStringsAES128(obj: any, objectNum: number, generationNum: number, encryptionKey: Uint8Array) {
    if (!obj) return;
    if (obj instanceof PDFString) {
        const originalBytes = obj.asBytes();
        const decrypted = decryptObjectAES128(originalBytes, objectNum, generationNum, encryptionKey);
        (obj as any).value = Array.from(decrypted).map(b => String.fromCharCode(b)).join('');
    } else if (obj instanceof PDFHexString) {
        const originalBytes = obj.asBytes();
        const decrypted = decryptObjectAES128(originalBytes, objectNum, generationNum, encryptionKey);
        (obj as any).value = bytesToHex(decrypted);
    } else if (obj instanceof PDFDict) {
        for (const [key, value] of obj.entries()) {
            const keyName = key.asString();
            if (keyName !== '/Length' && keyName !== '/Filter' && keyName !== '/DecodeParms') {
                decryptStringsAES128(value, objectNum, generationNum, encryptionKey);
            }
        }
    } else if (obj instanceof PDFArray) {
        for (const element of obj.asArray()) {
            decryptStringsAES128(element, objectNum, generationNum, encryptionKey);
        }
    }
}

function decryptAllAES128(context: any, encryptionKey: Uint8Array, encryptRefNum: number | null, encryptMetadata: boolean) {
    const indirectObjects = context.enumerateIndirectObjects();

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
                if (typeName === '/Metadata' && !encryptMetadata) continue;
            }
        }

        if (obj instanceof PDFRawStream) {
            (obj as any).contents = decryptObjectAES128(obj.contents, objectNum, generationNum, encryptionKey);
            if (obj.dict) {
                decryptStringsAES128(obj.dict, objectNum, generationNum, encryptionKey);
            }
        }

        if (!(obj instanceof PDFRawStream)) {
            decryptStringsAES128(obj, objectNum, generationNum, encryptionKey);
        }
    }
}

// RC4 helpers
function decryptObjectRC4(data: Uint8Array, objectNum: number, generationNum: number, encryptionKey: Uint8Array): Uint8Array {
    const keyInput = new Uint8Array(encryptionKey.length + 5);
    keyInput.set(encryptionKey);
    keyInput[encryptionKey.length] = objectNum & 0xFF;
    keyInput[encryptionKey.length + 1] = (objectNum >> 8) & 0xFF;
    keyInput[encryptionKey.length + 2] = (objectNum >> 16) & 0xFF;
    keyInput[encryptionKey.length + 3] = generationNum & 0xFF;
    keyInput[encryptionKey.length + 4] = (generationNum >> 8) & 0xFF;

    const objectKey = md5(keyInput);
    const rc4 = new RC4(objectKey.slice(0, Math.min(encryptionKey.length + 5, 16)));
    return rc4.process(data);
}

function decryptStringsRC4(obj: any, objectNum: number, generationNum: number, encryptionKey: Uint8Array) {
    if (!obj) return;
    if (obj instanceof PDFString) {
        const originalBytes = obj.asBytes();
        const decrypted = decryptObjectRC4(originalBytes, objectNum, generationNum, encryptionKey);
        (obj as any).value = Array.from(decrypted).map(b => String.fromCharCode(b)).join('');
    } else if (obj instanceof PDFHexString) {
        const originalBytes = obj.asBytes();
        const decrypted = decryptObjectRC4(originalBytes, objectNum, generationNum, encryptionKey);
        (obj as any).value = bytesToHex(decrypted);
    } else if (obj instanceof PDFDict) {
        for (const [key, value] of obj.entries()) {
            const keyName = key.asString();
            if (keyName !== '/Length' && keyName !== '/Filter' && keyName !== '/DecodeParms') {
                decryptStringsRC4(value, objectNum, generationNum, encryptionKey);
            }
        }
    } else if (obj instanceof PDFArray) {
        for (const element of obj.asArray()) {
            decryptStringsRC4(element, objectNum, generationNum, encryptionKey);
        }
    }
}

function decryptAllRC4(context: any, encryptionKey: Uint8Array, encryptRefNum: number | null) {
    const indirectObjects = context.enumerateIndirectObjects();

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
            }
        }

        if (obj instanceof PDFRawStream) {
            (obj as any).contents = decryptObjectRC4(obj.contents, objectNum, generationNum, encryptionKey);
            if (obj.dict) {
                decryptStringsRC4(obj.dict, objectNum, generationNum, encryptionKey);
            }
        }

        if (!(obj instanceof PDFRawStream)) {
            decryptStringsRC4(obj, objectNum, generationNum, encryptionKey);
        }
    }
}

// AES-256 helpers
async function validateUserPasswordAES256(password: Uint8Array, encryptParams: EncryptParams): Promise<Uint8Array | null> {
    const { userKey, userEncryptKey } = encryptParams;
    if (!userEncryptKey) return null;
    const validationSalt = userKey.slice(32, 40);
    const hash = await computeHash2B(password, validationSalt, new Uint8Array(0));
    if (!arraysEqual(hash, userKey.slice(0, 32))) return null;

    const keySalt = userKey.slice(40, 48);
    const ueKey = await computeHash2B(password, keySalt, new Uint8Array(0));
    const zeroIV = new Uint8Array(16);
    return await aes256CbcDecryptNoPad(userEncryptKey, ueKey, zeroIV);
}

async function validateOwnerPasswordAES256(password: Uint8Array, encryptParams: EncryptParams): Promise<Uint8Array | null> {
    const { ownerKey, userKey, ownerEncryptKey } = encryptParams;
    if (!ownerEncryptKey) return null;
    const validationSalt = ownerKey.slice(32, 40);
    const hash = await computeHash2B(password, validationSalt, userKey);
    if (!arraysEqual(hash, ownerKey.slice(0, 32))) return null;

    const keySalt = ownerKey.slice(40, 48);
    const oeKey = await computeHash2B(password, keySalt, userKey);
    const zeroIV = new Uint8Array(16);
    return await aes256CbcDecryptNoPad(ownerEncryptKey, oeKey, zeroIV);
}

async function decryptAES256Blob(data: Uint8Array, cryptoKey: any): Promise<Uint8Array> {
    if (data.length < 16) return data;
    const iv = data.slice(0, 16);
    const ciphertext = data.slice(16);
    if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) return data;
    try {
        return await aes256CbcDecryptWithKey(ciphertext, cryptoKey, iv);
    } catch {
        return data;
    }
}

async function decryptAllAES256(context: any, cryptoKey: any, encryptRefNum: number | null, encryptMetadata: boolean) {
    const indirectObjects = context.enumerateIndirectObjects();
    for (const [ref, obj] of indirectObjects) {
        const objectNum = ref.objectNumber;
        if (encryptRefNum !== null && objectNum === encryptRefNum) continue;

        if (obj instanceof PDFRawStream) {
            (obj as any).contents = await decryptAES256Blob(obj.contents, cryptoKey);
            if (obj.dict) {
                for (const [k, v] of obj.dict.entries()) {
                    if (v instanceof PDFString) {
                        const dec = await decryptAES256Blob(v.asBytes(), cryptoKey);
                        (v as any).value = Array.from(dec).map((b: number) => String.fromCharCode(b)).join('');
                    } else if (v instanceof PDFHexString) {
                        const dec = await decryptAES256Blob(v.asBytes(), cryptoKey);
                        (v as any).value = bytesToHex(dec);
                    }
                }
            }
        } else if (obj instanceof PDFDict) {
            for (const [k, v] of obj.entries()) {
                if (v instanceof PDFString) {
                    const dec = await decryptAES256Blob(v.asBytes(), cryptoKey);
                    (v as any).value = Array.from(dec).map((b: number) => String.fromCharCode(b)).join('');
                } else if (v instanceof PDFHexString) {
                    const dec = await decryptAES256Blob(v.asBytes(), cryptoKey);
                    (v as any).value = bytesToHex(dec);
                }
            }
        }
    }
}

/**
 * Main Decrypt Function supporting:
 * - RC4 40-bit (V=1, R=2)
 * - RC4 128-bit (V=2, R=3)
 * - AES-128 (V=4, R=4)  <-- Fixes user's "Unsupported encryption: V=4, R=4"
 * - AES-256 (V=5, R=6)
 */
export async function fullDecryptPDF(pdfBytes: Uint8Array, password: string): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(pdfBytes, {
        ignoreEncryption: true,
        updateMetadata: false,
    });

    const context = pdfDoc.context;
    const params = readEncryptParams(context);

    if (!params) {
        throw new Error('This PDF is not encrypted. No /Encrypt dictionary found.');
    }

    const encryptRefNum = (params.encryptRef instanceof PDFRef)
        ? params.encryptRef.objectNumber
        : null;

    if (params.algorithm === 'AES-256') {
        const pwdBytes = saslPrepPassword(password);
        let fileKey = await validateUserPasswordAES256(pwdBytes, params);
        if (!fileKey) {
            fileKey = await validateOwnerPasswordAES256(pwdBytes, params);
        }
        if (!fileKey) {
            throw new Error('Incorrect password. The provided password does not match.');
        }

        const cryptoKey = await importAES256DecryptKey(fileKey);
        await decryptAllAES256(context, cryptoKey, encryptRefNum, params.encryptMetadata);

    } else if (params.algorithm === 'AES-128') {
        // V=4, R=4 AES-128
        let encryptionKey = validateUserPasswordStandard(password, params);
        if (!encryptionKey) {
            encryptionKey = validateOwnerPasswordStandard(password, params);
        }
        if (!encryptionKey) {
            throw new Error('Incorrect password. The provided password does not match.');
        }

        decryptAllAES128(context, encryptionKey, encryptRefNum, params.encryptMetadata);

    } else {
        // RC4 (V=1-2, R=2-3)
        let encryptionKey = validateUserPasswordStandard(password, params);
        if (!encryptionKey) {
            encryptionKey = validateOwnerPasswordStandard(password, params);
        }
        if (!encryptionKey) {
            throw new Error('Incorrect password. The provided password does not match.');
        }

        decryptAllRC4(context, encryptionKey, encryptRefNum);
    }

    // Remove /Encrypt from trailer info
    delete (context.trailerInfo as any).Encrypt;

    return await pdfDoc.save({ useObjectStreams: false });
}
