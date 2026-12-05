/* Regression tests for the shared rules and both platform adapters, no native runtime required. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
function load(relative, mocks = {}, globals = {}) {
    const source = fs.readFileSync(path.join(root, relative), 'utf8');
    const code = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const module = { exports: {} };
    const context = {
        module, exports: module.exports,
        require: (name) => mocks[name] || {},
        console: { error() {}, warn() {} },
        setTimeout, Blob, ...globals,
    };
    vm.runInNewContext(code, context, { filename: relative });
    return module.exports;
}
const rules = load('shared/imageCompression.ts');

test('shared dimensions: landscape, portrait, small, original and extreme aspect ratios', () => {
    for (const [w, h, limit] of [
        [4000, 3000, 1000], [3000, 4000, 500], [30, 20, 2000],
        [8000, 8000, 0], [60_000_000, 1, 500], [1, 60_000_000, 500],
    ]) {
        const result = rules.getCompressionDimensions(w, h, limit);
        assert.ok(result.width <= w && result.height <= h);
        assert.ok(Math.max(result.width, result.height) <= (limit || 4096));
        assert.ok(result.width * result.height <= 16_000_000);
    }
    const portrait = rules.getCompressionDimensions(3000, 4000, 500);
    assert.equal(portrait.width, 375);
    assert.equal(portrait.height, 500);
    assert.throws(() => rules.getCompressionDimensions(10000, 10000, 500), /IMAGE_PIXEL_LIMIT/);
    for (const bad of [0, -1, NaN, Infinity]) {
        assert.throws(() => rules.getCompressionDimensions(bad, 100, 500), /IMAGE_INVALID_DIMENSIONS/);
    }
});

test('batch limits and file names', () => {
    rules.validateImageBatch([0, 30 * 1024 * 1024]);
    assert.throws(() => rules.validateImageBatch([]), /IMAGE_BATCH_LIMIT/);
    assert.throws(() => rules.validateImageBatch(Array(51).fill(0)), /IMAGE_BATCH_LIMIT/);
    assert.throws(() => rules.validateImageBatch([31 * 1024 * 1024]), /IMAGE_FILE_LIMIT/);
    assert.throws(() => rules.validateImageBatch(Array(4).fill(30 * 1024 * 1024)), /IMAGE_BATCH_BYTES_LIMIT/);
    rules.validateImageBatchBytes(100 * 1024 * 1024);
    assert.throws(() => rules.validateImageBatchBytes(100 * 1024 * 1024 + 1), /IMAGE_BATCH_BYTES_LIMIT/);
    assert.equal(rules.sanitizeImagePrefix(' ..私の/画像?.png '), '私の_画像_');
    assert.equal(rules.sanitizeImagePrefix('  '), 'image');
    assert.equal(rules.sanitizeImagePrefix('photo.jpeg'), 'photo');
    assert.equal(rules.sanitizeImagePrefix('a'.repeat(200)).length, 100);
});

test('size reporting distinguishes growth and unchanged size, including zero-byte output', () => {
    assert.equal(rules.getSizeChange(100, 50), 50);
    assert.equal(rules.getSizeChange(100, 150), -50);
    assert.equal(rules.getSizeChange(100, 100), 0);
    assert.equal(rules.getSizeChange(100, 0), 100);
    assert.equal(rules.getSizeChange(undefined, 100), null);
    assert.equal(rules.getSizeChange(100, NaN), null);
    const translate = (key, percent) => `${key}:${percent}`;
    assert.match(rules.getCompressionSizeText(100, 150, translate), /sizeIncreased:50/);
    assert.match(rules.getCompressionSizeText(100, 100, translate), /sizeUnchanged:0/);
    assert.equal(rules.getCompressionSizeText(0, 100, translate), '');
});

function browserHarness({ unsupported = false, outputBytes } = {}) {
    const urls = new Map();
    const canvases = [];
    let id = 0;
    const URL = {
        createObjectURL: (blob) => { const url = `blob:${++id}`; urls.set(url, blob); return url; },
        revokeObjectURL: (url) => urls.delete(url),
    };
    class Image {
        set src(url) {
            const file = urls.get(url);
            this.naturalWidth = file.width || 4000;
            this.naturalHeight = file.height || 3000;
            if (file.corrupt) this.onerror();
            else this.onload();
        }
    }
    const document = {
        createElement() {
            const canvas = {
                width: 0, height: 0,
                getContext: () => ({ fillRect() {}, clearRect() {}, drawImage() {} }),
                toBlob(callback, mime) {
                    const type = unsupported ? 'image/png' : mime;
                    callback(outputBytes
                        ? { size: outputBytes, type }
                        : new Blob([new Uint8Array(1024)], { type }));
                },
            };
            canvases.push(canvas);
            return canvas;
        },
    };
    const utils = load('web-app/src/pdfUtils.ts', {
        '../../shared/imageCompression': rules,
    }, { URL, Image, document });
    return { utils, urls, canvases };
}

test('web: resize, sanitize filenames, preserve metadata, release input URL and canvas buffer', async () => {
    const { utils, urls, canvases } = browserHarness();
    const progress = [];
    const result = await utils.compressImagesWeb(
        [{ name: '写真.jpg', size: 2000, width: 3000, height: 4000 }],
        'jpeg', 85, 500, 'my/image.jpg', (current, total) => progress.push([current, total])
    );
    assert.equal(result.success, true);
    assert.equal(result.images[0].width, 375);
    assert.equal(result.images[0].height, 500);
    assert.equal(result.images[0].filename, 'my_image_1.jpg');
    assert.equal(result.images[0].originalSize, 2000);
    assert.equal(result.images[0].size, 1024);
    assert.equal(result.images[0].mimeType, 'image/jpeg');
    assert.deepEqual(progress, [[1, 1]]);
    assert.equal(urls.size, 1); // only the result remains
    assert.equal(canvases[0].width, 0);
    assert.equal(canvases[0].height, 0);
});

test('web: a corrupt image rolls back earlier results and releases all object URLs', async () => {
    const { utils, urls } = browserHarness();
    const result = await utils.compressImagesWeb(
        [{ name: 'ok.jpg', size: 2000 }, { name: 'bad.jpg', size: 100, corrupt: true }],
        'jpeg', 85, 500, 'image'
    );
    assert.equal(result.success, false);
    assert.equal(urls.size, 0);
});

test('web: unsupported codec is not silently changed; oversize files are rejected before decode', async () => {
    const { utils, urls } = browserHarness({ unsupported: true });
    const fallback = await utils.compressImagesWeb([{ size: 2000 }], 'webp', 85, 500, 'image');
    assert.equal(fallback.error, 'IMAGE_FORMAT_UNSUPPORTED');
    assert.equal(urls.size, 0);
    const large = await utils.compressImagesWeb([{ size: 31 * 1024 * 1024 }], 'jpeg', 85, 500, 'image');
    assert.equal(large.error, 'IMAGE_FILE_LIMIT');
    assert.equal(urls.size, 0);
});

test('web: aborts when retained output exceeds the batch memory budget', async () => {
    const { utils, urls } = browserHarness({ outputBytes: 60 * 1024 * 1024 });
    const result = await utils.compressImagesWeb([{ size: 2000 }, { size: 2000 }], 'png', 100, 0, 'image');
    assert.equal(result.error, 'IMAGE_BATCH_BYTES_LIMIT');
    assert.equal(urls.size, 0);
});

function nativeHarness({ unsupported = false, invalidSize = false, outputBytes = 1000 } = {}) {
    const calls = [];
    const deleted = [];
    const files = new Map([['source%bad.jpg', { size: 2000 }]]);
    let id = 0;
    const FileSystem = {
        documentDirectory: 'file:///documents/',
        makeDirectoryAsync: async () => {},
        getInfoAsync: async (uri) => ({ exists: files.has(uri), ...files.get(uri) }),
        copyAsync: async ({ from, to }) => files.set(to, files.get(from)),
        deleteAsync: async (uri) => { deleted.push(uri); files.delete(uri); },
    };
    const utils = load('utils/pdfUtils.ts', {
        '../shared/imageCompression': rules,
        'expo-file-system/legacy': FileSystem,
        'react-native': { Image: { getSize: (_uri, success, failure) => {
            if (invalidSize) failure(new Error('decode failed'));
            else success(3000, 4000);
        } } },
        'expo-image-manipulator': {
            SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
            manipulateAsync: async (uri, actions, options) => {
                calls.push({ uri, actions, options });
                if (unsupported) throw new Error('unsupported codec');
                const output = `file:///cache/${++id}.jpg`;
                files.set(output, { size: outputBytes });
                return { uri: output, ...actions[0]?.resize };
            },
        },
    });
    return { utils, calls, deleted };
}

test('native: same resize rule, no malformed URI decoding crash, and temporary output cleanup', async () => {
    const { utils, calls, deleted } = nativeHarness();
    const result = await utils.compressImages(['source%bad.jpg'], 'jpeg', 85, 500, 'my/image.jpg');
    assert.equal(result.success, true);
    assert.equal(result.images[0].width, 375);
    assert.equal(result.images[0].height, 500);
    assert.equal(result.images[0].size, 1000);
    assert.equal(result.images[0].filename, 'my_image_1.jpg');
    assert.equal(calls[0].options.compress, 0.85);
    assert.equal(deleted.length, 1);
});

test('native: unsupported WebP does not silently lose transparency by switching to JPEG', async () => {
    const { utils, calls, deleted } = nativeHarness({ unsupported: true });
    const result = await utils.compressImages(['source%bad.jpg'], 'webp', 85, 500, 'image');
    assert.equal(result.success, false);
    assert.equal(result.error, 'IMAGE_FORMAT_UNSUPPORTED');
    assert.equal(calls.length, 1);
    assert.match(deleted[0], /compressed_images_/);
});

test('native: failed dimensions do not bypass resize and memory limits', async () => {
    const { utils, calls } = nativeHarness({ invalidSize: true });
    const result = await utils.compressImages(['source%bad.jpg'], 'jpeg', 85, 500, 'image');
    assert.equal(result.success, false);
    assert.equal(calls.length, 0);
});

test('native: aborts oversized output and cleans its export directory', async () => {
    const { utils, deleted } = nativeHarness({ outputBytes: 101 * 1024 * 1024 });
    const result = await utils.compressImages(['source%bad.jpg'], 'png', 100, 0, 'image');
    assert.equal(result.error, 'IMAGE_BATCH_BYTES_LIMIT');
    assert.ok(deleted.some((uri) => uri.includes('compressed_images_')));
});

test('Japanese and English new keys stay aligned and result count template is replaced', () => {
    for (const lang of ['ja', 'en']) {
        const strings = JSON.parse(fs.readFileSync(path.join(root, `i18n/locales/${lang}.json`), 'utf8'));
        for (const key of ['compressionHint', 'sizeIncreased', 'sizeUnchanged', 'compressionUnsupported']) {
            assert.equal(typeof strings[key], 'string');
        }
        assert.equal(strings.imagesCompressedCount.replace('{{count}}', '2').includes('{{count}}'), false);
    }
});
