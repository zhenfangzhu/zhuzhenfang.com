const test = require("node:test");
const assert = require("node:assert/strict");
const {inspect} = require("../static/js/photo-metadata.js");

const bytes = (...parts) => Buffer.concat(parts.map(part => Buffer.from(part)));
const jpeg = (...parts) => bytes([0xff, 0xd8], ...parts, [0xff, 0xd9]);
function segment(marker, ...parts) {
    const block = bytes(...parts);
    const size = block.length + 2;
    return bytes([0xff, marker, size >> 8, size & 255], block);
}
function pngChunk(type, ...parts) {
    const block = bytes(...parts);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(block.length);
    return bytes(size, type, block, Buffer.alloc(4));
}
function png(...chunks) {
    return bytes([137, 80, 78, 71, 13, 10, 26, 10], ...chunks, pngChunk("IEND"));
}
function webp(type, body) {
    const length = Buffer.alloc(4);
    length.writeUInt32LE(body.length);
    const data = bytes("WEBP", type, length, body, Buffer.alloc(body.length & 1));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    return bytes("RIFF", size, data);
}

// Minimal little-endian TIFF with both inline and offset values, and nested IFDs.
function exif() {
    const block = Buffer.alloc(352);
    block.write("II");
    block.writeUInt16LE(42, 2);
    block.writeUInt32LE(8, 4);
    function directory(start, entries, next = 0) {
        block.writeUInt16LE(entries.length, start);
        entries.forEach(([id, type, count, value], index) => {
            const offset = start + 2 + index * 12;
            block.writeUInt16LE(id, offset);
            block.writeUInt16LE(type, offset + 2);
            block.writeUInt32LE(count, offset + 4);
            block.writeUInt32LE(value, offset + 8);
        });
        block.writeUInt32LE(next, start + 2 + entries.length * 12);
    }
    function ascii(id, offset, value) {
        block.write(value, offset);
        return [id, 2, value.length + 1, offset];
    }
    directory(8, [[34665, 4, 1, 80], [34853, 4, 1, 150], ascii(272, 208, "Camera Five"),
        ascii(315, 225, "Private Owner"), [274, 3, 1, 6]], 176);
    directory(80, [ascii(42033, 244, "1234567890"), ascii(42037, 260, "898989"),
        ascii(36867, 270, "2021:09:18 10:45:01"), ascii(42036, 292, "Test Lens")]);
    directory(150, [[2, 5, 3, 308]]);
    block.writeUInt32LE(27, 308);
    block.writeUInt32LE(1, 312);
    directory(176, [[513, 4, 1, 340], [514, 4, 1, 4]]);
    block.set([0xff, 0xd8, 0xff, 0xd9], 340);
    return block;
}

test("EXIF directory traversal masks serial numbers, coordinates, dates and authors across formats", () => {
    const data = exif();
    for (const [mime, file] of [
        ["image/jpeg", jpeg(segment(0xe1, "Exif\0\0", data))],
        ["image/png", png(pngChunk("eXIf", data))],
        ["image/webp", webp("EXIF", data)]
    ]) {
        const {findings, partial} = inspect(file, mime);
        assert.equal(partial, false);
        assert.deepEqual(Object.fromEntries(findings.map(x => [x.key, x.value])), {
            gps: "", camera: "Camera Five", lens: "Test Lens", bodySerial: "12••••90",
            lensSerial: "••••", time: "2021-09", author: "••••", thumbnail: ""
        });
    }
});

test("XMP attributes and RDF properties in JPEG, PNG and WebP are deduplicated and masked", () => {
    const packet = bytes('<rdf:Description aux:SerialNumber="1234000090" xmp:CreatorTool="Test Editor">',
        "<exif:GPSLongitude>120,12E</exif:GPSLongitude>",
        "<dc:creator><rdf:Seq><rdf:li>Private Owner</rdf:li></rdf:Seq></dc:creator>",
        "<xmpMM:History><rdf:Seq><rdf:li stEvt:action='saved'/></rdf:Seq></xmpMM:History></rdf:Description>");
    const app = segment(0xe1, "http://ns.adobe.com/xap/1.0/\0", packet);
    for (const [mime, file] of [
        ["image/jpeg", jpeg(app, app)],
        ["image/png", png(pngChunk("iTXt", "XML:com.adobe.xmp\0\0\0\0\0", packet))],
        ["image/webp", webp("XMP ", packet)]
    ]) {
        const {findings, partial} = inspect(file, mime);
        assert.equal(partial, false);
        assert.deepEqual(findings.map(item => item.key), ["gps", "bodySerial", "author", "software", "history"]);
        assert.doesNotMatch(JSON.stringify(findings), /120,12|12340000|Private Owner/);
    }
});

test("JPEG image bytes are skipped; actual IPTC, comments and trailer are reported", () => {
    const iptc = segment(0xed, "Photoshop 3.0\0", "8BIM", [4,4,0,0,0,0,0,10,0x1c,2,90,0,5], "Paris");
    const scan = segment(0xda, [1,1,0,0,0,0]);
    const compressed = bytes("Private", [255,0,255,208], "Exif\0\0");
    const file = bytes(jpeg(iptc, scan, compressed, segment(0xfe, "Comment"), scan, compressed), "Trailer");
    assert.deepEqual(inspect(file, "image/jpeg"), {
        partial: false, findings: ["location", "comment", "tail"].map(key => ({key, value: ""}))
    });
});

test("a plain image, orientation-only EXIF, dimensions and color tags do not inflate counts", () => {
    const orientation = bytes("Exif\0\0MM", [0,42,0,0,0,8,0,1,1,18,0,3,0,0,0,1,0,6,0,0,0,0,0,0]);
    const empty = {findings: [], partial: false};
    assert.deepEqual(inspect(jpeg(segment(0xe1, orientation)), "image/jpeg"), empty);
    assert.deepEqual(inspect(png(pngChunk("sRGB",[0]), pngChunk("IHDR",Buffer.alloc(13))), "image/png"), empty);
    assert.deepEqual(inspect(webp("VP8 ", Buffer.alloc(10)), "image/webp"), empty);
});

test("HEIF item offsets locate EXIF without reading private values into the report", () => {
    function box(type, ...payload) {
        const block = bytes(Buffer.alloc(4), type, ...payload);
        block.writeUInt32BE(block.length);
        return block;
    }
    const info = box("iinf", [0,0,0,0,0,1], box("infe", [2,0,0,0,0,2,0,0], "Exif\0"));
    const data = bytes([0,0,0,6], "Exif\0\0", exif());
    const extent = Buffer.alloc(8);
    extent.writeUInt32BE(data.length, 4);
    const meta = () => box("meta", Buffer.alloc(4), info,
        box("iloc", [0,0,0,0,0x44,0,0,1,0,2,0,0,0,1], extent));
    extent.writeUInt32BE(meta().length + 8);
    for (const mime of ["image/heic", "image/avif"]) {
        const result = inspect(bytes(meta(), box("mdat", data)), mime);
        assert.equal(result.partial, false);
        assert.ok(result.findings.some(row => row.key === "bodySerial"));
        assert.doesNotMatch(JSON.stringify(result), /1234567890|Private Owner/);
    }
    extent.writeUInt32BE(0xfffffff0);
    assert.equal(inspect(bytes(meta(), box("mdat", data)), "image/heic").partial, true);
});

test("unsupported, truncated and cyclic structures cannot yield a full inspection", () => {
    const cyclic = exif();
    cyclic.writeUInt32LE(8, 18);
    assert.ok(inspect(jpeg(segment(0xe1, "Exif\0\0", cyclic)), "image/jpeg").partial);
    for (const mime of ["image/jpeg", "image/png", "image/webp", "image/avif", "image/heic"]) {
        assert.ok(inspect(Buffer.alloc(2), mime).partial);
    }
    assert.ok(inspect(bytes([255, 216, 255, 225, 255, 255]), "image/jpeg").partial);
});

test("source values are opt-in and never replace the masked summary", () => {
    const iptc = segment(0xed, "Photoshop 3.0\0", "8BIM", [4,4,0,0,0,0,0,10,0x1c,2,90,0,5], "Paris");
    const xmp = segment(0xe1, "http://ns.adobe.com/xap/1.0/\0",
        '<rdf:Description exif:GPSLongitude="121,10E"><dc:creator><rdf:Seq>',
        "<rdf:li>Example</rdf:li></rdf:Seq></dc:creator></rdf:Description>");
    const data = bytes(jpeg(segment(0xe1, "Exif\0\0", exif()), xmp, iptc, segment(0xfe, "Hidden comment")), Buffer.alloc(40, 255));
    const masked = inspect(data, "image/jpeg");
    const {entries, ...summary} = inspect(data, "image/jpeg", {details:true});
    assert.deepEqual(masked, summary);
    assert.doesNotMatch(JSON.stringify(masked), /1234567890|Private Owner|Paris|Hidden comment|121,10E/);
    const values = Object.fromEntries(entries.map(({source, name, value}) => [source + "." + name, value]));
    assert.equal(values["EXIF.0xA431"], "1234567890");
    assert.equal(values["EXIF.0x013B"], "Private Owner");
    assert.equal(values["EXIF.JPEGInterchangeFormatLength"], "4 B");
    assert.equal(values["XMP.exif:GPSLongitude"], "121,10E");
    assert.equal(values["XMP.dc:creator"], "Example");
    assert.equal(values["IPTC.2:90"], "Paris");
    assert.equal(values["JPEG.COM"], "Hidden comment");
    assert.match(values["JPEG.After EOI"], /^40 B · (ff ){16}…$/);
});

test("PNG source text and binary previews are bounded, with explicit truncation", () => {
    const data = png(pngChunk("tEXt", "Author\0Andr", [233]), pngChunk("iTXt", "Comment\0\0\0\0\0中文"),
        pngChunk("tEXt", "Title\0", "x".repeat(5000)), pngChunk("tIME", [7, 232, 12, 8, 11, 30, 9]));
    const {entries} = inspect(data, "image/png", {details:true});
    assert.deepEqual(entries.map(entry => entry.value), ["André", "中文", "x".repeat(4096) + "…", "2024-12-08 11:30:09 UTC"]);
    const repeated = jpeg(...Array.from({length: 520}, () => segment(0xfe, "abc")));
    const report = inspect(repeated, "image/jpeg", {details:true});
    assert.equal(report.entries.length, 512);
    assert.equal(report.partial, true);
});
