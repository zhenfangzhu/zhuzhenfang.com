(() => {
    "use strict";
    const byId = id => document.getElementById(id);
    const input = byId("photo");
    const choose = byId("choose");
    const preview = byId("preview");
    const download = byId("download");
    const workspace = byId("workspace");
    const codec = window.photoCodec;
    const errors = {
        format: ["请选择 JPEG、PNG、WebP、AVIF 或 HEIC 静态照片。", "Choose a still JPEG, PNG, WebP, AVIF or HEIC photo."],
        animated: ["暂不支持动图。请先导出一张静态照片。", "Animated images are not supported. Export a still image first."],
        size: ["图片过大。请选择 50 MB、5200 万像素以内且单边不超过 16384 像素的照片。", "Use a photo up to 50 MB, 52 megapixels and 16,384 pixels per side."],
        decode: ["浏览器无法读取这张照片。请检查文件或先在本机转为 JPEG 或 PNG。", "Your browser could not read this photo. Check the file or convert it locally to JPEG or PNG."],
        invalid: ["文件不完整或格式有误。请重新选择一张照片。", "The file is incomplete or invalid. Choose another photo."],
        export: ["无法生成可用的副本。请尝试较小的照片或换用其他浏览器。", "Could not create a clean copy. Try a smaller photo or a different browser."],
        verify: ["副本未通过复查，已停止下载。请重新选择照片。", "The copy did not pass verification. Download blocked. Choose the photo again."],
        multiple: ["请一次选择一张照片。", "Choose one photo at a time."]
    };
    const terminal = byId("terminal");
    const scanPhoto = byId("scan-photo");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const metadata = window.photoMetadata;
    const fields = {
        gps: ["GPS 定位", "GPS coordinates", "GPS"],
        location: ["地点名称", "Place name", "PLACE"],
        bodySerial: ["机身序列号", "Camera serial", "BODY_ID"],
        lensSerial: ["镜头序列号", "Lens serial", "LENS_ID"],
        camera: ["拍摄设备", "Camera", "CAMERA"],
        lens: ["镜头型号", "Lens", "LENS"],
        time: ["记录时间", "Date recorded", "DATE"],
        author: ["作者信息", "Author", "AUTHOR"],
        software: ["处理软件", "Software", "SOFTWARE"],
        comment: ["文字备注", "Comments", "NOTES"],
        thumbnail: ["内嵌缩略图", "Thumbnail", "THUMB"],
        history: ["编辑记录", "Edit history", "HISTORY"],
        other: ["其他附加信息", "Other metadata", "EXTRA"],
        tail: ["文件尾部数据", "Trailing data", "TRAILER"]
    };
    // Only describe risks related to fields actually found in this file.
    const riskGroups = [
        [["gps", "location"], "拍摄地点", "Location", "如果在家拍摄，别人可能据此猜出你住在哪个小区。", "A photo taken at home could give away where you live."],
        [["bodySerial", "lensSerial"], "设备序列号", "Serial numbers", "不同账号发的照片如果带有同一个编号，别人可能把这两个账号联系起来。", "Matching serial numbers could link photos posted under different accounts."],
        [["author", "comment"], "姓名和文字", "Names and text", "署名或备注里可能有真名、单位或私人留言。", "Credits and comments can reveal real names, employers or private notes."],
        [["time"], "时间记录", "Timestamps", "结合画面里的地标，别人可能推测你什么时候去过那里。", "A timestamp and a recognizable landmark could reveal when you were there."],
        [["thumbnail"], "内嵌缩略图", "Thumbnail", "旧缩略图有时还留着裁剪或打码前的画面。", "An old thumbnail may still show areas you cropped out or covered up."],
        [["camera", "lens", "software", "history"], "拍摄与编辑", "Equipment", "别人可能看出你用什么设备拍照、用什么软件修图。", "These details can reveal what you use to take or edit photos."],
        [["other", "tail"], "额外记录", "Extra data", "文件里还附带了画面之外的数据，副本不会保留这些内容。", "The copy will drop extra data stored alongside the picture."]
    ];
    const sensitive = new Set(["gps", "location", "bodySerial", "lensSerial", "author"]);
    const language = () => document.documentElement.dataset.language === "en" ? 1 : 0;
    const text = (zh, en) => language() ? en : zh;
    let stage = "choose";
    let currentPhoto;
    let errorKey;
    let outputURL;
    let generation = 0;
    let activeEffect;
    let audio;
    let soundOn = true;

    function tone(frequency) {
        if (!soundOn || audio?.state !== "running") return;
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        const t = audio.currentTime;
        osc.type = "triangle";
        osc.frequency.setValueAtTime(frequency, t);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.045, t + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
        osc.connect(gain).connect(audio.destination);
        osc.start(t);
        osc.stop(t + 0.08);
    }

    function updateSound() {
        byId("sound").setAttribute("aria-pressed", String(soundOn));
        byId("sound-state").textContent = soundOn ? "ON" : "OFF";
    }
    const Audio = window.AudioContext || window.webkitAudioContext;
    byId("sound").hidden = !Audio;
    // Activate audio during the gesture, before opening the picker or decoding.
    // Browsers may defer playback until a click, so never delay photo processing.
    async function prepareSound() {
        if (!soundOn || !Audio) return;
        try {
            audio ??= new Audio();
        } catch {
            soundOn = false;
            byId("sound").hidden = true;
            updateSound();
            return;
        }
        if (audio.state !== "running") await audio.resume().catch(() => {});
    }
    byId("sound").addEventListener("click", async () => {
        soundOn = !soundOn;
        updateSound();
        if (soundOn) {
            await prepareSound();
            tone(830);
        }
    });

    function row(list, title, value, warn, index) {
        const entry = document.createElement("div");
        if (warn) entry.className = "sensitive";
        if (index !== undefined) entry.style.setProperty("--row", Math.min(index, 8));
        const name = document.createElement("dt");
        const detail = document.createElement("dd");
        name.textContent = title;
        detail.textContent = value;
        entry.append(name, detail);
        list.append(entry);
    }

    function renderReport() {
        const {findings, partial} = currentPhoto;
        const count = findings.length;
        const result = stage === "result";
        terminal.dataset.found = String(count > 0);
        let title, note;
        if (result) {
            title = count ? text(`清理完成　${count} → 0 项`, `Metadata fields　${count} → 0`) : text("干净副本已生成", "Clean copy ready");
            note = count ? text("副本已移除以下信息，原图保持不变。", "Removed from the copy. Your original is unchanged.") : text("复查副本时未发现附加信息。", "No metadata found in the copy.");
        } else {
            title = count ? text(`发现 ${count} 项附加信息`, `${count} metadata ${count === 1 ? "field" : "fields"} found`) :
                partial ? text("只能检查部分信息", "Limited scan") : text("未发现常见隐私信息", "No common privacy fields found");
            note = count ? text("敏感内容已打码，清理只会生成新副本。", "Sensitive details are masked. Only the copy will change.") :
                text("仍可生成一份只保留画面的副本。", "You can still make a copy from just the image pixels.");
        }
        if (partial) note += text(" 原图有部分信息无法读取，统计只包含已识别项。", " Some source data could not be read. Counts include only recognized fields.");
        byId("stage-title").textContent = title;
        byId("status-note").textContent = note;
        byId("fields").replaceChildren();
        byId("fields").hidden = !count;
        findings.forEach(({key, value}, i) => {
            const label = fields[key][language()];
            const detail = result ? text("✓ 已清除", "✓ Removed") :
                value || (sensitive.has(key) ? text("已隐藏", "Hidden") : text("已检测到", "Detected"));
            row(byId("fields"), label, detail, sensitive.has(key), i);
        });
        byId("risk-list").replaceChildren();
        if (result) return;
        for (const [keys, titleZh, titleEn, descZh, descEn] of riskGroups) {
            const present = findings.filter(f => keys.includes(f.key));
            if (present.length) row(byId("risk-list"), text(titleZh, titleEn), text(descZh, descEn), present.some(f => sensitive.has(f.key)));
        }
        byId("risks").hidden = !count;
        byId("erase").textContent = count ? text("执行隐私擦除", "Erase metadata") : text("生成干净副本", "Make a clean copy");
    }

    function translate() {
        const back = document.querySelector("[data-home-return]");
        if (location.protocol === "file:" && back) back.href = language() ? "../en/index.html#tools" : "../zh/index.html#tools";
        byId("error").textContent = errorKey ? errors[errorKey][language()] : "";
        preview.alt = text("清理后的照片预览", "Preview of the clean copy");
        if (stage === "review" || stage === "result") renderReport();
        if (stage === "scan" || stage === "erase") {
            byId("stage-title").textContent = stage === "scan" ? text("正在扫描照片", "Scanning photo") :
                currentPhoto.findings.length ? text("正在擦除隐私信息", "Erasing metadata") : text("正在生成副本", "Creating a copy");
            byId("status-note").textContent = stage === "scan" ? text("仅在本机读取文件", "Reading locally") :
                text("重新生成画面并复查副本", "Rebuilding and checking the copy");
        }
    }

    function show(next, key = "") {
        stage = next;
        errorKey = key;
        const busy = next === "erase" || next === "scan";
        choose.hidden = next !== "choose";
        terminal.hidden = next === "choose";
        terminal.dataset.stage = next;
        byId("mode-code").textContent = {scan:"SCANNING", review:"SCAN REPORT", erase:"WIPING", result:"VERIFIED"}[next] || "";
        byId("review").hidden = next !== "review";
        byId("result").hidden = next !== "result";
        preview.hidden = next !== "result";
        byId("processing").hidden = !busy;
        if (busy || next === "choose") {
            byId("fields").replaceChildren();
            byId("fields").hidden = true;
            byId("risk-list").replaceChildren();
        }
        translate();
        if (next === "choose") return;
        if (!busy) byId("stage-title").focus({preventScroll: true});
        const rect = workspace.getBoundingClientRect();
        if (rect.top < 72 || rect.bottom > window.innerHeight) {
            workspace.scrollIntoView({block: "start", behavior: "instant"});
        }
    }

    // Only masked values from the report enter this animation. The scrambling
    // is decorative; completion and the download depend on the real rescan.
    function animate(kind, findings = []) {
        if (motion.matches || (kind === "erase" && !findings.length)) return;
        terminal.classList.add("animating");
        const lines = terminal.querySelector(".registers");
        lines.replaceChildren();
        if (kind === "scan") {
            for (const command of ["> READ IMAGE", "> INSPECT METADATA", "> MASK IDENTIFIERS"]) {
                const line = document.createElement("div");
                line.textContent = command;
                lines.append(line);
            }
        }
        const registers = findings.map(({key, value}) => {
            const line = document.createElement("div");
            const field = document.createElement("samp");
            field.textContent = value ? value.slice(0, 15) : "••••••••";
            line.append(fields[key][2], field);
            lines.append(line);
            return field;
        });
        const duration = kind === "scan" ? 730 : 1750;
        let complete, lastTone = -1;
        const finished = new Promise(resolve => { complete = resolve; });
        const start = performance.now();
        const ticker = registers.length ? setInterval(update, 45) : null;
        const end = setTimeout(stop, duration);
        function update() {
            const elapsed = performance.now() - start;
            const sweep = Math.min(2, Math.floor(elapsed / 510));
            if (sweep !== lastTone) {
                lastTone = sweep;
                tone(430 + sweep * 145);
            }
            registers.forEach((field, index) => {
                const offset = 115 + index * 1070 / Math.max(1, registers.length - 1);
                const progress = elapsed - offset;
                if (progress < 0 || field.parentElement.className === "wiped") return;
                const zeros = Math.max(0, Math.floor((progress - 110) / 26));
                if (zeros >= 10) {
                    field.textContent = "00 00 00 00 00";
                    field.parentElement.className = "wiped";
                    return;
                }
                let line = "";
                for (let i = 0; i < 10; i++) {
                    if (i && i % 2 === 0) line += " ";
                    if (i < zeros) line += "0";
                    else if (i === zeros && zeros) line += "█";
                    else line += "0123456789ABCDEF"[Math.floor(Math.random() * 16)];
                }
                field.textContent = line;
                field.parentElement.className = "wiping";
            });
        }
        function stop() {
            clearInterval(ticker);
            clearTimeout(end);
            lines.replaceChildren();
            terminal.classList.remove("animating");
            activeEffect = null;
            complete();
        }
        activeEffect = {stop};
        return finished;
    }

    function reset() {
        generation++;
        activeEffect?.stop();
        currentPhoto?.source?.removeAttribute("src");
        currentPhoto = null;
        scanPhoto.width = scanPhoto.height = 1;
        preview.removeAttribute("src");
        download.removeAttribute("href");
        if (outputURL) URL.revokeObjectURL(outputURL);
        outputURL = null;
        input.value = "";
        byId("specs").textContent = "";
        byId("stage-title").textContent = "";
        byId("status-note").textContent = "";
        show("choose");
    }

    function fail(key) {
        reset();
        show("choose", key);
        choose.focus();
    }

    function fileSize(n) {
        if (n < 1000) return n + " B";
        return n < 1e6 ? (n / 1000).toFixed(1) + " KB" : (n / 1e6).toFixed(2) + " MB";
    }

    function specs(type, width, height, size) {
        byId("specs").textContent = [type.slice(6).toUpperCase(), width + " × " + height, fileSize(size)].join(" · ");
    }

    async function inspectFile(file, current) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (generation !== current) return;
        const mime = codec.identify(bytes);
        const report = metadata.inspect(bytes, mime);
        const source = new Image();
        const url = URL.createObjectURL(file.slice(0, file.size, mime));
        try {
            source.src = url;
            await source.decode();
        } catch {
            throw new Error("decode");
        } finally {
            URL.revokeObjectURL(url);
        }
        if (generation !== current) return;
        const {naturalWidth: width, naturalHeight: height} = source;
        codec.checkSize(width, height);
        const scale = Math.min(1, 640 / Math.max(width, height));
        scanPhoto.width = Math.max(1, Math.round(width * scale));
        scanPhoto.height = Math.max(1, Math.round(height * scale));
        scanPhoto.getContext("2d").drawImage(source, 0, 0, scanPhoto.width, scanPhoto.height);
        specs(mime, width, height, file.size);
        return {source, mime, width, height, ...report};
    }

    async function process(files) {
        if (!files.length || stage === "scan" || stage === "erase") return;
        const [file] = files;
        const count = files.length;
        reset();
        if (count !== 1) return fail("multiple");
        if (file.size > 50_000_000) return fail("size");
        prepareSound();
        const current = generation;
        try {
            const animation = animate("scan");
            show("scan");
            const photo = await inspectFile(file, current);
            await animation;
            if (current !== generation) return;
            currentPhoto = photo;
            show("review");
            tone(590);
        } catch (error) {
            if (current === generation) fail(Object.hasOwn(errors, error.message) ? error.message : "invalid");
        }
    }

    async function encode({source, mime, width, height}) {
        const canvas = document.createElement("canvas");
        try {
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            if (!context) throw new Error("export");
            const jpeg = mime === "image/jpeg" || mime === "image/heic";
            if (jpeg) {
                context.fillStyle = "white";
                context.fillRect(0, 0, width, height);
            }
            context.drawImage(source, 0, 0, width, height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, jpeg ? "image/jpeg" : "image/png", 0.97));
            if (!blob || !blob.size) throw new Error("export");
            return blob;
        } finally {
            canvas.width = canvas.height = 0;
        }
    }

    async function erase() {
        if (stage !== "review" || !currentPhoto) return;
        prepareSound();
        const current = generation;
        const {findings, width, height} = currentPhoto;
        try {
            const animation = animate("erase", findings);
            show("erase");
            const encoded = await encode(currentPhoto);
            if (current !== generation) return;
            currentPhoto.source.removeAttribute("src");
            currentPhoto.source = null;
            const clean = await codec.cleanExport(encoded);
            const scanned = metadata.inspect(new Uint8Array(await clean.arrayBuffer()), clean.type);
            if (scanned.partial || scanned.findings.length || !(await codec.verifyExport(clean))) throw new Error("verify");
            if (current !== generation) return;
            outputURL = URL.createObjectURL(clean);
            preview.src = outputURL;
            await preview.decode();
            if (current !== generation) return;
            if (preview.naturalWidth !== width || preview.naturalHeight !== height) throw new Error("verify");
            await animation;
            if (current !== generation) return;
            scanPhoto.width = scanPhoto.height = 1;
            currentPhoto.findings = findings.map(({key}) => ({key}));
            download.download = clean.type === "image/jpeg" ? "clean-photo.jpg" : "clean-photo.png";
            download.href = outputURL;
            specs(clean.type, width, height, clean.size);
            show("result");
            tone(930);
        } catch (error) {
            if (current === generation) fail(error.message === "verify" ? "verify" : "export");
        }
    }

    // Browsers can isolate language preferences between individual file URLs.
    if (location.protocol === "file:") {
        const language = new URLSearchParams(location.search).get("lang");
        if (language === "zh" || language === "en") {
            document.addEventListener("DOMContentLoaded", () => window.siteLanguage.apply(language, false));
        }
    }
    updateSound();
    choose.disabled = false;
    byId("erase").addEventListener("click", erase);
    byId("cancel").addEventListener("click", () => { reset(); choose.focus(); });
    byId("skip-scan").addEventListener("click", () => activeEffect?.stop());
    motion.addEventListener?.("change", () => { if (motion.matches) activeEffect?.stop(); });
    choose.addEventListener("click", () => {
        prepareSound();
        input.click();
    });
    input.addEventListener("change", () => process(input.files));
    byId("clear").addEventListener("click", () => { reset(); choose.focus(); });
    document.addEventListener("dragover", event => {
        event.preventDefault();
        if (event.dataTransfer.types.includes("Files")) workspace.classList.add("dragging");
    });
    document.addEventListener("dragleave", event => {
        if (!event.relatedTarget) workspace.classList.remove("dragging");
    });
    document.addEventListener("drop", event => {
        event.preventDefault();
        workspace.classList.remove("dragging");
        process(event.dataTransfer.files);
    });
    document.addEventListener("paste", event => {
        const files = event.clipboardData?.files;
        if (!files?.length) return;
        event.preventDefault();
        process(files);
    });
    window.addEventListener("site-language-change", translate);
    window.addEventListener("pagehide", () => {
        reset();
        audio?.close();
        audio = null;
    });
    translate();
})();
