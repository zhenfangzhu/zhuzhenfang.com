const test = require("node:test");
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const inspector = require("../static/js/photo-inspector.js");
const scanner = require("../static/js/photo-metadata.js");
const reader = require("../static/vendor/exifreader/exif-reader.js");
const gps = require("../static/js/photo-location.js");
const file = {name:"example.jpg", type:"image/jpeg", size:128, lastModified:1000};
const empty = {partial:false, findings:[], entries:[]};
const tag = (value, description = String(value)) => ({value, description});

test("the bundled reader matches the audited upstream browser file", () => {
    const bundle = readFileSync(join(__dirname, "../static/vendor/exifreader/exif-reader.js"));
    assert.equal(createHash("sha256").update(bundle).digest("hex"), "462b4d8074cb92742f2b45a22e9b049b036c1092c5b64d297bb67e00cd34ba66");
});

test("a real EXIF block reveals a serial, leaving the scan animation masked", async () => {
    const id = "SERIAL000123";
    const fields = Buffer.from("49492a0008000000010031a402000d0000001a00000000000000", "hex");
    const exif = Buffer.concat([Buffer.from("Exif\0\0"), fields, Buffer.from(id + "\0")]);
    const data = Buffer.concat([Buffer.from([255,216,255,225,0,exif.length+2]), exif,Buffer.from([255,217])]);
    const report = scanner.inspect(data, file.type, {details:true});
    const info = await inspector.read(data, file, report, reader, gps);
    assert.equal(info.partial, false);
    assert.deepEqual(info.findings, [{key:"bodySerial",value:"SE••••23"}]);
    assert.equal(info.values.get("bodySerial"), id);
    assert.equal(info.rows.filter(row => row.key === "bodySerial").length, 1);
    assert.equal(info.rows.find(row => row.key === "bodySerial").name, "BodySerialNumber");
});

test("retains original values, label sources and different capture dates without guessing", () => {
    const info = inspector.summarize({
        exif: {DateTimeOriginal:tag(["2020:06:01 12:34:56"]), ExposureTime:tag([1,125], "1/125"), Model:tag(["Example"])},
        xmp: {DateTimeOriginal:tag("2024-01-02"), creator:tag([{value:"",attributes:{lang:"x-default"}}], ""), _raw:"<xml/>"},
        iptc: {City:tag("Paris")}, makerNotes:{PrivateTag:tag(0)}, icc:{ProfileDescription:tag("Example RGB")}
    }, empty, file, []);
    assert.equal(info.values.get("time"), "2020:06:01 12:34:56");
    assert.equal(info.values.get("shooting"), "1/125");
    assert.equal(info.values.get("location"), "Paris");
    assert.equal(info.values.has("author"), false);
    assert.deepEqual(info.rows.filter(x => x.key === "time").map(x => x.source), ["EXIF","XMP"]);
    assert.equal(info.rows.find(x => x.key === "shooting").raw, "[1,125]");
    assert.equal(info.rows.find(x => x.source === "MakerNote").value, "0");
    assert.equal(info.rows.find(x => x.source === "ICC").value, "Example RGB");
    assert.equal(info.rows.find(x => x.name === "_raw").value, "<xml/>");
});

test("file facts, direction, color, and calculated values do not imply a privacy finding", () => {
    const info = inspector.summarize({file:{FileType:tag("jpeg")},exif:{Orientation:tag(1)},icc:{Copyright:tag("color vendor")},
        composite:{FieldOfView:tag("30 degrees")}}, empty, file, []);
    assert.equal(info.findings.length,0);
    assert.ok(info.rows.some(row => row.name === "FileModifiedUTC"));
    assert.equal(info.rows.length,8);
});

test("unreadable tags are flagged rather than counted as real identifiers", () => {
    const info = inspector.summarize({exif:{BodySerialNumber:tag(["<faulty value>"])}}, empty, file, []);
    assert.equal(info.partial, true);
    assert.equal(info.values.has("bodySerial"), false);
    assert.equal(info.findings.length, 0);
});

test("a parser failure falls back to unmasked comments and explicitly limits the result", async () => {
    const data = Buffer.from([255,216,255,254,0,6,84,69,83,84,255,217]);
    const report = scanner.inspect(data, file.type, {details:true});
    const info = await inspector.read(data, file, report, {load(){ throw new Error("unsupported"); }}, gps);
    assert.equal(info.partial, true);
    assert.equal(info.values.get("comment"),"TEST");
    assert.equal(info.rows.find(x => x.name === "COM").source, "JPEG");
});

test("large records are bounded and do not trigger an embedded image's base64 getter", () => {
    let called = false;
    const info = inspector.summarize({thumbnail:{image:new Uint8Array([1,2]), get base64(){called=true;return "";}},
        xmp:{description:tag("x".repeat(100000))}}, empty, file, []);
    assert.equal(info.partial, true);
    assert.equal(info.values.get("comment").length,65537);
    assert.equal(called,false);
});
