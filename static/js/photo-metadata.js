// Read only known metadata structures, never search the compressed image for strings.
// The default report is masked. Only the local inspector opts in to original values.
(() => {
    "use strict";
    const view = data => new DataView(data.buffer, data.byteOffset, data.byteLength);
    const decoder = new TextDecoder();
    const text = data => decoder.decode(data.subarray(0, 256)).replace(/\0/g, "").trim();
    const nameAt = (data, offset) => String.fromCharCode(...data.subarray(offset, offset + 4));
    const order = ["gps", "location", "bodySerial", "lensSerial", "camera", "lens", "time",
        "author", "software", "comment", "thumbnail", "history", "other", "tail"];
    const exifKeys = {
        270: "comment", 271: "camera", 272: "camera", 305: "software", 306: "time",
        315: "author", 33432: "author", 36867: "time", 36868: "time", 37510: "comment",
        40091: "comment", 40092: "comment", 40093: "author", 40094: "comment", 40095: "comment",
        42016: "other", 42032: "author", 42033: "bodySerial", 42036: "lens", 42037: "lensSerial"
    };
    const textKeys = new Map(Object.entries({
        gpslatitude: "gps", gpslongitude: "gps", location: "location", city: "location",
        sublocation: "location", country: "location", state: "location",
        bodyserialnumber: "bodySerial", serialnumber: "bodySerial", lensserialnumber: "lensSerial",
        make: "camera", model: "camera", lens: "lens", lensmodel: "lens",
        datetimeoriginal: "time", datecreated: "time", createdate: "time", "creation time": "time",
        creator: "author", ownername: "author", cameraownername: "author", author: "author",
        copyright: "author", artist: "author", rights: "author", creatortool: "software",
        software: "software", history: "history", documentancestors: "history",
        description: "comment", comment: "comment", title: "comment", usercomment: "comment",
        imageuniqueid: "other", documentid: "other", instanceid: "other", thumbnails: "thumbnail"
    }));

    function mask(key, value) {
        if (key === "bodySerial" || key === "lensSerial") {
            const id = value.replace(/[^A-Za-z0-9]/g, "");
            return id.length > 7 ? id.slice(0, 2) + "••••" + id.slice(-2) : "••••";
        }
        if (key === "author") return "••••";
        if (key === "time") {
            const match = /^(\d{4})[:/-]?(0[1-9]|1[0-2])/.exec(value);
            return match ? match[1] + "-" + match[2] : "";
        }
        if (["camera", "lens", "software"].includes(key)) {
            // Avoid paths, markup, control characters and identifier-like strings.
            if (/^[\p{L}\d .,+()/-]{1,56}$/u.test(value) && !/\d{7}|:|\/.*\//.test(value)) return value;
        }
        return "";
    }

    function inspect(bytes, mime, {details = false} = {}) {
        const items = new Map();
        const entries = [];
        let partial = false;
        let budget = 2 * 1024 * 1024;
        // Bounded fallback for tags the detailed parser cannot decode. Values are
        // untrusted plain text; never interpolate them into HTML or URLs.
        function record(key, source, name, value) {
            if (!details || !key || !value) return;
            if (entries.length >= 512) { partial = true; return; }
            if (value instanceof Uint8Array) {
                const hex = Array.from(value.subarray(0, 16), x => x.toString(16).padStart(2, "0")).join(" ");
                value = value.length + " B · " + hex + (value.length > 16 ? " …" : "");
            }
            entries.push({key, source, name, value});
        }
        function original(data, encoding = "utf-8") {
            if (!details) return "";
            if (entries.length >= 512) { partial = true; return ""; }
            const reader = encoding === "utf-8" ? decoder : new TextDecoder(encoding);
            const value = reader.decode(data.subarray(0, 4096)).replace(/\0+$/, "").trim();
            return value + (data.length > 4096 ? "…" : "");
        }
        function add(key, value = "", preferred = false) {
            if (key && (!items.has(key) || preferred)) items.set(key, mask(key, value));
        }
        function limit(n) {
            budget -= n;
            if (budget < 0) throw new RangeError("Inspection limit");
        }
        function checked(data, at, n) {
            if (at + n > data.length) throw new RangeError("Truncated metadata");
            return data.subarray(at, at + n);
        }

        function exif(data) {
            if (nameAt(data, 0) === "Exif") data = data.subarray(6);
            const v = view(data);
            const le = v.getUint16(0) === 0x4949;
            const u16 = i => v.getUint16(i, le);
            const u32 = i => v.getUint32(i, le);
            if ((!le && u16(0) !== 0x4d4d) || u16(2) !== 42) { partial = true; return; }
            const seen = new Set();
            function directory(offset, kind) {
                if (!offset) return;
                if (seen.has(offset) || seen.size >= 8) { partial = true; return; }
                seen.add(offset);
                const count = u16(offset);
                if (count > 1024) { partial = true; return; }
                let thumb = 0, length = 0;
                for (let i = 0; i < count; i++) {
                    const p = offset + 2 + i * 12;
                    const tag = u16(p), type = u16(p + 2), n = u32(p + 4), value = u32(p + 8);
                    if (!n) continue;
                    if (kind === "gps") {
                        if ((tag === 2 || tag === 4) && type === 5 && n === 3 && value + 24 <= data.length && u32(value + 4)) {
                            add("gps");
                            if (details) {
                                const dms = [0, 8, 16].map(i => u32(value+i) + "/" + u32(value+i+4));
                                record("gps", "EXIF", tag === 2 ? "GPSLatitude" : "GPSLongitude", dms.join(", "));
                            }
                        }
                        if ((tag === 1 || tag === 3) && type === 2 && n === 2) {
                            const ref = text(data.subarray(p + 8, p + 10));
                            if (tag === 1 ? /^[NS]$/.test(ref) : /^[EW]$/.test(ref)) {
                                record("gps", "EXIF", tag === 1 ? "GPSLatitudeRef" : "GPSLongitudeRef", ref);
                            }
                        }
                        continue;
                    }
                    if (kind === "thumb") {
                        if (tag === 513) thumb = value;
                        if (tag === 514) length = value;
                        continue;
                    }
                    if (tag === 34665 || tag === 34853) {
                        directory(value, tag === 34853 ? "gps" : "exif");
                        continue;
                    }
                    if (tag === 37500) {
                        add("other");
                        const at = n <= 4 ? p + 8 : value;
                        if (type === 7 && at + n <= data.length) record("other", "EXIF", "MakerNote", data.subarray(at, at + n));
                        continue;
                    }
                    const key = exifKeys[tag];
                    if (!key || ![1, 2, 7].includes(type)) continue;
                    const at = n <= 4 ? p + 8 : value;
                    if (at + n > data.length) { partial = true; continue; }
                    const raw = data.subarray(at, at + n);
                    const header = tag === 37510 && /^(ASCII|UNICODE|JIS)/.exec(text(raw));
                    const payload = header ? raw.subarray(8) : raw;
                    const s = text(payload.subarray(0, header ? 248 : 256));
                    if (!s) continue;
                    add(key, s, tag === 272 || tag === 36867);
                    const encoding = tag >= 40091 && tag <= 40095 ? "utf-16le" :
                        header && header[0] === "UNICODE" ? (le ? "utf-16le" : "utf-16be") : "utf-8";
                    record(key, "EXIF", "0x" + tag.toString(16).toUpperCase().padStart(4, "0"), original(payload, encoding));
                }
                if (thumb && length && thumb + length <= data.length) {
                    add("thumbnail");
                    record("thumbnail", "EXIF", "JPEGInterchangeFormatLength", length + " B");
                }
                if (kind === "main") directory(u32(offset + 2 + count * 12), "thumb");
            }
            directory(u32(4), "main");
        }

        function xmp(data) {
            // Bounded extraction of common XMP attributes, elements and RDF lists.
            // No XML processing, entity expansion, external references or DOM insertion.
            const xml = decoder.decode(data);
            const pattern = /(?:<|\s)[\w.-]{1,32}:([\w.-]{1,40})(?=[\s=>])/g;
            for (const match of xml.matchAll(pattern)) {
                const name = match[1].toLowerCase();
                const key = textKeys.get(name);
                if (!key) continue;
                const start = match.index + match[0].length;
                const tail = xml.slice(start, start + 512);
                const value = match[0][0] === "<"
                    ? /^(?:\s[^<>]{0,200})?>([^<>]{0,256})/.exec(tail)
                    : /^\s*=\s*["']([^"']{1,256})["']/.exec(tail);
                if (!value) continue;
                const s = value[1].trim();
                const tagName = match[0].slice(1);
                if (s) {
                    add(key, s, name === "datetimeoriginal" || name === "model");
                    const truncated = match[0][0] === "<" && value[1].length === 256 && tail[value[0].length] !== "<";
                    record(key, "XMP", tagName, s + (truncated ? "…" : ""));
                }
                else if (["history", "author", "comment", "thumbnail"].includes(key)) {
                    const list = tail.slice(value[0].length);
                    const first = /^\s*<rdf:(?:Seq|Bag|Alt)>\s*<rdf:li(?:\s[^<>]{0,200})?>\s*([^<\s][^<]*)/.exec(list);
                    if (first) {
                        add(key);
                        record(key, "XMP", tagName, first[1].trim() + (first[0].length === list.length ? "…" : ""));
                    } else if (key === "history" && /^\s*<rdf:Seq>\s*<rdf:li\b/.test(list)) {
                        add(key);
                        const action = /\bstEvt:action=["']([^"']+)["']/.exec(list);
                        if (action) record(key, "XMP", "stEvt:action", action[1]);
                    }
                }
            }
        }

        function iptc(data) {
            const labels = {5:"comment", 25:"comment", 55:"time", 80:"author", 90:"location",
                92:"location", 95:"location", 101:"location", 110:"author", 116:"author", 120:"comment"};
            const v = view(data);
            for (let i = 0; i + 5 <= data.length && data[i] === 0x1c;) {
                const size = v.getUint16(i + 3);
                if (size >= 0x8000) { partial = true; return; }
                const payload = checked(data, i + 5, size);
                const s = text(payload);
                const id = data[i+2];
                if (data[i+1] === 2 && labels[id] && s) {
                    add(labels[id], s);
                    record(labels[id], "IPTC", "2:" + id, original(payload));
                }
                i += 5 + size;
            }
        }

        function photoshop(data) {
            const v = view(data);
            for (let i = 14; i + 12 <= data.length && nameAt(data, i) === "8BIM";) {
                const id = v.getUint16(i + 4);
                const nameSize = data[i + 6] + 1;
                const p = i + 6 + nameSize + (nameSize & 1);
                const size = v.getUint32(p);
                const block = checked(data, p + 4, size);
                if (id === 0x0404) iptc(block);
                if (id === 0x0424) xmp(block);
                if ((id === 0x0409 || id === 0x040c) && size > 28) {
                    add("thumbnail");
                    record("thumbnail", "Photoshop", "Thumbnail", (size - 28) + " B");
                }
                i = p + 4 + size + (size & 1);
            }
        }

        function jpeg() {
            const v = view(bytes);
            if (v.getUint16(0) !== 0xffd8) { partial = true; return; }
            let i = 2;
            while (i < bytes.length && bytes[i] === 0xff) {
                limit(16);
                while (bytes[i] === 0xff) i++;
                const marker = bytes[i++];
                if (marker === 0xd9) {
                    if (i < bytes.length) {
                        add("tail");
                        record("tail", "JPEG", "After EOI", bytes.subarray(i));
                    }
                    return;
                }
                const size = v.getUint16(i);
                if (size < 2) break;
                const block = checked(bytes, i + 2, size - 2);
                i += size;
                if (marker >= 0xe0) {
                    limit(size);
                    const signature = nameAt(block, 0);
                    if (marker === 0xe1 && signature === "Exif") exif(block);
                    else if (marker === 0xe1 && text(block).startsWith("http://ns.adobe.com/xap/1.0/")) xmp(block.subarray(29));
                    else if (marker === 0xe1) partial = true;
                    else if (marker === 0xed && signature === "Phot") photoshop(block);
                    else if (marker === 0xfe && text(block)) {
                        add("comment");
                        record("comment", "JPEG", "COM", original(block));
                    } else if (marker === 0xe0 && signature === "JFIF" && block[12] && block[13]) {
                        add("thumbnail");
                        const size = 3 * block[12] * block[13];
                        if (block.length >= size + 14) record("thumbnail", "JPEG", "JFIF Thumbnail", size + " B");
                    }
                }
                if (marker === 0xda) {
                    // Stuffed FF bytes and restart markers are inside the scan.
                    while (i < bytes.length) {
                        i = bytes.indexOf(0xff, i);
                        if (i < 0) { partial = true; return; }
                        const next = bytes[i+1];
                        if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
                        i += 2;
                    }
                }
            }
            partial = true;
        }

        function pngText(block, type) {
            const zero = block.indexOf(0);
            if (zero < 1 || zero > 79) { partial = true; return; }
            const keyword = text(block.subarray(0, zero));
            const name = keyword.toLowerCase();
            let p = zero + 1;
            const compressed = type === "zTXt" || (type === "iTXt" && block[p]);
            if (type === "iTXt") {
                p += 2;
                for (let i = 0; i < 2; i++) {
                    p = block.indexOf(0, p) + 1;
                    if (!p) { partial = true; return; }
                }
            }
            if (p >= block.length) return;
            if (name === "xml:com.adobe.xmp") {
                if (compressed) partial = true;
                else xmp(block.subarray(p));
            } else {
                const payload = block.subarray(p);
                const s = compressed ? "" : text(payload);
                const key = textKeys.get(name) || "other";
                if (compressed || s) {
                    add(key, s);
                    record(key, "PNG", keyword, compressed ? payload : original(payload, type === "tEXt" ? "latin1" : "utf-8"));
                }
            }
        }

        function chunks(webp) {
            const v = view(bytes);
            let i = webp ? 12 : 8;
            const end = webp ? 8 + v.getUint32(4, true) : bytes.length;
            if (webp ? nameAt(bytes, 8) !== "WEBP" : v.getUint32(0) !== 0x89504e47) {
                partial = true;
                return;
            }
            while (i + 8 <= end) {
                limit(16);
                const size = v.getUint32(i + (webp ? 4 : 0), webp);
                const type = nameAt(bytes, i + (webp ? 0 : 4));
                const block = checked(bytes, i + 8, size);
                i += size + (webp ? 8 + (size & 1) : 12);
                if (type === "IEND" && !webp) break;
                if (!["eXIf", "EXIF", "XMP ", "tEXt", "zTXt", "iTXt", "tIME"].includes(type)) continue;
                limit(size);
                if (type === "EXIF" || type === "eXIf") exif(block);
                else if (type === "XMP ") xmp(block);
                else if (type === "tIME") {
                    add("history");
                    if (size === 7) {
                        const [month, day, h, m, s] = Array.from(block.subarray(2), x => String(x).padStart(2, "0"));
                        record("history", "PNG", type, view(block).getUint16(0) + `-${month}-${day} ${h}:${m}:${s} UTC`);
                    }
                }
                else pngText(block, type);
            }
            if (i < bytes.length) {
                add("tail");
                record("tail", webp ? "WebP" : "PNG", webp ? "After RIFF" : "After IEND", bytes.subarray(i));
            }
            if (i > bytes.length || (webp && i !== end) || (!webp && nameAt(bytes, i - 8) !== "IEND")) partial = true;
        }

        // HEIF and AVIF store EXIF/XMP as numbered items. Follow the declared
        // extents, never mistake patterns inside the image stream for metadata.
        function heif() {
            function* boxes(data, offset) {
                const v = view(data);
                while (offset < data.length) {
                    limit(16);
                    const size = v.getUint32(offset);
                    if (size < 8) throw new RangeError("Unrecognized box");
                    yield [nameAt(data, offset + 4), checked(data, offset + 8, size - 8)];
                    offset += size;
                }
            }
            let info, locations;
            for (const [name, box] of boxes(bytes, 0)) {
                if (name !== "meta") continue;
                for (const [kind, item] of boxes(box, 4)) {
                    if (kind === "iinf") info = item;
                    if (kind === "iloc") locations = item;
                }
            }
            if (!info || !locations || locations[0] > 2) { partial = true; return; }
            const targets = new Map();
            for (const [type, item] of boxes(info, info[0] ? 8 : 6)) {
                if (type !== "infe" || ![2, 3].includes(item[0])) { partial = true; continue; }
                const id = item[0] === 2 ? view(item).getUint16(4) : view(item).getUint32(4);
                const kind = nameAt(item, item[0] === 2 ? 8 : 10);
                if (kind === "Exif") targets.set(id, "exif");
                if (kind === "mime") {
                    if (/application\/rdf\+xml|application\/xmp\+xml/.test(text(item))) targets.set(id, "xmp");
                    else partial = true;
                }
            }
            const v = view(locations);
            let p = 6;
            function read(length) {
                if (!length) return 0;
                if (![2, 4, 8].includes(length)) throw new RangeError("Unrecognized item size");
                p += length;
                if (length === 8 && v.getUint32(p-8)) throw new RangeError("Item offset too large");
                return length === 2 ? v.getUint16(p-2) : v.getUint32(p-4);
            }
            const version = locations[0], idSize = version === 2 ? 4 : 2;
            const count = read(idSize);
            for (let i = 0; i < count && targets.size; i++) {
                const id = read(idSize), method = version ? read(2) : 0, reference = read(2);
                const base = read(locations[5] >> 4), extents = read(2);
                limit(16 + extents * 8);
                for (let j = 0; j < extents; j++) {
                    if (version) read(locations[5] & 15);
                    const at = base + read(locations[4] >> 4), size = read(locations[4] & 15);
                    if (!targets.has(id) || method || reference || extents !== 1 || !size) continue;
                    limit(size);
                    const data = checked(bytes, at, size);
                    if (targets.get(id) === "exif") exif(data.subarray(4 + view(data).getUint32(0)));
                    else xmp(data);
                    targets.delete(id);
                }
            }
            if (targets.size) partial = true;
        }

        try {
            if (mime === "image/jpeg") jpeg();
            else if (mime === "image/png" || mime === "image/webp") chunks(mime === "image/webp");
            else if (mime === "image/heic" || mime === "image/avif") heif();
            else partial = true;
        } catch {
            partial = true;
        }
        const findings = order.filter(key => items.has(key)).map(key => ({key, value: items.get(key)}));
        return details ? { findings, partial, entries } : { findings, partial };
    }

    if (typeof module !== "undefined") module.exports = { inspect };
    else window.photoMetadata = { inspect };
})();
