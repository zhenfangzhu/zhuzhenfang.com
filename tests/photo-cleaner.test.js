const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { identify, checkSize, cleanExport, verifyExport } = require('../static/js/photo-codec.js');

function bytes(...pieces) {
    return Buffer.concat(pieces.map(piece => Buffer.from(piece)));
}

const jpeg = [0xff, 0xd8];
const eoi = [0xff, 0xd9];
const frame = [0xff, 0xc2, 0, 11, 8, 0, 32, 0, 60, 1, 1, 17, 0];
const scan = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 0, 0, 20, 0xff, 0, 0x31, 0xff, 0xd0, 0x45];
const png = [137, 80, 78, 71, 13, 10, 26, 10];
const header = chunk('IHDR', [0, 0, 0, 60, 0, 0, 0, 32, 8, 6, 0, 0, 0]);

// These tests exercise the byte filter only. The browser validates actual pixels.
function chunk(type, data = []) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return bytes(length, type, data, [0, 0, 0, 0]);
}

async function filtered(original, type) {
    const output = await cleanExport(new Blob([original], {type}));
    assert.equal(output.type, type);
    assert.equal(await verifyExport(output), true);
    return Buffer.from(await output.arrayBuffer());
}

test('JPEG output omits all app segments, comments and trailing data across scans', async () => {
    const extra = [];
    for (let marker = 0xe0; marker <= 0xef; marker++) extra.push(0xff, marker, 0, 4, 0xff, 0xd9);
    const input = bytes(jpeg, extra, frame, scan, [0xff, 0xfe, 0, 9], 'PRIVATE', extra, scan, eoi, 'TRAILER');
    assert.equal(identify(input), 'image/jpeg');
    assert.deepEqual(await filtered(input, 'image/jpeg'), bytes(jpeg, frame, scan, scan, eoi));
});

test('PNG output drops EXIF, text, color profiles, times and unknown ancillary chunks', async () => {
    const payload = chunk('IDAT', [1, 2, 3]);
    const end = chunk('IEND');
    const tags = ['eXIf', 'tEXt', 'zTXt', 'iTXt', 'iCCP', 'tIME', 'pHYs', 'aaAz'];
    const input = bytes(png, header, ...tags.map(t => chunk(t, 'GPS')), payload, end, 'PRIVATE');
    assert.equal(identify(input), 'image/png');
    assert.deepEqual(await filtered(input, 'image/png'), bytes(png, header, payload, end));
});

test('PNG keeps indexed transparency and multiple image data chunks', async () => {
    const indexed = Buffer.from(header);
    indexed[17] = 3;
    const input = bytes(png, indexed, chunk('PLTE', [1, 2, 3]), chunk('tRNS', [128]),
        chunk('IDAT', [4]), chunk('IDAT', [5]), chunk('IEND'));
    assert.deepEqual(await filtered(input, 'image/png'), input);
});

test('incomplete, unexpected or mismatched exports are rejected', async () => {
    const jpg = bytes(jpeg, frame, scan);
    const incomplete = bytes(png, header, chunk('IDAT'));
    for (const [input, type] of [[jpg, 'image/jpeg'], [bytes(jpg, eoi), 'image/png'],
        [bytes(jpeg, frame, eoi), 'image/jpeg'], [incomplete, 'image/png'],
        [bytes(png, header, chunk('IEND')), 'image/png'], [Buffer.alloc(0), 'image/webp']]) {
        await assert.rejects(filtered(input, type), /invalid/);
        assert.equal(await verifyExport(new Blob([input], {type})), false);
    }
});

test('verification rejects JPEG comments, application markers and bytes after EOI', async () => {
    const type = 'image/jpeg';
    for (const marker of [0xe0, 0xe1, 0xed, 0xef, 0xfe]) {
        const segment = [0xff, marker, 0, 9];
        const input = bytes(jpeg, frame, scan, segment, 'PRIVATE', scan, eoi);
        assert.equal(await verifyExport(new Blob([input], {type})), false);
    }
    const trailer = bytes(jpeg, frame, scan, eoi, 'PRIVATE');
    assert.equal(await verifyExport(new Blob([trailer], {type})), false);
});

test('verification rejects PNG metadata, invalid termination and extra bytes', async () => {
    const image = bytes(png, header, chunk('IDAT', [1]));
    const end = chunk('IEND');
    for (const suffix of [bytes(end, 'PRIVATE'), bytes(chunk('IEND', 'PRIVATE'), end),
        bytes(header, end), bytes(chunk('tEXt', 'PRIVATE'), end), bytes(chunk('eXIf', 'PRIVATE'), end)]) {
        assert.equal(await verifyExport(new Blob([image, suffix], {type: 'image/png'})), false);
    }
});

test('verification fails closed when the exported bytes cannot be read', async () => {
    assert.equal(await verifyExport({async arrayBuffer() { throw new Error('unavailable'); }}), false);
});

test('static formats are recognized from bytes and animated input is blocked', () => {
    const container = brand => bytes([0, 0, 0, 24], 'ftyp', brand, Buffer.alloc(12));
    const webp = flags => bytes('RIFF', [22, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, flags], Buffer.alloc(9));
    assert.equal(identify(webp(16)), 'image/webp');
    assert.equal(identify(container('avif')), 'image/avif');
    assert.equal(identify(container('heic')), 'image/heic');
    for (const animated of [webp(2), container('avis'), bytes(png, header, chunk('acTL'))]) {
        assert.throws(() => identify(animated), /animated/);
    }
    assert.throws(() => identify(bytes('<svg></svg>')), /format/);
    assert.throws(() => identify(bytes(jpeg, [0xff, 0xe1, 0xff, 0xff])), /invalid/);
});

test('rejects empty, excessive or oversized dimensions before allocating a canvas', () => {
    assert.throws(() => checkSize(1, 0), /invalid/);
    assert.throws(() => checkSize(8000, 7000), /size/);
    assert.throws(() => checkSize(1, 20000), /size/);
    assert.doesNotThrow(() => checkSize(8064, 6048));
});

test('the photo page loads local code only and forbids network calls and form submissions', () => {
    const html = readFileSync(join(__dirname, '../photo-cleaner/index.html'), 'utf8');
    const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    for (const rule of ["default-src 'none'", "form-action 'none'", "connect-src 'none'", "img-src 'self' blob:"]) {
        assert.ok(policy.split('; ').includes(rule));
    }
    assert.doesNotMatch(html, /visit-stats|<form\b/);
    const bootstrap = html.match(/<script>([^<]+)<\/script>/)[1];
    const digest = createHash('sha256').update(bootstrap).digest('base64');
    assert.ok(policy.split('; ').includes("script-src 'self' 'sha256-" + digest + "'"));
    for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
        assert.match(src, /^\.\.\/static\/js\/(?:site-language|photo-cleaner|photo-details|photo-viewfinder)\.js\?v=\d+$/);
    }
});

test('local previews resolve the homepage and photo tool styles and scripts from the checkout', () => {
    const {pathToFileURL} = require('node:url');
    const {existsSync} = require('node:fs');
    const root = pathToFileURL(join(__dirname, '..') + '/');
    for (const path of ['index.html', 'zh/index.html', 'en/index.html', 'photo-cleaner/index.html']) {
        const file = new URL(path, root);
        const html = readFileSync(file, 'utf8');
        const resources = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:href|src)="([^"]+\.(?:css|js)\?[^"]+)"/g)];
        assert.equal(resources.length, path.startsWith('photo-cleaner/') ? 8 : 4);
        for (const [, ref] of resources) {
            const url = new URL(ref, file);
            assert.ok(url.href.startsWith(root.href + 'static/'), path + ' ' + ref);
            assert.ok(existsSync(url), url.href);
        }
    }
});

test('the five scan dependencies are local files loaded on demand, including for file previews', () => {
    const {pathToFileURL} = require('node:url');
    const {existsSync} = require('node:fs');
    const page = pathToFileURL(join(__dirname, '../photo-cleaner/index.html'));
    const html = readFileSync(page, 'utf8');
    const controller = readFileSync(join(__dirname, '../static/js/photo-cleaner.js'), 'utf8');
    const lazy = [...controller.matchAll(/"(\.\.\/static\/[^"]+\.js\?v=\d+)"/g)].map(m => m[1]);
    assert.deepEqual(lazy.map(ref => ref.split('/').pop().split('?')[0]).sort(), [
        'exif-reader.js', 'photo-codec.js', 'photo-inspector.js', 'photo-location.js', 'photo-metadata.js'
    ]);
    for (const ref of lazy) {
        assert.ok(!html.includes(ref.split('?')[0]), ref);
        assert.ok(existsSync(new URL(ref, page)), ref);
    }
});
