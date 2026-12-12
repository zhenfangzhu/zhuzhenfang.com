// Use the original tag values, not a default hemisphere from a computed GPS group.
(() => {
    "use strict";

    function fraction(pair) {
        if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isSafeInteger)) return NaN;
        return pair[0] >= 0 && pair[1] > 0 ? pair[0] / pair[1] : NaN;
    }

    function text(value) {
        if (Array.isArray(value) && value.length === 1) value = value[0];
        return typeof value === "string" ? value.trim().toUpperCase() : "";
    }

    function degrees([d, m = 0, s = 0], direction, latitude) {
        const [positive, negative] = latitude ? "NS" : "EW";
        if (direction !== positive && direction !== negative) return NaN;
        if (!(d >= 0 && m >= 0 && m < 60 && s >= 0 && s < 60)) return NaN;
        const value = d + m / 60 + s / 3600;
        if (value > (latitude ? 90 : 180)) return NaN;
        return direction === negative && value ? -value : value;
    }

    function coordinate(tags, key, exif) {
        const latitude = key === "GPSLatitude";
        const value = tags[key]?.value;
        const reference = tags[key + "Ref"];
        const ref = text(reference?.value);
        if (exif) {
            if (!Array.isArray(value) || value.length !== 3) return NaN;
            return degrees(value.map(fraction), ref, latitude);
        }

        // XMP uses degrees and fractional minutes, or degrees, minutes and seconds.
        // Also accept decimal coordinates with a sign or explicit compass direction.
        const raw = text(value);
        if (raw.length > 100 || (reference && !ref)) return NaN;
        const match = /^([+-]?)(\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?){0,2})\s*([NSEW]?)$/.exec(raw);
        if (!match) return NaN;
        const [, sign, digits, suffix] = match;
        if (suffix && ref && suffix !== ref) return NaN;
        const parts = digits.split(",").map(Number);
        if (parts.slice(0, -1).some(n => !Number.isInteger(n))) return NaN;
        let direction = suffix || ref;
        if (sign) {
            const expected = (latitude ? "NS" : "EW")[sign === "-" ? 1 : 0];
            if (parts.length > 1 || (direction && direction !== expected)) return NaN;
            direction = expected;
        }
        return degrees(parts, direction, latitude);
    }

    function altitude(tags, exif) {
        const value = tags.GPSAltitude?.value;
        const ref = tags.GPSAltitudeRef?.value;
        let metres = fraction(value);
        if (!exif) {
            const raw = text(value);
            if (!/^\d+(?:\/\d+|\.\d+)?$/.test(raw)) return null;
            metres = raw.includes("/") ? fraction(raw.split("/").map(Number)) : Number(raw);
        }
        if (!Number.isFinite(metres)) return null;
        if (ref === 0 || ref === "0") return metres;
        if (ref === 1 || ref === "1") return metres ? -metres : 0;
        return null;
    }

    function read(tags) {
        const locations = [];
        for (const source of ["EXIF", "XMP"]) {
            const group = tags?.[source.toLowerCase()];
            if (!group) continue;
            const exif = source === "EXIF";
            const latitude = coordinate(group, "GPSLatitude", exif);
            const longitude = coordinate(group, "GPSLongitude", exif);
            if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
                locations.push({source, latitude, longitude, altitude: altitude(group, exif)});
            }
        }
        return locations;
    }

    if (typeof module !== "undefined") module.exports = {read};
    else window.photoLocation = {read};
})();
