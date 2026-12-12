// Pure byte-level checks. Only freshly encoded canvas output goes to cleanExport.
(() => {
    "use strict";

    const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
    const isPNG = bytes => pngSignature.every((b, i) => bytes[i] === b);
    const isJPEG = bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const fourCC = (bytes, i) => String.fromCharCode(bytes[i], bytes[i+1], bytes[i+2], bytes[i+3]);

    function checkSize(width, height) {
        if (!width || !height) throw new Error("invalid");
        if (width * height > 52_000_000 || Math.max(width, height) > 16384) throw new Error("size");
    }

    function* pngChunks(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        let start = 8;
        while (start + 12 <= bytes.length) {
            const type = fourCC(bytes, start + 4);
            const end = start + 12 + view.getUint32(start);
            if (end > bytes.length || (start === 8 && (type !== "IHDR" || end !== 33))) break;
            if ((type === "IHDR" && start !== 8) || (type === "IEND" && end !== start + 12)) break;
            yield { type, start, end };
            if (type === "IEND") return;
            start = end;
        }
        throw new Error("invalid");
    }

    // Never trust the extension or MIME supplied by a drag source or clipboard.
    function identify(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        if (isJPEG(bytes)) {
            let i = 2;
            while (i < bytes.length && bytes[i] === 0xff) {
                while (bytes[i] === 0xff) i++;
                const marker = bytes[i++];
                if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
                const length = view.getUint16(i);
                if (length < 2 || i + length > bytes.length) break;
                if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
                    checkSize(view.getUint16(i + 5), view.getUint16(i + 3));
                    return "image/jpeg";
                }
                i += length;
            }
            throw new Error("invalid");
        }
        if (isPNG(bytes)) {
            for (const chunk of pngChunks(bytes)) {
                if (chunk.type === "IHDR") checkSize(view.getUint32(16), view.getUint32(20));
                if (chunk.type === "acTL") throw new Error("animated");
            }
            return "image/png";
        }
        if (fourCC(bytes, 0) === "RIFF" && fourCC(bytes, 8) === "WEBP") {
            for (let i = 12; i + 8 <= bytes.length;) {
                const type = fourCC(bytes, i);
                const size = view.getUint32(i + 4, true);
                if (i + 8 + size > bytes.length) throw new Error("invalid");
                if (type === "ANIM" || type === "ANMF" || (type === "VP8X" && (bytes[i+8] & 2))) {
                    throw new Error("animated");
                }
                if (type === "VP8X" && size === 10) {
                    const dim = p => 1 + bytes[p] + 256 * bytes[p+1] + 65536 * bytes[p+2];
                    checkSize(dim(i+12), dim(i+15));
                }
                i += 8 + size + (size & 1);
            }
            return "image/webp";
        }
        if (fourCC(bytes, 4) === "ftyp") {
            const brand = fourCC(bytes, 8);
            if (["avis", "msf1", "hevc", "hevx"].includes(brand)) throw new Error("animated");
            if (brand === "avif") return "image/avif";
            if (["heic", "heix", "heif", "mif1"].includes(brand)) return "image/heic";
        }
        throw new Error("format");
    }

    function pngParts(bytes) {
        const parts = [bytes.subarray(0, 8)];
        let pixels = false;
        for (const {type, start, end} of pngChunks(bytes)) {
            if (type === "IDAT" && end > start + 12) pixels = true;
            if (["IHDR", "PLTE", "tRNS", "IDAT", "IEND"].includes(type)) {
                parts.push(bytes.subarray(start, end));
            }
        }
        if (!pixels) throw new Error("invalid");
        return parts;
    }

    // Keep coding tables, frame headers and entropy data. Skip APP0–15 and
    // comments even between scans. Nothing following the end marker is copied.
    function jpegParts(bytes) {
        const parts = [bytes.subarray(0, 2)];
        let i = 2, frame = false, scan = false;
        while (i < bytes.length && bytes[i] === 0xff) {
            while (bytes[i] === 0xff) i++;
            const start = i - 1;
            const marker = bytes[i++];
            if (marker === 0xd9 && frame && scan) {
                parts.push(bytes.subarray(start, i));
                return parts;
            }
            if (i + 2 > bytes.length) break;
            const size = bytes[i] * 256 + bytes[i+1];
            if (size < 2 || i + size > bytes.length) break;
            i += size;
            if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) continue;
            if (![0xc0, 0xc1, 0xc2, 0xc4, 0xda, 0xdb, 0xdd].includes(marker)) break;
            if (marker >= 0xc0 && marker <= 0xc2) frame = true;
            if (marker === 0xda) {
                scan = true;
                while (i < bytes.length) {
                    if (bytes[i] !== 0xff) { i++; continue; }
                    const next = bytes[i+1];
                    if (next === 0 || (next >= 0xd0 && next <= 0xd7)) i += 2;
                    else if (next === 0xff) i++;
                    else break;
                }
            }
            parts.push(bytes.subarray(start, i));
        }
        throw new Error("invalid");
    }

    function exportParts(bytes, type) {
        if (type === "image/png" && isPNG(bytes)) return pngParts(bytes);
        if (type === "image/jpeg" && isJPEG(bytes)) return jpegParts(bytes);
        throw new Error("invalid");
    }

    async function cleanExport(blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return new Blob(exportParts(bytes, blob.type), {type: blob.type});
    }

    async function verifyExport(blob) {
        try {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (identify(bytes) !== blob.type) return false;
            // Both filters return ordered, non-overlapping slices of the input.
            // Any omitted metadata or trailer leaves a gap in the byte count.
            const parts = exportParts(bytes, blob.type);
            return parts.reduce((total, part) => total + part.byteLength, 0) === bytes.byteLength;
        } catch {
            return false;
        }
    }

    const codec = { identify, checkSize, cleanExport, verifyExport };
    if (typeof module !== "undefined") module.exports = codec;
    else window.photoCodec = codec;
})();
