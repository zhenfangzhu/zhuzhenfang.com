const test = require("node:test");
const assert = require("node:assert/strict");
const {read} = require("../static/js/photo-location.js");

const tag = value => ({value});
const exif = {
    GPSLatitude: tag([[23, 1], [15, 1], [12, 1]]), GPSLatitudeRef: tag(["S"]),
    GPSLongitude: tag([[127, 1], [4, 1], [56, 1]]), GPSLongitudeRef: tag(["W"]),
    GPSAltitude: tag([438, 5]), GPSAltitudeRef: tag(1)
};
const xmp = {
    GPSLatitude: tag("12,30.0N"), GPSLongitude: tag("35, 15, 0E"),
    GPSAltitude: tag("112/2"), GPSAltitudeRef: tag("0")
};

test("preserves different EXIF and XMP fixes including hemisphere and altitude sign", () => {
    assert.deepEqual(read({exif, xmp}), [
        {source: "EXIF", latitude: -(23 + 15 / 60 + 12 / 3600), longitude: -(127 + 4 / 60 + 56 / 3600), altitude: -87.6},
        {source: "XMP", latitude: 12.5, longitude: 35.25, altitude: 56}
    ]);
});

test("equator, Greenwich and sea level are valid zeroes", () => {
    const zero = tag([[0, 1], [0, 1], [0, 1]]);
    assert.deepEqual(read({exif: {...exif, GPSLatitude: zero, GPSLongitude: zero, GPSAltitude: tag([0, 1])}}),
        [{source: "EXIF", latitude: 0, longitude: 0, altitude: 0}]);
});

test("missing or invalid EXIF fields never fall back to computed or unrelated tags", () => {
    for (const partial of [
        {GPSLatitudeRef: undefined}, {GPSLongitudeRef: tag(["N"])}, {GPSLongitude: undefined},
        {GPSLatitude: tag([[90, 1], [1, 1], [0, 1]])}, {GPSLatitude: tag([[0, 1], [0, 0], [1, 1]])},
        {GPSLongitude: tag([[1, 1], [60, 1], [0, 1]])}, {GPSLatitude: tag([[1, 1], [0, 1]])}
    ]) {
        assert.deepEqual(read({exif: {...exif, ...partial}, gps: {Latitude: 33, Longitude: 23},
            xmp: {GPSLongitude: tag("126E")}}), []);
    }
    assert.equal(read({exif: {...exif, GPSAltitudeRef: undefined}})[0].altitude, null);
});

test("XMP supports signed decimals and separate references but rejects ambiguous coordinates", () => {
    const data = {GPSLatitude: tag("-89.25"), GPSLongitude: tag("+180")};
    assert.deepEqual(read({xmp: data}), [{source: "XMP", latitude: -89.25, longitude: 180, altitude: null}]);
    assert.equal(read({xmp: {...data, GPSLongitude: tag("15.3"), GPSLongitudeRef: tag("W")}})[0].longitude, -15.3);
    for (const bad of ["15.3", "-15.3E", "180,1W", "1,60W", "1,0,60W", "9S", "0,0,0,E", "0.0E extra"]) {
        assert.deepEqual(read({xmp: {...data, GPSLongitude: tag(bad)}}), []);
    }
    assert.deepEqual(read({xmp: {...xmp, GPSLatitudeRef: tag("S")}}), []);
});
