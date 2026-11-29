import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../static/js/poster.js', import.meta.url), 'utf8');
const functionStart = source.indexOf('function reconcilePosterSelection');

assert.notEqual(functionStart, -1, 'poster selection must reconcile with playlist changes');

const functionSource = source.slice(
    functionStart,
    source.indexOf('let renderedCards', functionStart)
);
const context = vm.createContext({
    selectedIds: new Set(),
    posterPlaylistId: null,
    cardOverrides: new Map(),
    activeCardId: null,
});
vm.runInContext(functionSource, context);

const songs = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1) }));

vm.runInContext(`reconcilePosterSelection('playlist-a', ${JSON.stringify(songs.slice(0, 3))})`, context);
assert.deepEqual([...context.selectedIds], ['1', '2', '3']);

vm.runInContext(`cardOverrides.set('1', { startColor: '#112233' }); activeCardId = '1'`, context);
vm.runInContext(`reconcilePosterSelection('playlist-b', ${JSON.stringify(songs)})`, context);
assert.deepEqual([...context.selectedIds], ['1', '2', '3', '4']);
assert.equal(context.cardOverrides.size, 0);
assert.equal(context.activeCardId, null);

vm.runInContext(`selectedIds = new Set(['5']); reconcilePosterSelection('playlist-b', ${JSON.stringify(songs)})`, context);
assert.deepEqual([...context.selectedIds], ['5']);
