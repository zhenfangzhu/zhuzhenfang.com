// The detailed inspector only renders text. Never treat a tag, filename or
// embedded XML packet as HTML, a URL, a selector or a command.
(() => {
    "use strict";
    const byId = id => document.getElementById(id);
    const panel = byId("inspection");
    const all = byId("all-tags");
    const search = byId("tag-search");
    const groups = byId("tag-groups");
    const text = (zh, en) => document.documentElement.dataset.language === "en" ? en : zh;
    const labels = {
        FileName:"文件名", FileSize:"文件大小", MIMEType:"文件类型", FileModifiedUTC:"文件修改时间（UTC）", DisplaySize:"显示尺寸",
        FileType:"文件格式", "Image Width":"图像宽度", "Image Height":"图像高度", ImageWidth:"图像宽度", ImageHeight:"图像高度",
        "Bits Per Sample":"采样位数", "Color Components":"颜色分量", "Bit Depth":"位深", "Color Type":"颜色类型",
        Subsampling:"色度采样", Interlace:"交错扫描", Alpha:"透明通道", Animation:"动画", Compression:"压缩方式",
        XResolution:"水平分辨率", YResolution:"垂直分辨率", ResolutionUnit:"分辨率单位", Orientation:"画面方向",
        Make:"设备品牌", Model:"设备型号", Firmware:"固件版本", Software:"处理软件", HostComputer:"处理设备",
        BodySerialNumber:"机身序列号", SerialNumber:"序列号", CameraSerialNumber:"相机序列号", LensSerialNumber:"镜头序列号",
        LensMake:"镜头品牌", LensModel:"镜头型号", LensSpecification:"镜头规格", Lens:"镜头", LensInfo:"镜头规格",
        DateTime:"记录时间", DateTimeOriginal:"拍摄时间", DateTimeDigitized:"数字化时间", OffsetTimeOriginal:"拍摄时区",
        OffsetTime:"时区偏移", OffsetTimeDigitized:"数字化时区", SubSecTimeOriginal:"拍摄时间小数秒",
        CreateDate:"创建时间", ModifyDate:"修改时间", MetadataDate:"信息更新时间", "Modify Date":"修改时间",
        GPSVersionID:"GPS 版本", GPSLatitude:"纬度", GPSLongitude:"经度", GPSLatitudeRef:"纬度方向",
        GPSLongitudeRef:"经度方向", GPSAltitude:"海拔", GPSAltitudeRef:"海拔基准", GPSDateStamp:"定位日期",
        GPSTimeStamp:"定位时间（UTC）", GPSImgDirection:"拍摄方向", GPSImgDirectionRef:"方向基准",
        GPSSpeed:"移动速度", GPSSpeedRef:"速度单位", GPSHPositioningError:"水平定位误差",
        GPSProcessingMethod:"定位方式", GPSMapDatum:"大地基准", City:"城市", Country:"国家或地区", State:"省或州",
        Location:"地点", "Sub-location":"具体地点", "Province/State":"省或州", "Country/Primary Location Name":"国家或地区",
        ExposureTime:"曝光时间", FNumber:"光圈", ExposureProgram:"曝光程序", ISOSpeedRatings:"感光度 ISO", RecommendedExposureIndex:"推荐曝光指数",
        SensitivityType:"感光度类型", ShutterSpeedValue:"快门速度", ApertureValue:"光圈值", ExposureBiasValue:"曝光补偿",
        MeteringMode:"测光模式", MaxApertureValue:"最大光圈", Flash:"闪光灯", FocalLength:"焦距", ExposureMode:"曝光模式",
        WhiteBalance:"白平衡", SceneCaptureType:"场景类型", FocalLengthIn35mmFilm:"等效焦距", FocalLength35efl:"估算等效焦距",
        FieldOfView:"估算视角", ScaleFactorTo35mmEquivalent:"等效焦距换算系数", ExifVersion:"EXIF 版本", ColorSpace:"色彩空间",
        PixelXDimension:"像素宽度", PixelYDimension:"像素高度", ImageUniqueID:"图像唯一标识", CameraOwnerName:"相机所有者",
        UserComment:"用户备注", ImageDescription:"图片描述", Artist:"作者", Author:"作者", creator:"创作者", "By-line":"署名",
        Copyright:"版权", rights:"版权声明", Keywords:"关键词", Comment:"备注", COM:"JPEG 备注", CreatorTool:"编辑工具", History:"编辑记录",
        "Object Name":"作品名称", "Caption/Abstract":"说明", Description:"描述", Rating:"评分", DocumentID:"文档标识", InstanceID:"版本标识",
        MakerNote:"厂商私有记录", EmbeddedImage:"内嵌图片", JPEGInterchangeFormatLength:"缩略图字节数", _raw:"原始 XMP 报文",
        "After EOI":"文件末尾附加数据", "After IEND":"文件末尾附加数据", "After RIFF":"文件末尾附加数据"
    };
    const headings = {
        File:"文件与图像", Composite:"推算参数", Thumbnail:"内嵌缩略图", MakerNote:"厂商数据", "PNG text":"PNG 文本"
    };
    const friendly = name => name.replace(/([a-z])([A-Z])/g, "$1 $2");
    function label(name) {
        if (name === "_raw") return text(labels._raw, "Original XMP packet");
        return text(Object.hasOwn(labels, name) ? labels[name] : name, friendly(name));
    }
    const node = (type, content) => {
        const el = document.createElement(type);
        if (content !== undefined) el.textContent = content;
        return el;
    };
    let data, thumbnailURL;
    function clear() {
        data = null;
        search.value = "";
        all.open = false;
        groups.replaceChildren();
        byId("location-summary").replaceChildren();
        panel.hidden = true;
        if (thumbnailURL) URL.revokeObjectURL(thumbnailURL);
        thumbnailURL = null;
    }

    function showLocations(locations) {
        const block = byId("location-summary");
        block.hidden = !locations.length;
        block.replaceChildren();
        for (const {source, latitude, longitude, altitude} of locations) {
            const point = node("div");
            const pair = latitude.toFixed(7) + ", " + longitude.toFixed(7);
            const line = node("div");
            const descriptor = "GPS · " + source + " · " + text("纬度，经度", "Latitude, longitude") +
                (altitude === null ? "" : " · " + text("海拔 ", "Altitude ") + altitude + " m");
            line.append(node("small", descriptor), node("samp", pair));
            point.append(line);
            if (navigator.clipboard?.writeText) {
                const button = node("button", text("复制坐标", "Copy coordinates"));
                button.type = "button";
                button.addEventListener("click", async () => {
                    try {
                        await navigator.clipboard.writeText(pair);
                        button.textContent = text("已复制", "Copied");
                    } catch {
                        button.textContent = text("请手动复制", "Select to copy");
                    }
                });
                point.append(button);
            }
            block.append(point);
        }
    }

    function thumbnail() {
        const bytes = data.thumbnail;
        if (!bytes?.byteLength || bytes.byteLength > 2000000) return;
        // Only render a bounded JPEG through a local Blob, never an embedded URL.
        try {
            const view = new Uint8Array(bytes);
            if (window.photoCodec.identify(view) !== "image/jpeg") return;
            thumbnailURL ||= URL.createObjectURL(new Blob([view], {type:"image/jpeg"}));
            const img = node("img");
            img.alt = text("原文件内嵌的缩略图", "Thumbnail embedded in the original");
            img.addEventListener("error", () => { img.hidden = true; });
            img.src = thumbnailURL;
            return img;
        } catch { return; }
    }

    function renderEntry(row) {
        const line = node("div");
        const name = node("dt");
        const title = label(row.name);
        name.append(node("span", title));
        const code = [row.name !== title && row.name, row.id].filter(Boolean).join(" · ");
        if (code) name.append(node("small", code));
        const value = node("dd");
        if (row.name === "EmbeddedImage") {
            const image = thumbnail();
            if (image) value.append(image);
        }
        if (row.value.length <= 180) value.append(node("span", row.value));
        if (row.raw || row.value.length > 180) {
            const raw = node("details");
            raw.append(node("summary", row.value.length > 180 ? text("展开全文", "Full text") : text("原始值", "Raw value")));
            if (row.value.length > 180) raw.append(node("pre", row.value));
            if (row.raw) raw.append(node("pre", row.raw));
            value.append(raw);
        }
        line.append(name, value);
        return line;
    }
    function listRows() {
        groups.replaceChildren();
        groups.scrollTop = 0;
        if (!all.open || !data) return;
        const term = search.value.trim().toLowerCase();
        const sections = new Map();
        for (const row of data.rows) {
            const {source, name, value, raw, id} = row;
            if (term && ![name, label(name), source, id, value, raw].some(s => s.toLowerCase().includes(term))) continue;
            if (!sections.has(source)) sections.set(source, []);
            sections.get(source).push(row);
        }
        if (!sections.size) groups.append(node("p", text("没有匹配的字段", "No matching fields")));
        for (const [source, rows] of sections) {
            const details = node("details");
            const summary = node("summary");
            const heading = Object.hasOwn(headings, source) ? text(headings[source], source) : source;
            summary.append(node("span", heading), node("samp", rows.length));
            const list = node("dl");
            for (const row of rows) list.append(renderEntry(row));
            details.append(summary, list);
            details.open = Boolean(term) || sections.size === 1 || source === "File";
            groups.append(details);
        }
    }

    function render(report, result) {
        data = report;
        panel.hidden = false;
        showLocations(report.locations);
        byId("tags-title").textContent = result ? text("查看副本保留的信息", "Inspect the clean copy") : text("查看全部信息", "Inspect all fields");
        byId("tags-count").textContent = text(report.rows.length + " 个字段", report.rows.length + " fields");
        search.placeholder = text("搜索字段或内容，如「焦距」「GPS」", "Search tags or values, e.g. ISO or GPS");
        search.setAttribute("aria-label", search.placeholder);
        byId("tag-note").textContent = text("字段按来源分组。文件修改时间不等于拍摄时间。推算参数仅供参考，较大的二进制记录只展示片段。",
            "Grouped by source. File modification time can differ from capture time. Derived values are estimates. Large binary records show a preview.");
        listRows();
    }

    search.addEventListener("input", listRows);
    all.addEventListener("toggle", listRows);
    window.photoDetails = {clear, render};
})();
