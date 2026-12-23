import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../static/js/playlist-view.js', import.meta.url), 'utf8');
const start = source.indexOf('function moveSongBlock');
assert.notEqual(start, -1, 'playlist view must define the block move');

const context = vm.createContext({});
vm.runInContext(source.slice(start, source.indexOf('window.createPlaylistViewModule', start)), context);
const { moveSongBlock, songRange } = context;
const original = [1, 2, 3, 4, 5, 6];

// Scattered songs 2 and 5 travel together: dragging 5 to the top keeps their order.
assert.deepEqual([...moveSongBlock(original, [5, 1, 2, 3, 4, 6], 5, new Set([2, 5]))], [2, 5, 1, 3, 4, 6]);
// Dragging 2 to the bottom.
assert.deepEqual([...moveSongBlock(original, [1, 3, 4, 5, 6, 2], 2, new Set([2, 5]))], [1, 3, 4, 6, 2, 5]);
// Dragging a song outside the selection moves only that song.
assert.deepEqual([...moveSongBlock(original, [6, 1, 2, 3, 4, 5], 6, new Set([2, 3]))], [6, 1, 2, 3, 4, 5]);

assert.deepEqual([...songRange(original, 2, 4)], [2, 3, 4]);
assert.deepEqual([...songRange(original, 4, 2)], [2, 3, 4]);
assert.deepEqual([...songRange(original, null, 3)], [3]);
