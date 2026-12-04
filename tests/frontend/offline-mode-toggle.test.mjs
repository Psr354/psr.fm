import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../static/js/offline-storage.js', import.meta.url), 'utf8');

function createHarness(initialOnline = true) {
    const store = new Map();
    const statusAttrs = new Map();
    const statusClasses = new Set();
    const statusEl = {
        textContent: 'Online',
        title: '',
        classList: {
            toggle(name, force) {
                if (force) statusClasses.add(name);
                else statusClasses.delete(name);
            },
            has(name) {
                return statusClasses.has(name);
            }
        },
        setAttribute(k, v) {
            statusAttrs.set(k, String(v));
        },
        getAttribute(k) {
            return statusAttrs.get(k);
        }
    };
    const userNameEl = { textContent: 'Tester' };
    const state = { offlineMode: false, currentPlaylist: null };
    const nav = { onLine: initialOnline };

    const context = vm.createContext({
        window: { state },
        document: {
            querySelector(sel) {
                return sel === '.user-status' ? statusEl : null;
            },
            getElementById(id) {
                if (id === 'user-name') return userNameEl;
                return null;
            }
        },
        localStorage: {
            getItem(k) { return store.has(k) ? store.get(k) : null; },
            setItem(k, v) { store.set(k, String(v)); },
            removeItem(k) { store.delete(k); }
        },
        navigator: nav,
        console
    });
    context.window.window = context.window;
    vm.runInContext(source, context);
    return { win: context.window, nav, statusEl, statusClasses, state };
}

// 1. Online initially -> toggle manual offline ON -> stays offline even while navigator.onLine is true
{
    const { win, statusEl, statusClasses } = createHarness(true);
    assert.equal(win.isOfflineMode(), false);
    win.setManualOfflineMode(true);
    assert.equal(win.isManualOfflineMode(), true);
    assert.equal(win.isOfflineMode(), true);
    assert.equal(statusEl.textContent, 'Offline');
    assert.equal(statusClasses.has('is-offline'), true);
    assert.equal(statusEl.getAttribute('aria-pressed'), 'true');

    // Toggle manual offline OFF while online -> returns to Online
    win.setManualOfflineMode(false);
    assert.equal(win.isManualOfflineMode(), false);
    assert.equal(win.isOfflineMode(), false);
    assert.equal(statusEl.textContent, 'Online');
    assert.equal(statusClasses.has('is-offline'), false);
    assert.equal(statusEl.getAttribute('aria-pressed'), 'false');
}

// 2. Internet drops (navigator.onLine = false) -> automatically offline even if manual offline is false
{
    const { win, nav, statusEl } = createHarness(true);
    nav.onLine = false;
    win.setOfflineMode(false);
    assert.equal(win.isOfflineMode(), true);
    assert.equal(statusEl.textContent, 'Offline');

    // Trying to turn manual offline OFF while no internet -> remains offline
    win.setManualOfflineMode(false);
    assert.equal(win.isOfflineMode(), true);
    assert.equal(statusEl.textContent, 'Offline');

    // Internet comes back -> returns to Online when manual offline is false
    nav.onLine = true;
    win.setOfflineMode(false);
    assert.equal(win.isOfflineMode(), false);
    assert.equal(statusEl.textContent, 'Online');
}

// 3. Manual offline ON -> internet drops and reconnects -> stays offline until manually turned off
{
    const { win, nav, statusEl } = createHarness(true);
    win.setManualOfflineMode(true);
    nav.onLine = false;
    win.setOfflineMode(true);
    nav.onLine = true;
    win.setOfflineMode(false);
    assert.equal(win.isManualOfflineMode(), true);
    assert.equal(win.isOfflineMode(), true);
    assert.equal(statusEl.textContent, 'Offline');
}

console.log('Offline mode toggle checks passed.');
