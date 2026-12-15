const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = join(__dirname, "..");
const html = readFileSync(join(root, "board/index.html"), "utf8");
const source = readFileSync(join(root, "static/js/board.js"), "utf8");
const translations = readFileSync(join(root, "static/js/board-i18n.js"), "utf8");
const timestamp = "2026-09-12T12:00:00.000Z";
const revision = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
}

class Element {
    constructor(attributes = "") {
        this.value = "";
        this.textContent = "";
        this.hidden = /\bhidden\b/.test(attributes);
        this.disabled = /\bdisabled\b/.test(attributes);
        this.readOnly = false;
        this.dataset = {};
        this.listeners = new Map();
        this.classList = { toggle() {} };
        for (const [, name, value] of attributes.matchAll(/data-([\w-]+)="([^"]*)"/g)) {
            this.dataset[name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
        }
    }

    addEventListener(type, listener) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(listener);
    }

    emit(type, event = { preventDefault() {} }) {
        return Promise.all((this.listeners.get(type) || []).map(listener => listener(event)));
    }

    setAttribute(name, value) { this[name] = value; }
    focus() {
        this.focused = true;
        if (this.ownerDocument) this.ownerDocument.activeElement = this;
    }
    select() { this.selected = true; }
    reset() {}
}

async function setup(options = {}) {
    const elements = new Map();
    for (const [, attributes] of html.matchAll(/<[a-z][\w-]*\b([^>]*)>/gi)) {
        const id = attributes.match(/\bid="([^"]+)"/)?.[1];
        if (id) elements.set(id, new Element(attributes));
    }
    const get = id => {
        assert.ok(elements.has(id), `Missing HTML element: ${id}`);
        return elements.get(id);
    };
    const tabs = [get("public-tab"), get("private-tab")];
    const timers = new Map();
    let nextTimer = 0;
    let language = "zh";
    let realtime;
    const windowEvents = new Element();
    const publicWrites = [];
    const privateWrites = [];
    const clipboard = [];
    const rpcCalls = [];
    const record = {
        revision: revision(1),
        ciphertext: Buffer.from(JSON.stringify({ version: 1, content: "Private A" })).toString("base64"),
        iv: Buffer.alloc(12).toString("base64"),
        salt: Buffer.from("zhuzhenfang.com/pin-room/v1").toString("base64"),
        updated_at: timestamp,
        expires_at: "2026-10-12T12:00:00.000Z"
    };
    const privateResult = () => ({ data: [{ revision: revision(privateWrites.length + 1), expires_at: record.expires_at }], error: null });
    const service = {
        readPrivate: async () => ({ data: record, error: null }),
        savePublic: async content => ({ data: { content, updated_at: timestamp }, error: null }),
        savePrivate: async () => privateResult(),
        encryptError: null
    };
    const client = {
        from(table) {
            assert.equal(table, "public_boards");
            let update;
            return {
                update(value) { update = value; return this; },
                select() { return this; },
                eq() { return this; },
                single() {
                    if (!update) return Promise.resolve({ data: { content: "Public A", updated_at: timestamp }, error: null });
                    publicWrites.push(update.content);
                    return service.savePublic(update.content);
                }
            };
        },
        rpc(name, parameters) {
            rpcCalls.push(name);
            if (name === "read_private_board_versioned") return { maybeSingle: () => service.readPrivate(parameters) };
            assert.equal(name, "save_private_board_if_current", "The unsafe legacy writer must never be used");
            privateWrites.push(parameters);
            return service.savePrivate(parameters);
        },
        channel() {
            return {
                on(type, filter, listener) { realtime = listener; return this; },
                subscribe() {}
            };
        }
    };
    const window = {
        confirm() { throw new Error("Unexpected discard prompt"); },
        BOARD_CONFIG: { supabaseUrl: "https://offline.invalid", supabaseAnonKey: "test-only", boardId: "public" },
        supabase: { createClient: () => client },
        history: { replaceState() {} },
        addEventListener: (...args) => windowEvents.addEventListener(...args),
        setTimeout(callback) { const id = ++nextTimer; timers.set(id, callback); return id; },
        navigator: { clipboard: { writeText: async value => { clipboard.push(value); } } },
        btoa: value => Buffer.from(value, "binary").toString("base64"),
        atob: value => Buffer.from(value, "base64").toString("binary"),
        // Crypto is an in-memory transport stub. These tests cover save ordering and UI state, not cryptography.
        crypto: options.crypto || {
            getRandomValues: bytes => bytes.fill(7),
            subtle: {
                importKey: async () => ({}),
                deriveBits: async () => new Uint8Array(64).fill(17).buffer,
                encrypt: async (algorithm, key, bytes) => {
                    if (service.encryptError) throw service.encryptError;
                    return bytes;
                },
                decrypt: async (algorithm, key, bytes) => bytes
            }
        }
    };
    for (const name of ["localStorage", "sessionStorage"]) {
        Object.defineProperty(window, name, { get() { throw new Error(`Unexpected persistent storage: ${name}`); } });
    }
    const document = {
        activeElement: null,
        getElementById: get,
        querySelectorAll: selector => selector === ".mode-tab" ? tabs : []
    };
    elements.forEach(element => { element.ownerDocument = document; });
    const context = vm.createContext({
        window,
        document,
        clearTimeout: id => timers.delete(id),
        TextEncoder,
        TextDecoder,
        Uint8Array,
        fetch() { throw new Error("Network access is forbidden in these tests"); }
    });
    vm.runInContext(translations, context);
    window.siteLanguage = { text: key => window.SITE_I18N[language][key], current: () => language };
    vm.runInContext(source, context);
    const flush = () => new Promise(resolve => setImmediate(resolve));
    await flush();

    return {
        get, window, document, service, record, publicWrites, privateWrites, clipboard, timers, flush, privateResult, rpcCalls,
        async tick() {
            const callbacks = [...timers.values()];
            timers.clear();
            callbacks.forEach(callback => { callback(); });
            await flush();
        },
        input(id, value) {
            const element = get(id);
            assert.equal(element.disabled || element.readOnly, false, "Editor must be editable");
            element.value = value;
            return element.emit("input");
        },
        click(id) { return get(id).disabled ? Promise.resolve() : get(id).emit("click"); },
        async key(id, key) {
            const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
            await get(id).emit("keydown", event);
            return event;
        },
        leave() {
            const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
            windowEvents.emit("beforeunload", event);
            return event;
        },
        remote(content, updated_at = timestamp) { realtime({ new: { content, updated_at } }); },
        async language(value) {
            language = value;
            await windowEvents.emit("site-language-change");
        },
        async openPrivate() {
            await this.click("private-tab");
            get("private-room-password").value = "123456";
            await get("private-room-form").emit("submit");
            assert.equal(get("private-board-editor").value, "Private A");
        },
        savedPrivateText(index) {
            return JSON.parse(Buffer.from(privateWrites[index].p_ciphertext, "base64").toString()).content;
        }
    };
}

test("mode tabs have one initial Tab stop and support arrow wraparound, Home, and End", async () => {
    const board = await setup();
    const assertSelection = mode => {
        for (const candidate of ["public", "private"]) {
            const selected = candidate === mode;
            assert.equal(board.get(`${candidate}-tab`).tabIndex, selected ? 0 : -1);
            assert.equal(board.get(`${candidate}-tab`)["aria-selected"], String(selected));
            assert.equal(board.get(`${candidate}-mode`).hidden, !selected);
        }
    };
    assertSelection("public");
    board.get("public-tab").focus();
    for (const [from, key, to] of [
        ["public", "ArrowLeft", "private"],
        ["private", "ArrowRight", "public"],
        ["public", "ArrowRight", "private"],
        ["private", "ArrowLeft", "public"],
        ["public", "End", "private"],
        ["private", "Home", "public"]
    ]) {
        assert.equal((await board.key(`${from}-tab`, key)).defaultPrevented, true);
        assertSelection(to);
        assert.equal(board.document.activeElement, board.get(`${to}-tab`));
    }
    assert.equal(board.get("private-room-password").focused, undefined, "Arrow navigation must leave focus on the selected tab");
    assert.equal((await board.key("public-tab", "Tab")).defaultPrevented, false, "Tab remains available to enter the panel");
});

test("clicking the private tab still focuses the PIN, while selecting the current tab keeps its panel", async () => {
    const board = await setup();
    await board.click("private-tab");
    assert.equal(board.document.activeElement, board.get("private-room-password"));
    await board.click("show-create-room");
    board.get("private-tab").focus();
    await board.key("private-tab", "End");
    assert.equal(board.get("private-create-panel").hidden, false);
    assert.equal(board.document.activeElement, board.get("private-tab"));
});

test("keyboard mode changes wait for a private save and preserve selection and draft when it fails", async () => {
    const board = await setup();
    await board.openPrivate();
    board.input("private-board-editor", "Unsaved private draft");
    const pending = deferred();
    board.service.savePrivate = () => pending.promise;
    board.get("private-tab").focus();
    const switching = board.key("private-tab", "Home");
    await board.flush();
    assert.equal(board.get("public-tab").disabled, true);
    assert.equal(board.get("private-tab").disabled, true);
    assert.equal(board.get("private-tab")["aria-selected"], "true");
    assert.equal(board.get("public-tab").tabIndex, -1);
    await board.key("private-tab", "ArrowLeft");
    assert.equal(board.get("public-mode").hidden, true, "A second keyboard action cannot bypass the pending save");
    pending.resolve({ data: null, error: new Error("Offline") });
    await switching;
    assert.equal(board.get("private-tab")["aria-selected"], "true");
    assert.equal(board.get("public-tab").tabIndex, -1);
    assert.equal(board.get("public-mode").hidden, true);
    assert.equal(board.get("private-board-editor").value, "Unsaved private draft");
    assert.equal(board.document.activeElement, board.get("private-board-editor"));

    board.service.savePrivate = async () => board.privateResult();
    board.get("private-tab").focus();
    await board.key("private-tab", "ArrowRight");
    assert.equal(board.savedPrivateText(1), "Unsaved private draft");
    assert.equal(board.get("public-tab")["aria-selected"], "true");
    assert.equal(board.get("private-board-editor").value, "");
    assert.equal(board.document.activeElement, board.get("public-tab"));
});

test("keyboard mode changes cannot bypass the private-room opening guard", async () => {
    const board = await setup();
    await board.click("private-tab");
    const pending = deferred();
    board.service.readPrivate = () => pending.promise;
    board.get("private-room-password").value = "123456";
    const opening = board.get("private-room-form").emit("submit");
    await board.flush();
    assert.equal(board.get("private-tab").disabled, true);
    await board.key("private-tab", "Home");
    assert.equal(board.get("private-tab")["aria-selected"], "true");
    assert.equal(board.get("public-mode").hidden, true);
    pending.resolve({ data: board.record, error: null });
    await opening;
    assert.equal(board.get("private-board-editor").value, "Private A");
    assert.equal(board.get("private-tab")["aria-selected"], "true");
    assert.equal(board.document.activeElement, board.get("private-board-editor"));
});

test("public edit reverted before saving accepts later realtime updates", async () => {
    const board = await setup();
    board.input("board-editor", "Temporary edit");
    board.input("board-editor", "Public A");
    assert.equal(board.leave().defaultPrevented, false);
    board.remote("Someone else's update");
    assert.equal(board.get("board-editor").value, "Someone else's update");
    await board.tick();
    assert.deepEqual(board.publicWrites, []);
});

test("undoing a draft displays the latest remote update received while editing, without writing", async () => {
    const board = await setup();
    board.input("board-editor", "Temporary edit");
    board.remote("Their latest", "2026-09-12T12:00:01.123567+00:00");
    board.remote("Out of order", "2026-09-12T12:00:01.123456Z");
    assert.equal(board.get("board-editor").value, "Temporary edit");
    board.input("board-editor", "Public A");
    assert.equal(board.get("board-editor").value, "Their latest");
    assert.equal(board.get("status-text").textContent, "已同步新内容");
    assert.equal(board.get("character-count").textContent, "12");
    assert.equal(board.leave().defaultPrevented, false);
    await board.tick();
    assert.deepEqual(board.publicWrites, []);
    board.remote("Even older", timestamp);
    assert.equal(board.get("board-editor").value, "Their latest");
});

test("realtime text equal to the draft still supersedes an older pending update on undo", async () => {
    const board = await setup();
    board.input("board-editor", "Matching text");
    board.remote("Other text", "2026-09-12T12:00:01Z");
    board.remote("Matching text", "2026-09-12T12:00:02Z");
    board.input("board-editor", "Public A");
    assert.equal(board.get("board-editor").value, "Matching text");
    await board.tick();
    assert.deepEqual(board.publicWrites, []);
});

for (const remoteIsNewer of [true, false]) {
    test(`public updates during a save are ordered by server time, newer remote: ${remoteIsNewer}`, async () => {
        const board = await setup();
        const saving = deferred();
        board.service.savePublic = () => saving.promise;
        board.input("board-editor", "Local edit");
        await board.tick();
        board.remote("Remote edit", remoteIsNewer ? "2026-09-12T12:00:03Z" : "2026-09-12T12:00:01Z");
        assert.equal(board.get("board-editor").value, "Local edit");
        saving.resolve({ data: { content: "Local edit", updated_at: "2026-09-12T12:00:02Z" } });
        await board.flush();
        assert.equal(board.get("board-editor").value, remoteIsNewer ? "Remote edit" : "Local edit");
        assert.deepEqual(board.publicWrites, ["Local edit"]);
        assert.equal(board.leave().defaultPrevented, false);
    });
}

test("canceling the leave prompt keeps public and private autosave timers active", async () => {
    const board = await setup();
    await board.openPrivate();
    board.input("board-editor", "Public B");
    board.input("private-board-editor", "Private B");
    const timerCount = board.timers.size;
    assert.equal(board.leave().defaultPrevented, true);
    assert.equal(board.timers.size, timerCount);
    await board.tick();
    assert.deepEqual(board.publicWrites, ["Public B"]);
    assert.equal(board.savedPrivateText(0), "Private B");
    assert.equal(board.leave().defaultPrevented, false);
});

for (const failure of ["error response", "rejected promise"]) {
    test(`public ${failure} retains a copyable draft and can retry without another edit`, async () => {
        const board = await setup();
        board.service.savePublic = async () => {
            if (failure === "rejected promise") throw new Error("Offline");
            return { error: { message: "Offline" } };
        };
        board.input("board-editor", "Public unsaved");
        await board.tick();
        assert.equal(board.get("board-editor").value, "Public unsaved");
        assert.equal(board.get("public-save-recovery").hidden, false);
        assert.equal(board.leave().defaultPrevented, true);
        await board.click("copy-public-draft");
        assert.deepEqual(board.clipboard, ["Public unsaved"]);
        await board.language("en");
        assert.match(board.get("status-text").textContent, /Save failed/);
        assert.equal(board.get("public-copy-status").textContent, "Current text copied.");
        board.service.savePublic = async content => ({ data: { content, updated_at: timestamp } });
        await board.click("retry-public-save");
        assert.deepEqual(board.publicWrites, ["Public unsaved", "Public unsaved"]);
        assert.equal(board.get("public-save-recovery").hidden, true);
        assert.equal(board.leave().defaultPrevented, false);
    });
}

for (const latest of ["Public C", "Public A"]) {
    test(`public writes are serialized and drain the latest text: ${latest}`, async () => {
        const board = await setup();
        const first = deferred();
        board.service.savePublic = content => board.publicWrites.length === 1
            ? first.promise : Promise.resolve({ data: { content, updated_at: timestamp } });
        board.input("board-editor", "Public B");
        await board.tick();
        board.input("board-editor", latest);
        await board.tick();
        assert.deepEqual(board.publicWrites, ["Public B"]);
        assert.equal(board.leave().defaultPrevented, true);
        board.remote("Must not overwrite pending text");
        assert.equal(board.get("board-editor").value, latest);
        first.resolve({ data: { content: "Public B", updated_at: timestamp } });
        await board.flush();
        assert.deepEqual(board.publicWrites, ["Public B", latest]);
        assert.equal(board.leave().defaultPrevented, false);
    });
}

for (const failure of ["error response", "rejected promise", "encryption failure"]) {
    test(`private ${failure} cancels locking, keeps credentials and text, then retries`, async () => {
        const board = await setup();
        await board.openPrivate();
        if (failure === "encryption failure") board.service.encryptError = new Error("Encryption unavailable");
        else board.service.savePrivate = async () => {
            if (failure === "rejected promise") throw new Error("Offline");
            return { error: { message: "Offline" } };
        };
        board.input("private-board-editor", "Private unsaved");
        await board.click("public-tab");
        assert.equal(board.get("public-mode").hidden, true);
        assert.equal(board.get("private-workspace").hidden, false);
        assert.equal(board.get("private-board-editor").value, "Private unsaved");
        assert.equal(board.get("private-board-editor").readOnly, false);
        assert.equal(board.get("lock-private-room").disabled, false);
        assert.equal(board.get("private-save-recovery").hidden, false);
        assert.equal(board.leave().defaultPrevented, true);
        await board.click("copy-private-draft");
        assert.deepEqual(board.clipboard, ["Private unsaved"]);
        await board.language("en");
        assert.match(board.get("private-save-status").textContent, /Save failed/);
        board.service.encryptError = null;
        board.service.savePrivate = async () => (board.privateResult());
        await board.click("retry-private-save");
        assert.equal(board.savedPrivateText(board.privateWrites.length - 1), "Private unsaved");
        assert.equal(board.get("private-save-recovery").hidden, true);
        assert.equal(board.leave().defaultPrevented, false);
        await board.click("lock-private-room");
        assert.equal(board.get("private-workspace").hidden, true);
        assert.equal(board.get("private-board-editor").value, "");
    });
}

test("locking waits for all in-flight private revisions and temporarily prevents further edits", async () => {
    const board = await setup();
    await board.openPrivate();
    const first = deferred();
    const second = deferred();
    board.service.savePrivate = () => board.privateWrites.length === 1 ? first.promise : second.promise;
    board.input("private-board-editor", "Private B");
    await board.tick();
    board.input("private-board-editor", "Private C");
    const locking = board.click("lock-private-room");
    await board.flush();
    assert.equal(board.get("private-board-editor").readOnly, true);
    assert.equal(board.get("public-tab").disabled, true);
    assert.equal(board.get("lock-private-room").disabled, true);
    await board.tick();
    assert.equal(board.privateWrites.length, 1);
    first.resolve(board.privateResult());
    await board.flush();
    assert.equal(board.savedPrivateText(1), "Private C");
    assert.equal(board.get("private-workspace").hidden, false);
    assert.equal(board.get("private-board-editor").value, "Private C");
    assert.equal(board.leave().defaultPrevented, true);
    second.resolve(board.privateResult());
    await locking;
    assert.equal(board.get("private-workspace").hidden, true);
    assert.equal(board.get("private-board-editor").value, "");
    assert.equal(board.get("private-board-editor").readOnly, false);
    assert.equal(board.get("public-tab").disabled, false);
    assert.equal(board.leave().defaultPrevented, false);
});

test("failed initial creation keeps text entered while the first save was pending", async () => {
    const board = await setup();
    board.service.readPrivate = async () => ({ data: null });
    const first = deferred();
    board.service.savePrivate = () => first.promise;
    await board.click("private-tab");
    await board.click("show-create-room");
    board.get("new-room-password").value = "123456";
    board.get("confirm-room-password").value = "123456";
    const creating = board.get("create-room-form").emit("submit");
    await board.flush();
    assert.equal(board.get("private-workspace").hidden, false);
    assert.equal(board.get("public-tab").disabled, true);
    board.input("private-board-editor", "Typed during creation");
    await board.tick();
    assert.equal(board.privateWrites.length, 1);
    first.resolve({ error: { message: "Offline" } });
    await creating;
    assert.equal(board.get("private-board-editor").value, "Typed during creation");
    assert.equal(board.get("private-workspace").hidden, false);
    assert.equal(board.get("private-save-recovery").hidden, false);
    assert.equal(board.get("public-tab").disabled, false);
    assert.equal(board.leave().defaultPrevented, true);
    board.service.savePrivate = async () => (board.privateResult());
    await board.click("retry-private-save");
    assert.equal(board.savedPrivateText(1), "Typed during creation");
    assert.equal(board.leave().defaultPrevented, false);
});

test("entering a room cannot save blank text or exit while its read is pending", async () => {
    const board = await setup();
    const reading = deferred();
    board.service.readPrivate = () => reading.promise;
    await board.click("private-tab");
    board.get("private-room-password").value = "123456";
    const entering = board.get("private-room-form").emit("submit");
    await board.flush();
    assert.equal(board.get("public-tab").disabled, true);
    // Forced dispatch also exercises guards rather than relying only on the disabled buttons.
    await board.get("public-tab").emit("click");
    await board.get("lock-private-room").emit("click");
    await board.get("retry-private-save").emit("click");
    assert.equal(board.privateWrites.length, 0);
    reading.resolve({ data: board.record });
    await entering;
    assert.equal(board.get("private-board-editor").value, "Private A");
    assert.equal(board.get("private-workspace").hidden, false);
    assert.equal(board.get("public-tab").disabled, false);
    assert.equal(board.privateWrites.length, 0);
});

test("clipboard rejection selects the draft for manual copying", async () => {
    const board = await setup();
    board.service.savePublic = async () => ({ error: { message: "Offline" } });
    board.window.navigator.clipboard.writeText = async () => { throw new Error("Clipboard denied"); };
    board.input("board-editor", "Copy me manually");
    await board.tick();
    await board.click("copy-public-draft");
    assert.equal(board.get("board-editor").selected, true);
    assert.equal(board.get("board-editor").value, "Copy me manually");
    assert.match(board.get("public-copy-status").textContent, /⌘C \/ Ctrl\+C/);
    assert.equal(board.leave().defaultPrevented, true);
});


function sharedPrivateRoom(initial) {
    let record = { ...initial };
    let sequence = 1;
    const writes = [];
    return {
        get record() { return record; },
        get writes() { return writes; },
        async read() { return { data: { ...record }, error: null }; },
        async save(parameters) {
            writes.push(parameters);
            if (parameters.p_expected_revision !== record.revision) {
                return { error: { code: "PT409", message: "private_board_conflict" } };
            }
            record = { ...record, ciphertext: parameters.p_ciphertext, iv: parameters.p_iv, salt: parameters.p_salt, revision: revision(++sequence) };
            return { data: [{ revision: record.revision, expires_at: record.expires_at }], error: null };
        },
        content() { return JSON.parse(Buffer.from(record.ciphertext, "base64").toString()).content; }
    };
}

test("a stale private-room editor cannot overwrite another person's saved text and can explicitly merge", async () => {
    const first = await setup();
    const second = await setup();
    const server = sharedPrivateRoom(first.record);
    for (const board of [first, second]) {
        board.service.readPrivate = () => server.read();
        board.service.savePrivate = parameters => server.save(parameters);
        await board.openPrivate();
    }
    first.input("private-board-editor", "Private A\nFirst person's addition");
    await first.tick();
    assert.equal(server.content(), "Private A\nFirst person's addition");
    second.input("private-board-editor", "Private A\nSecond person's addition");
    await second.tick();
    assert.equal(server.content(), "Private A\nFirst person's addition");
    assert.equal(second.get("private-board-editor").value, "Private A\nSecond person's addition");
    assert.equal(second.get("private-latest-editor").value, server.content());
    assert.equal(second.get("private-conflict-recovery").hidden, false);
    assert.equal(second.get("retry-private-save").disabled, true);
    assert.equal(second.leave().defaultPrevented, true);
    await second.language("en");
    assert.match(second.get("private-save-status").textContent, /Room changed/);
    const merged = "Private A\nFirst person's addition\nSecond person's addition";
    second.input("private-board-editor", merged);
    await second.tick();
    assert.equal(server.writes.length, 2, "Conflicting drafts must not autosave against a refreshed revision");
    await second.click("save-private-merge");
    assert.equal(server.writes[2].p_expected_revision, revision(2));
    assert.equal(server.content(), merged);
    assert.equal(second.get("private-conflict-recovery").hidden, true);
    assert.equal(second.get("private-save-recovery").hidden, true);
    assert.equal(second.leave().defaultPrevented, false);
});

test("a merge also checks its displayed revision if the room changes again", async () => {
    const board = await setup();
    const server = sharedPrivateRoom(board.record);
    board.service.readPrivate = () => server.read();
    board.service.savePrivate = parameters => server.save(parameters);
    await board.openPrivate();
    await server.save({ p_expected_revision: revision(1), p_ciphertext: Buffer.from(JSON.stringify({ version: 1, content: "Other version" })).toString("base64"), p_iv: server.record.iv, p_salt: server.record.salt });
    board.input("private-board-editor", "My draft");
    await board.tick();
    assert.equal(board.get("private-latest-editor").value, "Other version");
    await server.save({ p_expected_revision: revision(2), p_ciphertext: Buffer.from(JSON.stringify({ version: 1, content: "Newest version" })).toString("base64"), p_iv: server.record.iv, p_salt: server.record.salt });
    board.input("private-board-editor", "My draft + Other version");
    await board.click("save-private-merge");
    assert.equal(server.content(), "Newest version");
    assert.equal(board.get("private-board-editor").value, "My draft + Other version");
    assert.equal(board.get("private-latest-editor").value, "Newest version");
    assert.equal(board.leave().defaultPrevented, true);
});

test("a conflict with a temporarily unreadable latest version keeps the draft and can reload", async () => {
    const board = await setup();
    await board.openPrivate();
    board.service.savePrivate = async () => ({ error: { code: "PT409" } });
    board.service.readPrivate = async () => { throw new Error("Offline"); };
    board.input("private-board-editor", "Preserve me");
    await board.tick();
    assert.equal(board.get("private-board-editor").value, "Preserve me");
    assert.equal(board.get("save-private-merge").disabled, true);
    assert.equal(board.get("retry-private-save").disabled, true);
    board.service.readPrivate = async () => ({ data: { ...board.record, revision: revision(2), ciphertext: Buffer.from(JSON.stringify({ version: 1, content: "Their latest text" })).toString("base64") } });
    await board.click("refresh-private-latest");
    assert.equal(board.get("private-latest-editor").value, "Their latest text");
    assert.equal(board.get("save-private-merge").disabled, false);
    assert.equal(board.get("private-board-editor").value, "Preserve me");
});

for (const action of ["lock-private-room", "public-tab"]) {
    test(`an expired room allows a confirmed exit via ${action} and preserves the draft on cancel`, async () => {
        const board = await setup();
        await board.openPrivate();
        board.remote("Latest public update");
        assert.equal(board.get("board-status").hidden, true);
        assert.equal(board.get("private-room-expiry-text").hidden, false);
        assert.equal(board.get("private-room-state").textContent, "当前房间已解锁");
        board.service.savePrivate = async () => ({ error: { code: "PT409" } });
        board.service.readPrivate = async () => ({ data: null });
        board.input("private-board-editor", "Keep me");
        await board.tick();
        assert.match(board.get("private-save-status").textContent, /过期/);
        assert.equal(board.get("private-room-state").textContent, board.get("private-save-status").textContent);
        assert.equal(board.get("private-room-expiry-text").hidden, true);
        assert.equal(board.get("private-conflict-recovery").hidden, true);
        assert.equal(board.get("retry-private-save").hidden, true);
        const prompts = [];
        board.window.confirm = message => { prompts.push(message); return false; };
        await board.click(action);
        assert.match(prompts[0], /放弃草稿/);
        assert.equal(board.get("private-workspace").hidden, false);
        assert.equal(board.get("private-board-editor").value, "Keep me");
        assert.equal(board.leave().defaultPrevented, true);
        await board.language("en");
        board.input("private-board-editor", "Still here");
        assert.match(board.get("private-save-status").textContent, /expired/);
        assert.equal(board.get("private-room-state").textContent, board.get("private-save-status").textContent);
        assert.equal(board.get("private-room-expiry-text").hidden, true);
        await board.click("copy-private-draft");
        assert.deepEqual(board.clipboard, ["Still here"]);
        board.window.confirm = message => { prompts.push(message); return true; };
        await board.click(action);
        assert.match(prompts[1], /Discard the draft/);
        assert.equal(board.get("public-mode").hidden, action !== "public-tab");
        assert.equal(board.get("board-status").hidden, action !== "public-tab");
        assert.equal(board.get("private-workspace").hidden, true);
        assert.equal(board.get("private-board-editor").value, "");
        assert.equal(board.privateWrites.length, 1);
        assert.equal(board.leave().defaultPrevented, false);
        await board.click("private-tab");
        await board.click("show-create-room");
        assert.equal(board.get("private-create-panel").hidden, false);
        board.service.savePrivate = async () => board.privateResult();
        board.get("new-room-password").value = "123456";
        board.get("confirm-room-password").value = "123456";
        await board.get("create-room-form").emit("submit");
        assert.equal(board.get("private-room-state").textContent, "Current room unlocked");
        assert.equal(board.get("private-room-expiry-text").hidden, false);
        assert.match(board.get("private-room-expiry-text").textContent, /Content expires/);
        assert.equal(board.get("private-save-status").textContent, "Saved and encrypted");
        assert.equal(board.get("board-status").hidden, true);
    });
}

test("a lost successful private save response is verified rather than overwritten on retry", async () => {
    const board = await setup();
    const server = sharedPrivateRoom(board.record);
    board.service.readPrivate = () => server.read();
    let loseResponse = true;
    board.service.savePrivate = async parameters => {
        const response = await server.save(parameters);
        if (loseResponse && !response.error) { loseResponse = false; throw new Error("Response lost"); }
        return response;
    };
    await board.openPrivate();
    board.input("private-board-editor", "A saved but unacknowledged draft");
    await board.tick();
    assert.equal(board.leave().defaultPrevented, true);
    await board.click("retry-private-save");
    assert.equal(server.content(), "A saved but unacknowledged draft");
    assert.equal(board.get("private-conflict-recovery").hidden, true);
    assert.equal(board.leave().defaultPrevented, false);
    assert.equal(server.writes.length, 2);
});

test("a backend missing versioned RPCs prompts an upgrade without invoking the unsafe legacy RPC", async () => {
    const board = await setup();
    board.service.readPrivate = async () => ({ error: { code: "PGRST202" } });
    await board.click("private-tab");
    board.get("private-room-password").value = "123456";
    await board.get("private-room-form").emit("submit");
    assert.equal(board.get("private-workspace").hidden, true);
    assert.match(board.get("room-message").textContent, /升级/);
    assert.deepEqual(board.privateWrites, []);
    assert.deepEqual(board.rpcCalls, ["read_private_board_versioned"]);
});

test("a backend missing version tokens cannot be used for private editing", async () => {
    const board = await setup();
    const { revision: ignored, ...legacyRecord } = board.record;
    board.service.readPrivate = async () => ({ data: legacyRecord });
    await board.click("private-tab");
    board.get("private-room-password").value = "123456";
    await board.get("private-room-form").emit("submit");
    assert.equal(board.get("private-workspace").hidden, true);
    assert.match(board.get("room-message").textContent, /升级/);
    assert.deepEqual(board.privateWrites, []);
});

test("an unavailable versioned writer preserves a copyable draft without fallback", async () => {
    const board = await setup();
    await board.openPrivate();
    board.service.savePrivate = async () => ({ error: { code: "PGRST202" } });
    board.input("private-board-editor", "Keep this through the upgrade");
    await board.tick();
    assert.match(board.get("private-save-message").textContent, /升级/);
    assert.equal(board.get("private-board-editor").value, "Keep this through the upgrade");
    await board.click("copy-private-draft");
    assert.deepEqual(board.clipboard, ["Keep this through the upgrade"]);
    assert.equal(board.leave().defaultPrevented, true);
    assert.deepEqual(board.rpcCalls, ["read_private_board_versioned", "save_private_board_if_current"]);
});

test("new rooms use a null expected revision, never the unconditional writer", async () => {
    const board = await setup();
    board.service.readPrivate = async () => ({ data: null });
    await board.click("private-tab");
    await board.click("show-create-room");
    board.get("new-room-password").value = "123456";
    board.get("confirm-room-password").value = "123456";
    await board.get("create-room-form").emit("submit");
    assert.equal(board.privateWrites[0].p_expected_revision, null);
    assert.equal(board.rpcCalls.includes("save_private_board"), false);
});

test("real AES-GCM accepts the full 20,000-character Chinese and worst JSON-escaped text capacity", async () => {
    const board = await setup({ crypto: require("node:crypto").webcrypto });
    board.service.readPrivate = async () => ({ data: null });
    board.service.savePrivate = async parameters => {
        assert.ok(parameters.p_ciphertext.length <= 200000);
        return board.privateResult();
    };
    await board.click("private-tab");
    await board.click("show-create-room");
    board.get("new-room-password").value = "123456";
    board.get("confirm-room-password").value = "123456";
    await board.get("create-room-form").emit("submit");
    for (const [text, ciphertextLength] of [["中".repeat(20000), 80056], ["\u0000".repeat(20000), 160056], ["\ud800".repeat(20000), 160056]]) {
        board.input("private-board-editor", text);
        await board.tick();
        await board.flush();
        // WebCrypto runs on the worker pool, so explicitly await the current save before asserting.
        await board.get("retry-private-save").emit("click");
        assert.equal(board.privateWrites.at(-1).p_ciphertext.length, ciphertextLength);
        assert.equal(board.get("private-save-recovery").hidden, true);
        assert.equal(board.leave().defaultPrevented, false);
    }
});


test("a legacy returned 40001 conflict still preserves the draft during a service rollout", async () => {
    const board = await setup();
    await board.openPrivate();
    board.service.savePrivate = async () => ({ error: { code: "40001", message: "private_board_conflict" } });
    board.service.readPrivate = async () => ({ data: { ...board.record, revision: revision(2), ciphertext: Buffer.from(JSON.stringify({ version: 1, content: "Other person's saved text" })).toString("base64") } });
    board.input("private-board-editor", "My unsaved text");
    await board.tick();
    assert.equal(board.get("private-board-editor").value, "My unsaved text");
    assert.equal(board.get("private-latest-editor").value, "Other person's saved text");
    assert.equal(board.get("private-conflict-recovery").hidden, false);
    assert.equal(board.get("retry-private-save").disabled, true);
    assert.equal(board.leave().defaultPrevented, true);
});
