// ==========================================
// PLAYLIST, LIBRARY & DASHBOARD VIEWS MODULE
// ==========================================
// New song order after a drag: every selected song travels with the dragged one,
// lands where it was dropped, and keeps its original relative order.
function moveSongBlock(originalIds, droppedIds, draggedId, selectedIds) {
    if (!selectedIds.has(draggedId)) return droppedIds;
    const block = originalIds.filter((id) => selectedIds.has(id));
    return droppedIds.flatMap((id) => {
        if (id === draggedId) return block;
        return selectedIds.has(id) ? [] : [id];
    });
}

// Ids from the anchor to the clicked row, in either direction.
function songRange(ids, anchorId, targetId) {
    const from = ids.indexOf(anchorId);
    const to = ids.indexOf(targetId);
    if (to < 0) return [];
    if (from < 0) return [targetId];
    return ids.slice(Math.min(from, to), Math.max(from, to) + 1);
}

window.createPlaylistViewModule = function createPlaylistViewModule(app) {
    const { state, el } = app;
    const escapeHtml = (...args) => app.escapeHtml(...args);
    const mediaUrlName = (...args) => app.mediaUrlName(...args);
    const albumArtUrl = (...args) => app.albumArtUrl(...args);
    const formatTime = (...args) => app.formatTime(...args);
    const formatBytes = (...args) => app.formatBytes(...args);
    const debounce = (...args) => app.debounce(...args);
    const showToast = (...args) => app.showToast(...args);
    const renderEmptyState = (...args) => app.renderEmptyState(...args);
    const fetchWithTimeout = (...args) => app.fetchWithTimeout(...args);
    const isOfflineMode = () => app.isOfflineMode();
    const setOfflineMode = (enabled) => app.setOfflineMode(enabled);
    const getOfflinePlaylists = () => app.getOfflinePlaylists();
    const getOfflinePlaylist = (id) => app.getOfflinePlaylist(id);
    const updateOfflineButton = () => app.updateOfflineButton();
    const saveOfflinePlaylist = (p) => app.saveOfflinePlaylist(p);
    const showView = (name) => app.showView(name);
    const setMobileMenu = (open) => app.setMobileMenu(open);
    const openDownloadModal = (...args) => app.openDownloadModal(...args);
    const triggerDownload = (...args) => app.triggerDownload(...args);
    const triggerLibraryDownload = (...args) => app.triggerLibraryDownload(...args);
    const playSong = (...args) => app.playSong(...args);
    const playLibrarySong = (...args) => app.playLibrarySong(...args);
    const openSongContextMenu = (...args) => app.openSongContextMenu(...args);
    const addSongLongPress = (...args) => app.addSongLongPress(...args);

    // Search
    let searchRequestId = 0;
    document.getElementById('search-input')?.addEventListener('input', debounce(async (e) => {
        const query = e.target.value.trim();
        const searchResults = document.getElementById('search-results');
        if (query.length > 1) {
            const requestId = ++searchRequestId;
            const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
            if (!response.ok || requestId !== searchRequestId) return;
            const results = await response.json();
            if (requestId !== searchRequestId) return;
            renderSongs(results, 'search-results', false);
        } else {
            searchRequestId += 1;
            renderEmptyState(searchResults, {
                icon: 'fa-search',
                title: 'Search your library',
                body: 'Type at least two characters to find a song or artist in this account.'
            });
        }
    }, 300));

    async function loadLibrarySongs(query = state.libraryQuery, page = state.libraryPage) {
        const libraryList = document.getElementById('library-songs-list');
        if (!libraryList) return;
        const pageSize = 50;
        state.libraryQuery = query;
        state.libraryPage = page;
        try {
            const params = new URLSearchParams({limit: pageSize, offset: (page - 1) * pageSize});
            if (query) params.set('q', query);
            const suffix = `?${params.toString()}`;
            const songs = await (await fetch(`/api/library-songs${suffix}`)).json();
            state.librarySongs = songs;
            renderLibrarySongs(songs, page, pageSize);
        } catch (err) {
            renderEmptyState(libraryList, {
                icon: 'fa-triangle-exclamation',
                title: 'Library unavailable',
                body: 'Try opening Library Songs again in a moment.'
            });
        }
    }

    function renderLibrarySongs(songs, page = state.libraryPage, pageSize = 50) {
        const container = document.getElementById('library-songs-list');
        const pagination = document.getElementById('library-pagination');
        const previousButton = document.getElementById('library-prev-page');
        const nextButton = document.getElementById('library-next-page');
        const pageLabel = document.getElementById('library-page-label');
        if (!container) return;

        container.innerHTML = '';
        if (!songs.length) {
            if (pagination) pagination.hidden = true;
            renderEmptyState(container, {
                icon: 'fa-record-vinyl',
                title: 'No songs in Library Songs yet',
                body: 'Downloaded songs from every account will appear here.'
            });
            return;
        }

        if (pagination) pagination.hidden = false;
        if (previousButton) previousButton.disabled = page === 1;
        if (nextButton) nextButton.disabled = songs.length < pageSize;
        if (pageLabel) pageLabel.textContent = `Page ${page}`;

        songs.forEach((song, index) => {
            const div = document.createElement('div');
            div.className = 'song-item library-song-item';
            div.setAttribute('data-id', String(song.id));
            div.innerHTML = `
                <img src="${albumArtUrl(song.album_art)}" class="song-art" alt="" loading="lazy" data-fallback="icon">
                <div class="song-info">
                    <div class="song-title">${escapeHtml(song.title)}</div>
                    <div class="song-artist">${escapeHtml(song.artist || 'Unknown')}</div>
                </div>
                <div class="library-song-meta">
                    <span><i class="fas fa-users"></i> Added by ${song.owner_count || 1} user${Number(song.owner_count || 1) === 1 ? '' : 's'}</span>
                    ${song.in_my_library ? '<span class="in-library-pill">Already in your library</span>' : ''}
                </div>
                <div class="song-duration">${formatTime(song.duration_seconds)}</div>
                <button class="icon-btn play-library-song" data-id="${song.id}" title="Play preview"><i class="fas fa-play"></i></button>
                <button class="icon-btn download-song" data-id="${song.id}" title="Download"><i class="fas fa-download"></i></button>
                <button class="btn-primary compact library-add-btn" data-id="${song.id}"><i class="fas fa-plus"></i> Add</button>
            `;
            div.querySelector('.library-add-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                openDownloadModal(song);
            });
            div.querySelector('.play-library-song')?.addEventListener('click', (e) => {
                e.stopPropagation();
                playLibrarySong(song, songs, index);
            });
            div.querySelector('.download-song')?.addEventListener('click', (e) => {
                e.stopPropagation();
                triggerLibraryDownload(song.id, song.title, song.artist);
            });
            div.addEventListener('contextmenu', (event) => {
                openSongContextMenu(song, event, {isLibrary: true, play: () => playLibrarySong(song, songs, index)});
            });
            addSongLongPress(div, song, {isLibrary: true, play: () => playLibrarySong(song, songs, index)});
            container.appendChild(div);
        });
    }

    document.getElementById('library-search-input')?.addEventListener('input', debounce((e) => {
        loadLibrarySongs(e.target.value.trim(), 1);
    }, 300));

    document.getElementById('library-prev-page')?.addEventListener('click', () => {
        if (state.libraryPage > 1) loadLibrarySongs(state.libraryQuery, state.libraryPage - 1);
    });

    document.getElementById('library-next-page')?.addEventListener('click', () => {
        loadLibrarySongs(state.libraryQuery, state.libraryPage + 1);
    });

    document.getElementById('save-playlist-offline-btn')?.addEventListener('click', () => {
        if (state.currentPlaylist) saveOfflinePlaylist(state.currentPlaylist);
    });

    async function loadPlaylists() {
        let playlists;
        if (isOfflineMode()) {
            playlists = await getOfflinePlaylists();
        } else {
            try {
                const response = await fetchWithTimeout('/api/playlists');
                if (!response.ok) throw new Error('Playlist request failed');
                playlists = await response.json();
                setOfflineMode(false);
            } catch (error) {
                console.warn('Server is unreachable; using offline playlists instead.', error);
                setOfflineMode(true);
                playlists = await getOfflinePlaylists();
            }
        }
        const list = document.getElementById('playlist-list');
        if (!list) return;
        list.innerHTML = '';
        const canReorderPlaylists = !isOfflineMode();
        playlists.forEach(p => {
            const li = document.createElement('li');
            li.className = 'playlist-item';
            if (p.id === state.currentPlaylistId) li.classList.add('active');
            li.setAttribute('data-id', p.id);
            li.draggable = canReorderPlaylists;
            const coverSrc = p.cover_art
                ? `/static/album_art/${mediaUrlName(p.cover_art)}`
                : "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 24 24' fill='%23555'><path d='M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z'/></svg>";
            li.innerHTML = `<img src="${coverSrc}" alt=""> <span>${escapeHtml(p.name)}</span>`;
            li.addEventListener('click', () => openPlaylist(p));
            list.appendChild(li);
        });
        if (canReorderPlaylists && playlists.length > 1) {
            attachSidebarPlaylistReorder(list);
        }
        return playlists;
    }

    function attachSidebarPlaylistReorder(list) {
        if (list.dataset.reorderBound === 'true') return;
        list.dataset.reorderBound = 'true';

        let draggedEl = null;
        let initialOrder = [];

        const getCurrentOrder = () => Array.from(list.querySelectorAll('.playlist-item'))
            .map(el => Number.parseInt(el.getAttribute('data-id'), 10))
            .filter(id => Number.isInteger(id));

        const getAfterItem = (y) => {
            const candidates = [...list.querySelectorAll('.playlist-item:not(.dragging)')];
            return candidates.reduce((closest, child) => {
                const box = child.getBoundingClientRect();
                const offset = y - box.top - box.height / 2;
                if (offset < 0 && offset > closest.offset) {
                    return {offset, element: child};
                }
                return closest;
            }, {offset: Number.NEGATIVE_INFINITY, element: null}).element;
        };

        list.addEventListener('dragstart', (e) => {
            const item = e.target.closest('.playlist-item');
            if (!item || isOfflineMode()) {
                e.preventDefault();
                return;
            }
            draggedEl = item;
            initialOrder = getCurrentOrder();
            item.classList.add('dragging');
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', item.getAttribute('data-id') || '');
            }
        });

        list.addEventListener('dragover', (e) => {
            if (!draggedEl) return;
            e.preventDefault();
            const afterElement = getAfterItem(e.clientY);
            if (afterElement == null) list.appendChild(draggedEl);
            else list.insertBefore(draggedEl, afterElement);
        });

        const finishDrag = async () => {
            if (!draggedEl) return;
            draggedEl.classList.remove('dragging');
            draggedEl = null;
            const nextOrder = getCurrentOrder();
            if (nextOrder.length === initialOrder.length && nextOrder.every((id, idx) => id === initialOrder[idx])) {
                return;
            }
            try {
                const res = await fetch('/api/playlists/reorder', {
                    method: 'PUT',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({playlist_ids: nextOrder}),
                });
                if (!res.ok) {
                    const data = await res.json().catch(() => ({}));
                    throw new Error(data.error || 'Failed to reorder playlists');
                }
            } catch (err) {
                showToast(err.message || 'Failed to reorder playlists', 'error');
                loadPlaylists();
            }
        };

        list.addEventListener('dragend', finishDrag);
        list.addEventListener('drop', (e) => {
            e.preventDefault();
            finishDrag();
        });
    }

    async function openPlaylist(playlist) {
        state.currentPlaylistId = playlist.id;
        state.viewedPlaylistId = playlist.id;
        state.currentPlaylist = playlist;
        if (el.playlistTitle) el.playlistTitle.innerText = playlist.name;

        if (window.innerWidth <= 768) {
            setMobileMenu(false);
        }

        const timestamp = isOfflineMode() ? '' : new Date().getTime();
        const coverSrc = playlist.cover_art
            ? `/static/album_art/${mediaUrlName(playlist.cover_art)}?t=${timestamp}`
            : "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 24 24' fill='%23333'><path d='M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z'/></svg>";
        if (el.playlistCoverImg) el.playlistCoverImg.src = coverSrc;

        showView('playlist');
        const playlistListEl = document.getElementById('playlist-list');
        if (playlistListEl) {
            playlistListEl.querySelectorAll('.playlist-item').forEach((item) => {
                item.classList.toggle('active', item.getAttribute('data-id') === String(playlist.id));
            });
        }

        const deleteBtn = document.getElementById('delete-playlist-btn');
        if (deleteBtn) {
            deleteBtn.onclick = async () => {
                if (confirm(`Delete playlist "${playlist.name}"? Songs not used by another playlist will also be deleted permanently.`)) {
                    try {
                        const response = await fetch(`/api/playlists/${playlist.id}`, {method: 'DELETE'});
                        if (!response.ok) {
                            const data = await response.json().catch(() => ({}));
                            throw new Error(data.error || 'Failed to delete playlist');
                        }
                        state.currentPlaylistId = null;
                        state.viewedPlaylistId = null;
                        state.viewedPlaylistSongs = [];
                        loadPlaylists();
                        showView('dashboard');
                        showToast('Playlist deleted');
                    } catch (error) {
                        showToast(error.message || 'Failed to delete playlist', 'error');
                    }
                }
            };
        }

        if (isOfflineMode()) {
            const offlinePlaylist = await getOfflinePlaylist(playlist.id);
            if (!offlinePlaylist) {
                state.currentPlaylistSongs = [];
                state.viewedPlaylistSongs = [];
                renderSongs([], 'playlist-songs-list', false);
                updatePlaylistMeta();
                updateOfflineButton();
                showToast('This playlist has not been saved for offline listening.', 'error');
                return;
            }
            state.currentPlaylistSongs = offlinePlaylist.songs;
        } else {
            try {
                const response = await fetchWithTimeout(`/api/songs?playlist_id=${playlist.id}`);
                if (!response.ok) throw new Error('Song request failed');
                state.currentPlaylistSongs = await response.json();
                setOfflineMode(false);
            } catch (error) {
                console.warn('Server is unreachable; using the saved playlist instead.', error);
                setOfflineMode(true);
                const offlinePlaylist = await getOfflinePlaylist(playlist.id);
                if (!offlinePlaylist) throw error;
                state.currentPlaylistSongs = offlinePlaylist.songs;
            }
        }
        state.viewedPlaylistSongs = Array.isArray(state.currentPlaylistSongs) ? state.currentPlaylistSongs : [];
        renderSongs(state.currentPlaylistSongs, 'playlist-songs-list', true);
        updatePlaylistMeta();
        updateOfflineButton();
        highlightPlayingSong();
    }

    function updatePlaylistMeta() {
        if (!el.playlistMeta) return;
        const totalSec = state.currentPlaylistSongs.reduce((acc, s) => acc + (s.duration_seconds || 0), 0);
        el.playlistMeta.innerText = `${state.currentPlaylistSongs.length} songs - ${formatTime(totalSec)}`;
    }

    async function savePlaylistSongOrder(songIds) {
        if (!state.currentPlaylistId) return;
        const res = await fetch(`/api/playlists/${state.currentPlaylistId}/songs/order`, {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({song_ids: songIds})
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || 'Failed to save song order');
        }
    }

    // ---- multi-select ----
    const selectedSongIds = new Set();
    let selectionPlaylistId = null;
    let selectionAnchorId = null;

    const songRows = () => [...document.querySelectorAll('#playlist-songs-list .song-item.is-reorderable')];
    const rowId = (row) => Number.parseInt(row.dataset.id, 10);

    function paintSelection() {
        const active = selectedSongIds.size > 0;
        document.getElementById('playlist-songs-list')?.classList.toggle('selecting', active);
        songRows().forEach((row) => {
            const selected = selectedSongIds.has(rowId(row));
            row.classList.toggle('selected', selected);
            row.setAttribute('aria-selected', String(selected));
        });
        const bar = document.getElementById('selection-bar');
        if (bar) {
            if (active && bar.hidden) fillPlaylistPicker();
            bar.hidden = !active;
        }
        const count = document.getElementById('selection-count');
        if (count) count.textContent = `${selectedSongIds.size} lagu dipilih`;
    }

    function clearSelection() {
        selectedSongIds.clear();
        selectionAnchorId = null;
        paintSelection();
    }

    function toggleSelection(songId) {
        if (!selectedSongIds.delete(songId)) selectedSongIds.add(songId);
        selectionAnchorId = songId;
        paintSelection();
    }

    function selectRange(songId) {
        songRange(songRows().map(rowId), selectionAnchorId, songId).forEach((id) => selectedSongIds.add(id));
        if (selectionAnchorId === null) selectionAnchorId = songId;
        paintSelection();
    }

    // Ctrl/Cmd adds one, Shift adds a range, and while selecting a plain tap toggles.
    function handleSelectionClick(event, row) {
        const picking = event.ctrlKey || event.metaKey || event.shiftKey;
        if (!picking && !selectedSongIds.size) return;
        if (event.target.closest('button') && !event.target.closest('.drag-handle')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        app.closeSongContextMenu?.();
        if (event.target.closest('.drag-handle')) return;
        if (event.shiftKey) selectRange(rowId(row));
        else toggleSelection(rowId(row));
    }

    document.getElementById('selection-all')?.addEventListener('click', () => {
        songRows().forEach((row) => selectedSongIds.add(rowId(row)));
        paintSelection();
    });
    document.getElementById('selection-cancel')?.addEventListener('click', clearSelection);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && selectedSongIds.size) clearSelection();
    });

    // ---- actions on the selected songs ----
    let bulkBusy = false;
    const selectedSongs = () => state.currentPlaylistSongs.filter((song) => selectedSongIds.has(song.id));

    async function fillPlaylistPicker() {
        const picker = document.getElementById('selection-playlist');
        if (!picker) return;
        picker.length = 1;
        try {
            const response = await fetch('/api/playlists');
            if (!response.ok) return;
            const others = (await response.json()).filter((p) => p.id !== state.currentPlaylistId);
            picker.length = 1;
            others.forEach((p) => picker.add(new Option(p.name, p.id)));
        } catch (error) {
            console.warn('Could not list playlists', error);
        }
    }

    // One request per song through the existing endpoints; returns how many failed.
    async function runBulk(songs, request) {
        bulkBusy = true;
        const controls = document.querySelectorAll('#selection-bar button, #selection-bar select');
        controls.forEach((control) => { control.disabled = true; });
        let failed = 0;
        for (const song of songs) {
            try {
                if (!(await request(song)).ok) failed += 1;
            } catch (error) {
                failed += 1;
            }
        }
        controls.forEach((control) => { control.disabled = false; });
        bulkBusy = false;
        return failed;
    }

    function reportBulk(total, failed, done) {
        if (failed) showToast(`${total - failed} lagu ${done}, ${failed} gagal`, 'error');
        else showToast(`${total} lagu ${done}`, 'success');
    }

    document.getElementById('selection-queue')?.addEventListener('click', () => {
        const songs = selectedSongs();
        state.playQueue.push(...songs);
        app.updateQueueUI();
        clearSelection();
        reportBulk(songs.length, 0, 'masuk antrean');
    });

    document.getElementById('selection-playlist')?.addEventListener('change', async (event) => {
        const playlistId = Number.parseInt(event.target.value, 10);
        event.target.value = '';
        const songs = selectedSongs();
        if (!Number.isFinite(playlistId) || !songs.length || bulkBusy) return;
        if (isOfflineMode()) return showToast('Tidak bisa saat offline', 'error');
        const failed = await runBulk(songs, (song) => fetch(`/api/songs/${song.id}/playlists`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({playlist_ids: [playlistId]})
        }));
        clearSelection();
        reportBulk(songs.length, failed, 'ditambahkan ke playlist');
    });

    document.getElementById('selection-remove')?.addEventListener('click', async () => {
        const songs = selectedSongs();
        const playlist = state.currentPlaylist;
        const playlistId = state.currentPlaylistId;
        if (!songs.length || !playlistId || bulkBusy) return;
        if (isOfflineMode()) return showToast('Tidak bisa saat offline', 'error');
        if (!confirm(`Hapus ${songs.length} lagu dari playlist ini? Lagu yang tidak ada di playlist lain akan dihapus permanen.`)) return;
        const failed = await runBulk(songs, (song) => fetch(
            `/api/songs/${song.id}?playlist_id=${encodeURIComponent(playlistId)}`, {method: 'DELETE'}
        ));
        clearSelection();
        reportBulk(songs.length, failed, 'dihapus');
        if (state.currentPlaylistId === playlistId && playlist) await openPlaylist(playlist);
        loadPlaylists();
    });

    // Scroll the page while a finger drag rests near the top or bottom edge.
    function createEdgeScroller(container, onScroll) {
        let pointerY = null;
        let frame = null;
        const scroller = () => {
            let node = container.parentElement;
            while (node && !(node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY))) {
                node = node.parentElement;
            }
            return node || document.scrollingElement;
        };
        const step = () => {
            const target = scroller();
            const speed = pointerY < 110 ? -10 : (pointerY > window.innerHeight - 170 ? 10 : 0);
            if (speed) {
                const before = target.scrollTop;
                target.scrollTop += speed;
                if (target.scrollTop !== before) onScroll(pointerY);
            }
            frame = requestAnimationFrame(step);
        };
        return {
            move(y) {
                pointerY = y;
                if (frame === null) frame = requestAnimationFrame(step);
            },
            stop() {
                if (frame !== null) cancelAnimationFrame(frame);
                frame = null;
            },
        };
    }

    function getDragAfterElement(container, y) {
        const draggableElements = [...container.querySelectorAll('.song-item.is-reorderable:not(.dragging):not(.dragging-group)')];
        return draggableElements.reduce((closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = y - box.top - box.height / 2;
            if (offset < 0 && offset > closest.offset) {
                return {offset, element: child};
            }
            return closest;
        }, {offset: Number.NEGATIVE_INFINITY, element: null}).element;
    }

    function attachPlaylistReorder(container) {
        if (!state.currentPlaylistId) return;
        let draggedItem = null;

        const moveDraggedTo = (y) => {
            if (!draggedItem) return;
            const afterElement = getDragAfterElement(container, y);
            if (afterElement == null) container.appendChild(draggedItem);
            else container.insertBefore(draggedItem, afterElement);
        };
        const edgeScroller = createEdgeScroller(container, moveDraggedTo);

        const startDrag = (item) => {
            draggedItem = item;
            item.classList.add('dragging');
            if (!selectedSongIds.has(rowId(item))) return;
            songRows().forEach((row) => {
                if (row !== item && selectedSongIds.has(rowId(row))) row.classList.add('dragging-group');
            });
        };

        const finishReorder = async (item) => {
            if (!item) return;
            edgeScroller.stop();
            item.classList.remove('dragging');
            songRows().forEach(row => row.classList.remove('dragging-group'));
            draggedItem = null;
            const droppedIds = songRows().map(rowId).filter(Number.isFinite);

            const currentOrder = state.currentPlaylistSongs.map(song => song.id);
            // A drop back where it started must not gather a scattered selection.
            if (droppedIds.join(',') === currentOrder.join(',')) return;
            const songIds = moveSongBlock(currentOrder, droppedIds, rowId(item), selectedSongIds);
            if (songIds.join(',') === currentOrder.join(',')) {
                renderSongs(state.currentPlaylistSongs, 'playlist-songs-list', true);
                return;
            }

            const byId = new Map(state.currentPlaylistSongs.map(song => [song.id, song]));
            state.currentPlaylistSongs = songIds.map(songId => byId.get(songId)).filter(Boolean);
            state.viewedPlaylistSongs = state.currentPlaylistSongs;
            updatePlaylistMeta();
            renderSongs(state.currentPlaylistSongs, 'playlist-songs-list', true);

            try {
                await savePlaylistSongOrder(songIds);
                showToast('Playlist order saved', 'success');
            } catch (err) {
                showToast(err.message || 'Failed to save song order', 'error');
                if (state.currentPlaylist) openPlaylist(state.currentPlaylist);
            }
        };

        container.querySelectorAll('.song-item.is-reorderable').forEach((item) => {
            item.addEventListener('click', (event) => handleSelectionClick(event, item), true);
            item.addEventListener('dragstart', () => startDrag(item));

            item.addEventListener('dragend', () => finishReorder(item));

            const handle = item.querySelector('.drag-handle');
            if (!handle) return;
            handle.addEventListener('touchstart', (event) => {
                if (event.touches.length !== 1) return;
                event.preventDefault();
                startDrag(item);
            }, {passive: false});
            handle.addEventListener('touchmove', (event) => {
                if (draggedItem !== item) return;
                event.preventDefault();
                const touch = event.touches[0];
                if (!touch) return;
                moveDraggedTo(touch.clientY);
                edgeScroller.move(touch.clientY);
            }, {passive: false});
            handle.addEventListener('touchend', (event) => {
                if (draggedItem !== item) return;
                event.preventDefault();
                finishReorder(item);
            }, {passive: false});
            handle.addEventListener('touchcancel', () => {
                if (draggedItem === item) finishReorder(item);
            });
        });

        container.ondragover = (e) => {
            if (!draggedItem) return;
            e.preventDefault();
            moveDraggedTo(e.clientY);
        };

        // Keep the selection across re-renders of the same playlist only.
        if (selectionPlaylistId !== state.currentPlaylistId) {
            selectionPlaylistId = state.currentPlaylistId;
            selectedSongIds.clear();
            selectionAnchorId = null;
        }
        const presentIds = new Set(songRows().map(rowId));
        selectedSongIds.forEach((id) => { if (!presentIds.has(id)) selectedSongIds.delete(id); });
        paintSelection();
    }

    function renderDashboardFallback(message = 'Save a playlist offline while online, then it will appear here when the server is unreachable.') {
        const statsGrid = document.getElementById('stats-grid');
        if (statsGrid) {
            statsGrid.innerHTML = `
                <div class="stat-card stat-playlists"><div class="stat-icon"><i class="fas fa-list"></i></div><div><h4>0</h4><p>Playlists</p></div></div>
                <div class="stat-card stat-songs"><div class="stat-icon"><i class="fas fa-music"></i></div><div><h4>0</h4><p>Songs</p></div></div>
                <div class="stat-card stat-time"><div class="stat-icon"><i class="fas fa-clock"></i></div><div><h4>0:00</h4><p>Time Listened</p></div></div>
                <div class="stat-card stat-storage"><div class="stat-icon"><i class="fas fa-hard-drive"></i></div><div><h4>0 B</h4><p>Storage Used</p></div></div>
            `;
        }

        ['recent-songs-list', 'top-songs-list', 'top-songs-duration-list'].forEach((id) => {
            renderEmptyState(document.getElementById(id), {
                icon: 'fa-wifi',
                title: 'Offline library is empty',
                body: message
            });
        });
    }

    async function loadDashboard() {
        if (isOfflineMode()) {
            renderDashboardFallback('Offline mode is active. Switch back to Online to load server stats and library.');
            return;
        }
        try {
            const [statsResponse, recentResponse, topSongsResponse, topDurationResponse] = await Promise.all([
                fetchWithTimeout('/api/dashboard'),
                fetchWithTimeout('/api/songs?limit=5'),
                fetchWithTimeout('/api/top-songs'),
                fetchWithTimeout('/api/top-songs-duration')
            ]);
            if (!statsResponse.ok) throw new Error('Dashboard request failed');
            if (!recentResponse.ok) throw new Error('Recent songs request failed');
            if (!topSongsResponse.ok) throw new Error('Top songs request failed');
            if (!topDurationResponse.ok) throw new Error('Top songs duration request failed');

            const [stats, recentSongs, topSongs, topSongsDuration] = await Promise.all([
                statsResponse.json(),
                recentResponse.json(),
                topSongsResponse.json(),
                topDurationResponse.json()
            ]);

            const statsGrid = document.getElementById('stats-grid');
            if (statsGrid) {
                statsGrid.innerHTML = `
                    <div class="stat-card stat-playlists"><div class="stat-icon"><i class="fas fa-list"></i></div><div><h4>${stats.total_playlists}</h4><p>Playlists</p></div></div>
                    <div class="stat-card stat-songs"><div class="stat-icon"><i class="fas fa-music"></i></div><div><h4>${stats.total_songs}</h4><p>Songs</p></div></div>
                    <div class="stat-card stat-time"><div class="stat-icon"><i class="fas fa-clock"></i></div><div><h4>${formatTime(stats.total_listened)}</h4><p>Time Listened</p></div></div>
                    <div class="stat-card stat-storage"><div class="stat-icon"><i class="fas fa-hard-drive"></i></div><div><h4>${formatBytes(stats.storage_used)}</h4><p>Storage Used</p></div></div>
                `;
            }

            renderSongs(recentSongs.slice(0, 5), 'recent-songs-list', true);
            renderTopSongs(topSongs.slice(0, 5), 'top-songs-list');
            renderTopSongs(topSongsDuration.slice(0, 5), 'top-songs-duration-list');
        } catch (error) {
            console.warn('Dashboard unavailable; showing offline fallback.', error);
            setOfflineMode(true);
            renderDashboardFallback();
        }
    }

    function renderSongs(songs, containerId, showDelete) {
        const container = document.getElementById(containerId);
        if (!container) return;

        container.innerHTML = '';
        if (songs.length === 0) {
            if (containerId === 'playlist-songs-list') clearSelection();
            const isSearch = containerId === 'search-results';
            renderEmptyState(container, {
                icon: isSearch ? 'fa-search' : 'fa-compact-disc',
                title: isSearch ? 'No matching songs' : 'No songs here yet',
                body: isSearch
                    ? 'Try another title or artist from your library.'
                    : 'Download a song into one of your playlists to start listening.',
                action: isSearch ? '' : '<i class="fas fa-download"></i> Download',
                actionAttr: 'data-open-download'
            });
            return;
        }

        const activeView = document.querySelector('.view.active');
        const canReorder = containerId === 'playlist-songs-list' && Boolean(state.currentPlaylistId);
        const canAddToPlaylist = containerId === 'search-results';

        songs.forEach((song, index) => {
            const div = document.createElement('div');
            div.className = 'song-item';
            if (canReorder) {
                div.classList.add('is-reorderable');
                div.setAttribute('draggable', 'true');
            }
            const songIdStr = String(song.id);
            div.setAttribute('data-id', songIdStr);

            div.innerHTML = `
                ${canReorder ? '<button class="drag-handle" type="button" aria-label="Reorder song" title="Drag to reorder"><i class="fas fa-grip-lines"></i></button>' : ''}
                <img src="${albumArtUrl(song.album_art)}" class="song-art" alt="" loading="lazy" data-fallback="icon">
                <div class="eq-container"><div class="eq-bar"></div><div class="eq-bar"></div><div class="eq-bar"></div></div>
                <div class="song-info"><div class="song-title">${escapeHtml(song.title)}</div><div class="song-artist">${escapeHtml(song.artist || 'Unknown')}</div></div>
                <div class="song-duration">${formatTime(song.duration_seconds)}</div>
                ${canAddToPlaylist ? `<button class="btn-secondary compact song-add-playlist" data-id="${song.id}"><i class="fas fa-plus"></i> Add</button>` : ''}
                ${showDelete ? `
                    <button class="icon-btn download-song" data-id="${song.id}" title="Download"><i class="fas fa-download"></i></button>
                    <button class="icon-btn delete-song" data-id="${song.id}"><i class="fas fa-trash"></i></button>
                ` : ''}
            `;
            div.addEventListener('click', (e) => {
                if (!e.target.closest('.delete-song') && !e.target.closest('.download-song') && !e.target.closest('.drag-handle') && !e.target.closest('.song-add-playlist')) playSong(songs, index);
            });
            const menuOptions = {play: () => playSong(songs, index)};
            if (canReorder) menuOptions.select = () => toggleSelection(song.id);
            div.addEventListener('contextmenu', (event) => {
                openSongContextMenu(song, event, menuOptions);
            });
            addSongLongPress(div, song, menuOptions);
            container.appendChild(div);
        });

        if (canAddToPlaylist) {
            container.querySelectorAll('.song-add-playlist').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const songId = Number.parseInt(e.currentTarget.getAttribute('data-id'), 10);
                    const song = songs.find(item => item.id === songId);
                    if (!song) return;
                    openDownloadModal({
                        ...song,
                        add_endpoint: `/api/songs/${song.id}/playlists`,
                        modal_title: 'Add to Playlist',
                        notice_title: 'Add this song to another playlist.'
                    });
                });
            });
        }

        if (canReorder) {
            attachPlaylistReorder(container);
        }

        if (showDelete) {
            container.querySelectorAll('.delete-song').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const deletingFromPlaylist = canReorder && state.currentPlaylistId;
                    const message = deletingFromPlaylist
                        ? 'Remove this song from this playlist? It will only be deleted permanently if no other playlist uses it.'
                        : 'Delete this song completely from all playlists and storage?';
                    if (confirm(message)) {
                        const songId = e.currentTarget.getAttribute('data-id');
                        const playlistQuery = deletingFromPlaylist
                            ? `?playlist_id=${encodeURIComponent(state.currentPlaylistId)}`
                            : '';
                        const response = await fetch(`/api/songs/${songId}${playlistQuery}`, {method: 'DELETE'});
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok) {
                            showToast(result.error || 'Failed to remove song', 'error');
                            return;
                        }
                        showToast(
                            result.song_deleted ? 'Song deleted permanently' : 'Song removed from this playlist',
                            'success'
                        );
                        if (state.currentPlaylistId) {
                            const p = (await (await fetch('/api/playlists')).json()).find(pl => pl.id === state.currentPlaylistId);
                            if (p) openPlaylist(p);
                        } else {
                            loadDashboard();
                        }
                    }
                });
            });

            container.querySelectorAll('.download-song').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const songId = e.currentTarget.getAttribute('data-id');
                    triggerDownload(songId);
                });
            });
        }
        if (activeView && activeView.contains(container)) highlightPlayingSong();
    }

    function renderTopSongs(songs, containerId) {
        const container = document.getElementById(containerId);
        if (!container) return;
        container.innerHTML = '';
        if (songs.length === 0) {
            renderEmptyState(container, {
                icon: 'fa-chart-line',
                title: 'No listening history yet',
                body: 'Play songs from your room and this section will fill in automatically.'
            });
            return;
        }

        const activeView = document.querySelector('.view.active');

        songs.forEach((song, index) => {
            const div = document.createElement('div');
            div.className = 'song-item';
            div.setAttribute('data-id', String(song.id));

            const listenedMins = Math.round((song.total_listened || 0) / 60);
            let listenedText = `${listenedMins} mins`;
            if (listenedMins >= 60) {
                const hrs = Math.floor(listenedMins / 60);
                const mins = listenedMins % 60;
                listenedText = `${hrs}h ${mins}m`;
            }

            div.innerHTML = `
                <img src="${albumArtUrl(song.album_art)}" class="song-art" alt="" loading="lazy" data-fallback="icon">
                <div class="eq-container"><div class="eq-bar"></div><div class="eq-bar"></div><div class="eq-bar"></div></div>
                <div class="song-info">
                    <div class="song-title">${escapeHtml(song.title)}</div>
                    <div class="song-artist">${escapeHtml(song.artist || 'Unknown')}</div>
                </div>
                <div class="song-stats">
                    <span class="song-stat-primary"><i class="fas fa-play-circle"></i> ${song.play_count || 0} plays</span>
                    <span class="song-stat-secondary"><i class="fas fa-clock"></i> ${listenedText}</span>
                </div>
                <button class="icon-btn download-song" data-id="${song.id}" title="Download"><i class="fas fa-download"></i></button>
                <button class="icon-btn delete-song" data-id="${song.id}"><i class="fas fa-trash"></i></button>
            `;
            div.addEventListener('click', (e) => {
                if (!e.target.closest('.delete-song') && !e.target.closest('.download-song')) playSong(songs, index);
            });
            div.addEventListener('contextmenu', (event) => {
                openSongContextMenu(song, event, {play: () => playSong(songs, index)});
            });
            addSongLongPress(div, song, {play: () => playSong(songs, index)});
            container.appendChild(div);
        });

        container.querySelectorAll('.delete-song').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (confirm('Delete this song completely from all playlists and storage?')) {
                    try {
                        const response = await fetch(`/api/songs/${e.currentTarget.getAttribute('data-id')}`, {method: 'DELETE'});
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok) {
                            showToast(result.error || 'Failed to delete song', 'error');
                            return;
                        }
                        showToast('Song deleted permanently', 'success');
                        loadDashboard();
                    } catch (err) {
                        showToast(err.message || 'Failed to delete song', 'error');
                    }
                }
            });
        });

        container.querySelectorAll('.download-song').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const songId = e.currentTarget.getAttribute('data-id');
                triggerDownload(songId);
            });
        });
        if (activeView && activeView.contains(container)) highlightPlayingSong();
    }

    function highlightPlayingSong() {
        if (!state.currentPlayingSongId || String(state.currentPlayingSongId) === 'null' || String(state.currentPlayingSongId) === 'undefined') {
            return;
        }

        document.querySelectorAll('.song-item.is-playing').forEach(el => el.classList.remove('is-playing'));

        const targetId = String(state.currentPlayingSongId);
        const activeView = document.querySelector('.view.active');
        if (!activeView) return;

        requestAnimationFrame(() => {
            document.querySelectorAll('.song-item.is-playing').forEach(el => el.classList.remove('is-playing'));
            const activeEl = [...activeView.querySelectorAll('.song-item[data-id]')]
                .find(item => item.dataset.id === targetId);
            if (activeEl) {
                activeEl.classList.add('is-playing');
            }
        });
    }

    return {
        loadLibrarySongs,
        renderLibrarySongs,
        loadPlaylists,
        openPlaylist,
        updatePlaylistMeta,
        savePlaylistSongOrder,
        renderDashboardFallback,
        loadDashboard,
        renderSongs,
        renderTopSongs,
        highlightPlayingSong,
    };
};
