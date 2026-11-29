import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../static/js/lyrics.js', import.meta.url), 'utf8');
const startMarker = '// Per-song lyrics panel colors helpers';
const endMarker = '// End per-song lyrics panel colors helpers';
const startIdx = source.indexOf(startMarker);
const endIdx = source.indexOf(endMarker, startIdx);

assert.notEqual(startIdx, -1, 'lyrics panel color helpers start marker must exist');
assert.notEqual(endIdx, -1, 'lyrics panel color helpers end marker must exist');

const storageMap = new Map();
const context = vm.createContext({
    document: { body: { dataset: { userId: '42' } } },
    localStorage: {
        getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
        setItem: (key, val) => storageMap.set(key, String(val)),
    },
});

vm.runInContext(source.slice(startIdx, endIdx), context);

// 1. Hex normalization
assert.equal(vm.runInContext(`normalizeLyricsHex('#3af')`, context), '#33AAFF');
assert.equal(vm.runInContext(`normalizeLyricsHex(' 12aBef ')`, context), '#12ABEF');
for (const invalid of ['', null, '#12', '#12345', '#GGGGGG', 'red']) {
    context.invalidHex = invalid;
    assert.equal(vm.runInContext(`normalizeLyricsHex(invalidHex)`, context), null);
}

// 2. Per-song isolation & persistence (including bgEnd and style)
assert.equal(vm.runInContext(`getLyricsPanelColors('song-1')`, context), null);
vm.runInContext(`setLyricsPanelColors('song-1', { bg: '#2e1065', bgEnd: '#be185d', accent: '#fb923c', text: '#fff7ed', style: 'wave' })`, context);
assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(`getLyricsPanelColors('song-1')`, context))),
    { bg: '#2E1065', bgEnd: '#BE185D', accent: '#FB923C', text: '#FFF7ED', style: 'wave' }
);
assert.equal(vm.runInContext(`getLyricsPanelColors('song-2')`, context), null);

// Invalid style is ignored
vm.runInContext(`setLyricsPanelColors('song-1', { style: 'unknown-style' })`, context);
assert.equal(vm.runInContext(`getLyricsPanelColors('song-1').style`, context), 'wave');

// Reloading from localStorage preserves per-song overrides
vm.runInContext(`loadLyricsPanelOverrides()`, context);
assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(`getLyricsPanelColors('song-1')`, context))),
    { bg: '#2E1065', bgEnd: '#BE185D', accent: '#FB923C', text: '#FFF7ED', style: 'wave' }
);

// 3. CSS variable generation for gradasi, wave, and light panels
const waveVars = JSON.parse(JSON.stringify(vm.runInContext(
    `buildLyricsPanelStyleVars({ bg: '#2e1065', bgEnd: '#be185d', accent: '#fb923c', text: '#fff7ed', style: 'wave' })`,
    context
)));
assert.equal(waveVars['--lyrics-panel-accent'], '#FB923C');
assert.equal(waveVars['--lyrics-panel-accent-rgb'], '251, 146, 60');
assert.equal(waveVars['--lyrics-panel-text'], '#FFF7ED');
assert.equal(waveVars['--lyrics-panel-bg-end'], '#BE185D');
assert.ok(waveVars['--lyrics-panel-bg'].startsWith('linear-gradient(135deg, #2E1065 0%, #BE185D 38%,'));
assert.equal(waveVars['--lyrics-panel-surface'], 'rgba(255, 255, 255, 0.04)');

const lightVars = JSON.parse(JSON.stringify(vm.runInContext(
    `buildLyricsPanelStyleVars({ bg: '#f4f1ea', bgEnd: '#e7e1d5', accent: '#2563eb', text: '#1e293b', style: 'gradasi' })`,
    context
)));
assert.equal(lightVars['--lyrics-panel-surface'], 'rgba(0, 0, 0, 0.055)');
assert.equal(lightVars['--lyrics-panel-text'], '#1E293B');
assert.equal(lightVars['--lyrics-panel-bg'], 'linear-gradient(155deg, #F4F1EA, #E7E1D5)');

// 4. Resetting one song does not affect another
vm.runInContext(`setLyricsPanelColors('song-2', { bg: '#1c0c12', accent: '#f43f5e', text: '#fff1f2' })`, context);
vm.runInContext(`resetLyricsPanelColors('song-1')`, context);
assert.equal(vm.runInContext(`getLyricsPanelColors('song-1')`, context), null);
assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(`getLyricsPanelColors('song-2')`, context))),
    { bg: '#1C0C12', accent: '#F43F5E', text: '#FFF1F2' }
);
