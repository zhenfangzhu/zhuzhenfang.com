// A detailed read is for the user. The independent byte-level export checks
// in photo-codec never rely on this library recognizing every possible tag.
(() => {
    "use strict";
    const groups = {
        exif: "EXIF", xmp: "XMP", iptc: "IPTC", file: "File", jfif: "JFIF",
        pngFile: "PNG", pngText: "PNG text", png: "PNG", riff: "WebP", makerNotes: "MakerNote",
        icc: "ICC", photoshop: "Photoshop", thumbnail: "Thumbnail", mpf: "MPF", composite: "Composite"
    };
    const keys = {
        gps: ["GPSLatitude", "GPSLongitude", "GPSAltitude", "GPSDestLatitude", "GPSDestLongitude"],
        location: ["City", "Sub-location", "Sublocation", "Location", "State", "Province/State", "Country", "Country/Primary Location Name", "LocationShown", "LocationCreated"],
        bodySerial: ["BodySerialNumber", "CameraSerialNumber", "SerialNumber", "InternalSerialNumber"],
        lensSerial: ["LensSerialNumber"],
        camera: ["Model", "Make", "CameraModelName", "CameraModel", "CameraType"],
        lens: ["LensModel", "Lens", "LensMake", "LensSpecification", "LensInfo", "LensID"],
        time: ["DateTimeOriginal", "DateTimeDigitized", "CreateDate", "DateCreated", "Date Created", "DateTime", "ModifyDate", "Creation Time", "MetadataDate"],
        author: ["Artist", "CameraOwnerName", "Creator", "Author", "By-line", "Copyright", "Copyright Notice", "Rights", "OwnerName", "XPAuthor", "Credit"],
        software: ["Software", "CreatorTool", "ProcessingSoftware", "HostComputer"],
        comment: ["UserComment", "ImageDescription", "Comment", "Title", "Description", "Caption/Abstract", "Object Name", "Keywords", "Subject", "XPTitle", "XPComment", "XPKeywords", "XPSubject"],
        thumbnail: ["JPEGInterchangeFormatLength", "Thumbnails"],
        history: ["History", "DocumentAncestors", "Modify Date"],
        shooting: ["ExposureTime", "FNumber", "ISOSpeedRatings", "PhotographicSensitivity", "FocalLength", "ExposureProgram", "ShutterSpeedValue", "ApertureValue", "Flash", "WhiteBalance"],
        other: ["ImageUniqueID", "DocumentID", "InstanceID", "OriginalDocumentID", "MakerNote"]
    };
    const index = new Map();
    for (const [key, names] of Object.entries(keys)) {
        names.forEach((name, priority) => index.set(name.toLowerCase(), {key, priority}));
    }

    // Output from the parser can contain arrays, rationals, nested XMP lists
    // and binary manufacturer data. Bound both individual values and the report.
    function format(value, state) {
        if (value == null) return "";
        if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer ||
            (Array.isArray(value) && value.length > 256 && typeof value[0] === "number")) {
            const data = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
            const length = data.byteLength ?? data.length;
            const prefix = Array.from(data.slice(0, 32), x => x.toString(16).padStart(2, "0")).join(" ");
            return length + " B · " + prefix + (length > 32 ? " …" : "");
        }
        if (typeof value === "object") {
            if (Array.isArray(value) && value.length === 1) return format(value[0], state);
            // Do not serialize whole embedded image buffers or computed base64 getters.
            let nodes = 0;
            try {
                value = JSON.stringify(value, (key, child) => {
                    if (++nodes > 2048) throw new RangeError();
                    if (key === "base64" || key === "image") return undefined;
                    if (child instanceof ArrayBuffer || ArrayBuffer.isView(child)) return format(child, state);
                    return typeof child === "string" ? clip(child, state) : child;
                });
            } catch { state.partial = true; return "…"; }
        }
        return clip(String(value), state);
    }
    function clip(s, state) {
        if (s.length > 65536) {
            state.partial = true;
            s = s.slice(0, 65536) + "…";
        }
        return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, "").trim();
    }

    // Empty RDF containers may still have a language attribute, e.g. a
    // blank copyright entry marked x-default. That isn't an author's name.
    function blank(value, depth = 0) {
        if (depth > 8) return false;
        if (Array.isArray(value)) return value.every(x => blank(x, depth + 1));
        if (value && typeof value === "object" && Object.hasOwn(value, "value")) {
            return blank(value.value, depth + 1);
        }
        return value == null || (typeof value === "string" && !value.trim());
    }

    function summarize(tags, report, file, locations) {
        const rows = [];
        const state = {partial:report.partial};
        const known = new Set();
        const best = new Map();
        const selected = new Map(report.findings.map(f => [f.key, f]));
        const values = new Map();
        let remaining = 2 * 1024 * 1024;
        function add(source, name, value, raw = "", key, priority = 0, id = "") {
            if (!value && !raw) return;
            if (rows.length >= 2048 || (remaining -= name.length + value.length + raw.length) < 0) {
                state.partial = true;
                return;
            }
            if (!value) value = raw;
            rows.push({source, name, value, raw:raw !== value ? raw : "", key, id});
            if (!key) return;
            // Summary animation receives only the original masked value, never a raw tag.
            if (!selected.has(key)) selected.set(key, {key, value:""});
            if ((best.get(key) ?? Infinity) > priority) {
                best.set(key, priority);
                values.set(key, value);
            }
        }
        add("File", "FileName", clip(file.name, state));
        add("File", "FileSize", file.size + " B");
        add("File", "MIMEType", file.type);
        if (file.lastModified && Number.isFinite(new Date(file.lastModified).getTime())) {
            add("File", "FileModifiedUTC", new Date(file.lastModified).toISOString());
        }
        if (file.width && file.height) add("File", "DisplaySize", file.width + " × " + file.height + " px");
        const thumb = tags.thumbnail || tags.Thumbnail;
        const thumbnail = thumb?.image;
        if (thumbnail?.byteLength) {
            add("Thumbnail", "EmbeddedImage", (thumb.type || "image") + " · " + thumbnail.byteLength + " B", "", "thumbnail", -1);
        }
        for (const [group, source] of Object.entries(groups)) {
            const entries = group === "thumbnail" ? thumb : tags[group];
            if (!entries) continue;
            for (const name of Object.keys(entries)) {
                if (remaining <= 0 || rows.length >= 2048) { state.partial = true; break; }
                if (group === "png" && (Object.hasOwn(tags.pngText || {}, name) || Object.hasOwn(tags.pngFile || {}, name))) continue;
                if (group === "thumbnail" && ["image","base64","type"].includes(name)) continue;
                if (name === "_raw" && group === "xmp") continue;
                const tag = entries[name];
                if (group === "xmp" && blank(tag)) continue;
                const raw = format(tag?.value ?? tag, state);
                if (raw === "<faulty value>" || raw === "NaN") {
                    state.partial = true;
                    continue;
                }
                let value = format(tag?.description, state);
                if (/(?:<faulty value>|^NaN$)/.test(value)) state.partial = true;
                if (["Unknown", "[object Object]", "undefined", "<faulty value>", "NaN"].includes(value)) value = "";
                if (value === "" && (!raw || raw === "[]" || raw === "{}")) continue;
                const id = Number.isInteger(tag?.id) ? "0x" + tag.id.toString(16).toUpperCase().padStart(4, "0") : "";
                const link = ["exif","xmp","iptc","makerNotes","pngText","png"].includes(group) ? index.get(name.toLowerCase()) : null;
                let key = link?.key;
                if (group === "pngText" && !key) key = "other";
                if (source === "EXIF" && id && (!value || value.includes("�"))) {
                    const decoded = report.entries?.find(row => row.name === id && row.source === source);
                    if (decoded) value = decoded.value;
                }
                add(source, clip(name, state), value, raw, key, link?.priority, id);
                known.add(source + "/" + name.toLowerCase());
                if (id && source === "EXIF") known.add(source + "/" + id);
                if (source === "IPTC" && id) known.add("IPTC/2:" + (tag.id & 255));
            }
        }
        if (tags.xmp?._raw) add("XMP", "_raw", format(tags.xmp._raw, state));
        for (const entry of report.entries || []) {
            const {key, name, source, value} = entry;
            const shortName = source === "XMP" ? name.split(":").pop() : name;
            if (known.has(source + "/" + name) || known.has(source + "/" + shortName.toLowerCase()) ||
                (source === "PNG" && known.has("PNG text/" + name.toLowerCase())) ||
                (key === "thumbnail" && thumbnail?.byteLength)) continue;
            add(source, clip(name, state), clip(value, state), "", key, 100);
        }
        if (locations.length) {
            values.set("gps", locations.map(point => point.latitude.toFixed(6) + ", " + point.longitude.toFixed(6) +
                (point.altitude === null ? "" : " · " + point.altitude + " m")).join("\n"));
            if (!selected.has("gps")) selected.set("gps", {key:"gps", value:""});
        }
        const settings = rows.filter(r => r.key === "shooting" && ["ExposureTime", "FNumber", "ISOSpeedRatings", "FocalLength"].includes(r.name));
        if (settings.length) values.set("shooting", [...new Set(settings.map(r => (r.name === "ISOSpeedRatings" ? "ISO " : "") + r.value))].join(" · "));
        const findings = [...selected.values()];
        return {rows, findings, values, locations, thumbnail, partial:state.partial};
    }

    async function read(bytes, file, report, reader = window.ExifReader, gps = window.photoLocation) {
        let tags;
        try {
            tags = await reader.load(bytes, {
                expanded:true, async:true, includeUnknown:true,
                decompress:{maxDecompressedSize:4 * 1024 * 1024}
            });
            return summarize(tags, report, file, gps.read(tags));
        } catch {
            // Unsupported vendor formats must not prevent the user cleaning a photo.
            return summarize({}, {...report, partial:true}, file, []);
        }
    }

    if (typeof module !== "undefined") module.exports = {read, summarize};
    else window.photoInspector = {read};
})();
