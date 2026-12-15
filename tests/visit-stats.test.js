const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../static/js/visit-stats.js'), 'utf8');

test('local previews never load the public visitor counter', () => {
    for (const origin of ['file:///tmp/index.html', 'http://127.0.0.1:5500/', 'http://localhost:9000/']) {
        const status = { hidden: false };
        vm.runInNewContext(source, {
            document: { querySelector: () => status },
            window: { location: new URL(origin) }
        });
        assert.equal(status.hidden, true);
    }
});

test('content and tool pages count once without executing remote code or passing form data', async () => {
    const requests = [];
    const timers = [];
    const location = new URL('https://zhuzhenfang.com/board/?preview=example#private');
    const document = { readyState: 'complete', querySelector: () => null };
    vm.runInNewContext(source, {
        document, location,
        window: { setTimeout(callback) { timers.push(callback); } },
        async fetch(url, options) {
            requests.push({ url, options });
            throw new Error('Offline');
        }
    });
    assert.equal(requests.length, 0);
    timers.forEach(callback => callback());
    await Promise.resolve();
    assert.equal(requests.length, 1);
    const { url, options } = requests[0];
    assert.match(url, /^https:\/\/busuanzi\.ibruce\.info\/busuanzi\?jsonpCallback=BusuanziCallback_\d+$/);
    assert.equal(options.referrer, 'https://zhuzhenfang.com/board/');
    assert.equal(options.mode, 'no-cors');
    assert.equal(options.body, undefined);
});

test('homepages still display both totals when the counter responds after the timeout', () => {
    const loading = { hidden: false };
    const failed = { hidden: true };
    const status = { hidden: false, querySelector: selector => selector.includes('loading') ? loading : failed };
    const values = { busuanzi_value_site_pv: { textContent: '—' }, busuanzi_value_site_uv: { textContent: '—' } };
    const timers = new Map();
    const scripts = [];
    let changed, loaded;
    const document = {
        readyState: 'loading', querySelector: () => status,
        getElementById: id => values[id], createElement: () => ({}),
        head: { appendChild: script => scripts.push(script) }
    };
    vm.runInNewContext(source, {
        document,
        window: {
            addEventListener(type, listener) { assert.equal(type, 'load'); loaded = listener; },
            setTimeout(fn, delay) { timers.set(delay, fn); return delay; },
            clearTimeout(delay) { timers.delete(delay); }
        },
        MutationObserver: class {
            constructor(fn) { changed = fn; }
            observe() {}
            disconnect() {}
        }
    });
    assert.equal(scripts.length, 0);
    loaded();
    timers.get(0)();
    assert.equal(scripts.length, 1);
    assert.match(scripts[0].src, /busuanzi\.pure\.mini\.js$/);
    timers.get(8000)();
    assert.equal(failed.hidden, false);
    values.busuanzi_value_site_pv.textContent = '123';
    changed();
    assert.equal(status.hidden, false);
    values.busuanzi_value_site_uv.textContent = '45';
    changed();
    assert.equal(status.hidden, true);
});
