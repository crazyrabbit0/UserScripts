// ==UserScript==
// @name         YouTube - Sort Playlist by Duration
// @namespace    https://github.com/crazyrabbit0
// @version      1.5
// @description  Sorts a playlist by video duration or time left and saves the new order, with Undo, on playlist pages and next to a playing video. Playlists you cannot reorder are sorted on the page only
// @author       CrazyRabbit
// @match        https://www.youtube.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @grant        none
// @license      GPL-3.0-or-later; http://www.gnu.org/licenses/gpl-3.0.txt
// @copyright    2026+, CrazyRabbit (https://github.com/crazyrabbit0)
// @homepageURL  https://github.com/crazyrabbit0/UserScripts
// @supportURL   https://github.com/crazyrabbit0/UserScripts/issues/new?assignees=crazyrabbit0&labels=help+wanted&template=&title=YouTube%20-%20Sort%20Playlist%20by%20Duration%20-%20Issue
// @downloadURL  https://github.com/crazyrabbit0/UserScripts/releases/latest/download/youtube-sort-playlist-by-duration.user.js
// @updateURL    https://github.com/crazyrabbit0/UserScripts/raw/master/YouTube%20-%20Sort%20Playlist%20by%20Duration.user.js
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const BAR_ID = 'playlist-duration-sort';
    const MESSAGE_ID = `${BAR_ID}-message`;
    const SORTED_ATTRIBUTE = 'playlist-duration-sorted';
    const UPDATE_DELAY = 100;
    const MOVES_PER_REQUEST = 20;
    const CHECK_ATTEMPTS = 4;
    const CHECK_DELAY = 1500;
    const REDRAW_TIMEOUT = 3000;
    const REDRAW_DELAY = 100;
    const MESSAGE_TIME = 4000;
    const MESSAGE_TIME_PER_LETTER = 80;

    // Outlines on a 24 by 24 grid
    const ICONS = {
        shortest: 'M4 7h5M4 12h10M4 17h16',
        longest: 'M4 7h16M4 12h10M4 17h5',
        clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
        undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10H9'
    };

    // The continuation item stays on screen while sorted, so YouTube keeps loading until the whole list is in
    const CSS = `
        [${SORTED_ATTRIBUTE}] {
            display: flex !important;
            flex-direction: column;
        }
        [${SORTED_ATTRIBUTE}] > ytd-continuation-item-renderer,
        [${SORTED_ATTRIBUTE}] > :has(> yt-continuation-item-view-model) {
            position: fixed !important;
            bottom: 0;
            opacity: 0;
            pointer-events: none;
        }
        #header:has(> #${BAR_ID}) {
            display: flex !important;
            align-items: center;
        }
        #header:has(> #${BAR_ID}) > chip-bar-view-model {
            flex: 0 1 auto;
            width: auto;
        }
        #${BAR_ID} {
            container-type: inline-size;
            display: flex;
            flex: 1;
            flex-wrap: wrap;
            align-items: center;
            gap: 6px 12px;
            min-width: 0;
            color: var(--yt-sys-color-baseline--text-primary, inherit);
        }
        #primary > #${BAR_ID} {
            padding: 12px 32px;
        }
        @media (max-width: 614px) {
            #primary > #${BAR_ID} {
                padding: 12px 16px;
            }
        }
        #header-contents > #${BAR_ID} {
            padding: 4px 0 12px;
        }
        ytd-playlist-panel-renderer[collapsed] #${BAR_ID} {
            display: none;
        }
        #${BAR_ID} .controls,
        #${BAR_ID} .segments {
            display: flex;
            gap: 8px;
        }
        #${BAR_ID} .segments {
            gap: 1px;
        }
        #${BAR_ID} button {
            display: flex;
            align-items: center;
            gap: 6px;
            height: 32px;
            padding: 0 10px;
            border: 0;
            border-radius: 8px;
            background-color: var(--yt-sys-color-baseline--additive-background, rgba(128, 128, 128, 0.2));
            color: inherit;
            font: 500 14px/20px Roboto, Arial, sans-serif;
            white-space: nowrap;
            cursor: pointer;
        }
        #${BAR_ID} button:hover:enabled {
            background-image: linear-gradient(
                var(--yt-sys-color-baseline--additive-background, rgba(128, 128, 128, 0.2)) 0 100%
            );
        }
        #${BAR_ID} button:focus-visible {
            position: relative;
            outline: 2px solid var(--yt-sys-color-baseline--call-to-action, #065fd4);
            outline-offset: 1px;
        }
        #${BAR_ID} button[aria-pressed="true"] {
            background-color: var(--yt-sys-color-baseline--text-primary, #0f0f0f);
            color: var(--yt-sys-color-baseline--text-primary-inverse, #fff);
        }
        #${BAR_ID} button:disabled {
            opacity: 0.5;
            cursor: default;
        }
        #${BAR_ID} .segments > :first-child {
            border-radius: 8px 0 0 8px;
        }
        #${BAR_ID} .segments > :last-child {
            border-radius: 0 8px 8px 0;
        }
        #${BAR_ID} svg {
            flex: none;
            width: 18px;
            height: 18px;
            fill: none;
            stroke: currentColor;
            stroke-width: 2;
            stroke-linecap: round;
            stroke-linejoin: round;
        }
        #${BAR_ID} .summary {
            color: var(--yt-sys-color-baseline--text-secondary, inherit);
            font: 400 12px/18px Roboto, Arial, sans-serif;
        }
        #${BAR_ID} [hidden] {
            display: none;
        }
        @container (max-width: 345px) {
            #${BAR_ID} button > span {
                display: none;
            }
        }
        #${MESSAGE_ID} {
            position: fixed;
            bottom: 24px;
            left: 24px;
            z-index: 2300;
            box-sizing: border-box;
            max-width: min(480px, 100vw - 48px);
            padding: 14px 16px;
            border-radius: 8px;
            background: var(--yt-sys-color-baseline--text-primary, #0f0f0f);
            color: var(--yt-sys-color-baseline--text-primary-inverse, #fff);
            font: 400 14px/20px Roboto, Arial, sans-serif;
            transition: opacity 0.2s;
        }
        #${MESSAGE_ID}:empty {
            opacity: 0;
            pointer-events: none;
            transition: none;
        }
    `;

    let playlistId = null;
    let isVideoPage = false;
    let pageSort = null;
    let lastSort = null;
    let panelSort = null;
    let shownList = null;
    let busy = false;
    let saving = false;
    let updateTimer = null;
    let messageTimer = null;

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    const getPlaylistId = () => ['/playlist', '/watch'].includes(location.pathname)
        ? new URLSearchParams(location.search).get('list')
        : null;

    const getVideoId = () => new URLSearchParams(location.search).get('v');

    const isSameOrder = (a, b) => a.length === b.length && a.every((id, index) => id === b[index]);

    const keepOnly = (ids, others) => {
        const kept = new Set(others);
        return ids.filter(id => kept.has(id));
    };

    const findValue = (object, key) => {
        if (object === null || typeof object !== 'object') return undefined;
        if (object[key] !== undefined) return object[key];
        for (const child of Object.values(object)) {
            const found = findValue(child, key);
            if (found !== undefined) return found;
        }
        return undefined;
    };

    // Undo survives closing the tab, so each signed-in account gets its own entry
    const undoKey = id => `${BAR_ID}:${window.ytcfg?.get('DATASYNC_ID') ?? ''}:${id}`;
    const getUndo = id => JSON.parse(localStorage.getItem(undoKey(id)));
    const setUndo = (id, undo) => localStorage.setItem(undoKey(id), JSON.stringify(undo));

    const parseClock = text => /^\d+([:.]\d\d)+$/.test(text)
        ? text.split(/[:.]/).reduce((total, part) => total * 60 + Number(part), 0)
        : null;

    // A start position alone can come from a link, so only a video with watch progress counts as partly watched
    const getTimes = (seconds, percent = 0, position = 0) => {
        if (!seconds) return { seconds: null, left: null };
        if (!percent) return { seconds, left: seconds };
        const left = position > 0 && percent < 100 ? seconds - position : seconds * (1 - percent / 100);
        return { seconds, left: Math.max(0, Math.round(left)) };
    };

    const getVideoTimes = video => getTimes(
        Number(video?.lengthSeconds) || parseClock(video?.lengthText?.simpleText?.trim() ?? ''),
        video?.thumbnailOverlays?.map(overlay => overlay.thumbnailOverlayResumePlaybackRenderer?.percentDurationWatched).find(Boolean),
        video?.navigationEndpoint?.watchEndpoint?.startTimeSeconds
    );

    const getRowTimes = row => {
        if (row.data) return getVideoTimes(row.data);
        const clocks = [...row.querySelectorAll('badge-shape')].map(badge => parseClock(badge.textContent.trim()));
        const progress = row.querySelector('[class*="WatchedProgressBarSegment"]');
        return getTimes(clocks.find(Boolean), parseFloat(progress?.style.width) || 0);
    };

    // Videos without a length, such as live or upcoming ones, go last in both directions
    const sortByTime = (items, getItemTimes, { direction, key }) => items
        .map(item => ({ item, time: getItemTimes(item)[key] }))
        .sort((a, b) => (a.time === null) - (b.time === null) || direction * (a.time - b.time))
        .map(({ item }) => item);

    const getAuthorization = async () => {
        const secret = document.cookie.match(/(?:^|; )(?:SAPISID|__Secure-3PAPISID)=([^;]+)/)?.[1];
        if (!secret) return null;
        const time = Math.floor(Date.now() / 1000);
        const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${time} ${secret} ${location.origin}`));
        const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
        return `SAPISIDHASH ${time}_${hash}`;
    };

    const post = async (endpoint, body) => {
        const config = window.ytcfg;
        const headers = { 'Content-Type': 'application/json', 'X-Origin': location.origin };
        const authorization = await getAuthorization();
        if (authorization) {
            headers.Authorization = authorization;
            headers['X-Goog-AuthUser'] = String(config.get('SESSION_INDEX') ?? 0);
        }
        const channel = config.get('DELEGATED_SESSION_ID');
        if (channel) headers['X-Goog-PageId'] = channel;

        const response = await fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ context: config.get('INNERTUBE_CONTEXT'), ...body })
        });
        if (!response.ok) throw new Error(`${endpoint} answered ${response.status}`);
        return response.json();
    };

    // Resolves to the first answer and every video, or to null when YouTube does not let the user reorder the playlist
    const readPlaylist = async id => {
        const response = await post('browse', { browseId: `VL${id}` });
        const list = findValue(response, 'playlistVideoListRenderer');
        if (!list?.canReorder) return null;

        const videos = [];
        let items = list.contents ?? [];
        while (items) {
            videos.push(...items.flatMap(item => item.playlistVideoRenderer ?? []));
            const token = findValue(items.filter(item => !item.playlistVideoRenderer), 'token');
            if (!token) break;
            items = findValue(await post('browse', { continuation: token }), 'continuationItems');
            if (!items) throw new Error('The rest of the playlist is missing');
        }
        if (videos.some(video => !video.setVideoId)) throw new Error('A video has no playlist entry ID');
        return { response, videos, order: videos.map(video => video.setVideoId) };
    };

    // The longest run of videos already in the right relative order stays put and the rest move around it
    const planMoves = (current, target) => {
        const positions = new Map(target.map((id, index) => [id, index]));
        const ends = [];
        const previous = [];
        for (const id of current) {
            const position = positions.get(id);
            const found = ends.findIndex(end => end > position);
            const length = found === -1 ? ends.length : found;
            previous[position] = ends[length - 1];
            ends[length] = position;
        }

        const staying = new Set();
        for (let position = ends.at(-1); position !== undefined; position = previous[position]) staying.add(position);

        // A move without a predecessor puts the video at the top
        return target.flatMap((id, index) => staying.has(index) ? [] : [{
            action: 'ACTION_MOVE_VIDEO_AFTER',
            setVideoId: id,
            ...(index > 0 && { movedSetVideoIdPredecessor: target[index - 1] })
        }]);
    };

    // The box stays in the page while empty, since screen readers announce only changes to an existing one
    const messageBox = document.createElement('div');
    messageBox.id = MESSAGE_ID;
    messageBox.setAttribute('role', 'status');

    // Progress stays until the next message and a result goes away once there was time to read it
    const showMessage = text => {
        clearTimeout(messageTimer);
        messageBox.textContent = text;
        if (!text || busy) return;
        messageTimer = setTimeout(showMessage, Math.max(MESSAGE_TIME, text.length * MESSAGE_TIME_PER_LETTER), '');
    };

    const say = text => {
        showMessage(text);
        update();
    };

    // Resolves to the answer that shows the saved order, which YouTube can return a moment late, or to null
    const confirmOrder = async (id, target) => {
        for (let attempt = 1; attempt <= CHECK_ATTEMPTS; attempt++) {
            const playlist = await readPlaylist(id).catch(() => null);
            if (playlist && isSameOrder(playlist.order, target)) return playlist.response;
            if (attempt < CHECK_ATTEMPTS) await sleep(CHECK_DELAY);
        }
        return null;
    };

    // Until the new order is confirmed, "after" stays null and a new sort keeps the same "before"
    const save = async (id, moves, target, before) => {
        const date = Date.now();
        setUndo(id, { before, after: null, date });
        saving = true;
        for (let done = 0; done < moves.length; done += MOVES_PER_REQUEST) {
            say(`Saving: ${done} of ${moves.length} videos moved…`);
            const actions = moves.slice(done, done + MOVES_PER_REQUEST);
            const { status } = await post('browse/edit_playlist', { playlistId: id, actions });
            if (status !== 'STATUS_SUCCEEDED') throw new Error(`YouTube answered ${status}`);
        }
        say('Checking the saved order…');
        const response = await confirmOrder(id, target);
        if (response) setUndo(id, { before, after: target, date });
        return response;
    };

    const getRoot = () => document.querySelector(isVideoPage
        ? 'ytd-watch-flexy:not([hidden]) ytd-playlist-panel-renderer#playlist'
        : 'ytd-browse:not([hidden])');

    // Playlist pages use ytd-playlist-video-renderer rows when reorderable, else a div around each yt-lockup-view-model
    const getRows = root => {
        if (!root) return [];
        if (isVideoPage) return [...root.querySelectorAll('#items > ytd-playlist-panel-video-renderer')];
        const rows = [...root.querySelectorAll('ytd-playlist-video-list-renderer > #contents > ytd-playlist-video-renderer')];
        if (rows.length) return rows;
        return [...root.querySelectorAll('yt-item-section-renderer > #contents > * > yt-lockup-view-model')]
            .map(lockup => lockup.parentElement)
            .filter((row, index, all) => row.parentElement === all[0].parentElement);
    };

    const getPlaylistManager = () => {
        const element = document.querySelector('yt-playlist-manager');
        return element?.polymerController ?? element?.inst ?? element;
    };

    const refreshList = response => {
        const root = getRoot();
        const list = root.querySelector('ytd-playlist-video-list-renderer');
        list.data = { ...list.data, ...findValue(response, 'playlistVideoListRenderer') };

        // The header holds the link of "Play all", which starts with the first video
        const headers = { 'ytd-playlist-header-renderer': 'playlistHeaderRenderer', 'yt-page-header-renderer': 'pageHeaderRenderer' };
        for (const [name, key] of Object.entries(headers)) {
            const header = root.querySelector(name);
            if (header && response.header?.[key]) header.data = response.header[key];
        }
    };

    // The index in the address belongs to the old order and YouTube finds the video by its ID without it
    const updateVideoAddress = isReloading => {
        const url = new URL(location.href);
        url.searchParams.delete('index');
        if (isReloading) {
            const seconds = Math.floor(document.querySelector('#movie_player')?.getCurrentTime?.() ?? 0);
            url.searchParams.delete('t');
            if (seconds > 0) url.searchParams.set('t', `${seconds}s`);
        }
        history.replaceState(history.state, '', url);
    };

    // The panel can hold only a part of a long playlist
    const isPartOfOrder = (ids, target) => ids.length > 0 && isSameOrder(ids, keepOnly(target, ids));

    const refreshPanel = async (id, target) => {
        for (let attempt = 1; attempt <= CHECK_ATTEMPTS; attempt++) {
            const videoId = getVideoId();
            const response = await post('next', { videoId, playlistId: id });
            if (playlistId !== id || !isVideoPage) return;

            const { playlist, autoplay } = response.contents.twoColumnWatchNextResults;
            const ids = playlist.playlist.contents.flatMap(item => item.playlistPanelVideoRenderer?.playlistSetVideoId ?? []);
            if (videoId === getVideoId() && isPartOfOrder(ids, target)) {
                getRoot().data = playlist.playlist;
                if (autoplay?.autoplay) getPlaylistManager()?.setAutoplayRenderer(autoplay.autoplay);
                updateVideoAddress(false);
                return;
            }
            if (attempt < CHECK_ATTEMPTS) await sleep(CHECK_DELAY);
        }
    };

    const isShown = target => {
        const ids = getRows(getRoot()).map(row => row.data?.setVideoId ?? row.data?.playlistSetVideoId);
        return isVideoPage ? isPartOfOrder(ids, target) : ids.length > 0 && isSameOrder(ids, target.slice(0, ids.length));
    };

    // Puts the saved order on the page and reloads only when YouTube does not redraw it
    const showOrder = async (id, target, response) => {
        if (playlistId !== id) return;
        try {
            if (isVideoPage) await refreshPanel(id, target);
            else refreshList(response);
            for (let waited = 0; waited < REDRAW_TIMEOUT; waited += REDRAW_DELAY) {
                if (playlistId !== id || isShown(target)) return;
                await sleep(REDRAW_DELAY);
            }
        } catch (error) {
            console.error('[playlist-duration-sort]', error);
        }
        if (playlistId !== id) return;
        if (isVideoPage) updateVideoAddress(true);
        location.reload();
    };

    const NOT_KEPT = 'YouTube did not keep or confirm the whole order. Try again or use Undo.';

    const sortPlaylist = async (id, sort) => {
        say('Reading the playlist…');
        const playlist = await readPlaylist(id);
        if (playlistId === id) {
            pageSort = playlist ? null : sort;
            lastSort = sort;
        }
        if (!playlist) {
            return `Sorted ${isVideoPage ? 'in this panel' : 'on this page'} only: YouTube saves an order just for your own playlists with Manual sorting.`;
        }

        const { videos, order } = playlist;
        const target = sortByTime(videos, getVideoTimes, sort).map(video => video.setVideoId);
        const moves = planMoves(order, target);
        if (!moves.length) return 'Already in this order.';

        // Sorting again keeps the first "before", unless the user changed the order in between
        const undo = getUndo(id);
        const isUntouched = undo && (!undo.after || isSameOrder(order, keepOnly(undo.after, order)));
        const response = await save(id, moves, target, isUntouched ? undo.before : order);
        if (!response) return NOT_KEPT;
        await showOrder(id, target, response);
        return 'Saved.';
    };

    const undoSort = async id => {
        say('Reading the playlist…');
        const playlist = await readPlaylist(id);
        if (!playlist) return 'Set the playlist to Manual sorting first, then use Undo.';

        const { order } = playlist;
        const { before } = getUndo(id);
        const known = new Set(before);
        const target = [...keepOnly(before, order), ...order.filter(entry => !known.has(entry))];
        const moves = planMoves(order, target);
        const response = moves.length ? await save(id, moves, target, before) : playlist.response;
        if (!response) return NOT_KEPT;

        localStorage.removeItem(undoKey(id));
        await showOrder(id, target, response);
        return 'The old order is back.';
    };

    const run = async task => {
        const id = playlistId;
        let result;
        busy = true;
        saving = false;
        try {
            result = await task(id);
        } catch (error) {
            console.error('[playlist-duration-sort]', error);
            result = saving
                ? 'Saving stopped before it finished. Undo restores the old order.'
                : 'Could not read the playlist. Nothing was changed.';
        }
        busy = false;
        say(playlistId === id ? result : '');
    };

    // YouTube's Trusted Types policy refuses innerHTML, so the icon is built node by node
    const createIcon = outline => {
        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(icon.namespaceURI, 'path');
        path.setAttribute('d', outline);
        icon.append(path);
        return icon;
    };

    const createButton = (label, icon, text, onClick) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = label;
        button.setAttribute('aria-label', label);
        button.append(createIcon(icon));
        if (text) {
            const span = document.createElement('span');
            span.textContent = text;
            button.append(span);
        }
        button.addEventListener('click', onClick);
        return button;
    };

    const createBox = (className, ...children) => {
        const box = document.createElement('div');
        box.className = className;
        box.append(...children);
        return box;
    };

    const createSortButton = (label, icon, text, direction, key) => {
        const sort = { direction, key };
        return { sort, button: createButton(label, icon, text, () => run(id => sortPlaylist(id, sort))) };
    };

    const shortest = createSortButton('Shortest first', ICONS.shortest, 'Shortest', 1, 'seconds');
    const shortestLeft = createSortButton('Shortest time left first', ICONS.clock, '', 1, 'left');
    const longest = createSortButton('Longest first', ICONS.longest, 'Longest', -1, 'seconds');
    const longestLeft = createSortButton('Longest time left first', ICONS.clock, '', -1, 'left');
    // The full lengths come first, because an unwatched playlist is in the same order by both
    const sortButtons = [shortest, longest, shortestLeft, longestLeft];
    const undoButton = createButton('Undo', ICONS.undo, '', () => {
        if (!pageSort) {
            run(undoSort);
            return;
        }
        pageSort = null;
        say('');
    });

    const summary = createBox('summary');
    const controls = createBox(
        'controls',
        createBox('segments', shortest.button, shortestLeft.button),
        createBox('segments', longest.button, longestLeft.button),
        undoButton
    );
    const bar = createBox('', controls, summary);
    bar.id = BAR_ID;
    // YouTube collapses the playlist panel on any click that reaches its header
    bar.addEventListener('click', event => event.stopPropagation());

    // CSS order leaves the DOM order alone, which YouTube relies on when it adds or removes rows
    const applyRowOrder = (rows, times) => {
        rows[0]?.parentElement.setAttribute(SORTED_ATTRIBUTE, '');
        sortByTime(rows, row => times.get(row), pageSort).forEach((row, index) => {
            if (row.style.order !== String(index)) row.style.order = index;
        });
    };

    const clearRowOrder = () => {
        for (const list of document.querySelectorAll(`[${SORTED_ATTRIBUTE}]`)) {
            list.removeAttribute(SORTED_ATTRIBUTE);
            for (const row of list.children) row.style.order = '';
        }
    };

    // Shuffle picks its own next video, so only the modes that follow the list change
    const followOrder = (autoplay, videos, at) => {
        const isPlayable = video => video && !video.unplayableText;
        const before = videos.slice(0, at).filter(isPlayable);
        const after = videos.slice(at + 1).filter(isPlayable);
        const sets = autoplay.sets.map(set => {
            if (!['NORMAL', 'LOOP'].includes(set.mode)) return set;
            const isLoop = set.mode === 'LOOP';
            const next = after[0] ?? (isLoop ? before[0] ?? videos[at] : undefined);
            const previous = before.at(-1) ?? (isLoop ? after.at(-1) ?? videos[at] : undefined);
            return {
                ...set,
                autoplayVideo: next?.navigationEndpoint,
                nextButtonVideo: next?.navigationEndpoint,
                previousButtonVideo: previous?.navigationEndpoint
            };
        });
        return { ...autoplay, sets };
    };

    // The panel gets sorted data instead of CSS order, because autoplay reads the next video from there
    const applyPanelOrder = panel => {
        if (!panel.data?.contents) return;
        const isOurs = panelSort?.sorted === panel.data;
        if (isOurs && panelSort.sort === pageSort) return;

        const manager = getPlaylistManager();
        const original = isOurs ? panelSort.original : panel.data;
        const autoplay = isOurs ? panelSort.autoplay : manager?.autoplayData;
        const contents = sortByTime(original.contents, item => getVideoTimes(item.playlistPanelVideoRenderer), pageSort);
        const videos = contents.map(item => item.playlistPanelVideoRenderer);
        const at = videos.findIndex(video => video?.selected);
        const sorted = { ...original, contents, ...(at !== -1 && { currentIndex: at, localCurrentIndex: at }) };

        panelSort = { panel, original, autoplay, sorted, sort: pageSort };
        panel.data = sorted;
        if (at !== -1 && autoplay?.sets) manager.setAutoplayRenderer(followOrder(autoplay, videos, at));
    };

    const clearPanelOrder = () => {
        if (!panelSort) return;
        const { panel, original, autoplay, sorted } = panelSort;
        panelSort = null;
        if (panel.data !== sorted) return;
        panel.data = original;
        if (autoplay) getPlaylistManager()?.setAutoplayRenderer(autoplay);
    };

    const formatTime = seconds => {
        const minutes = Math.round(seconds / 60);
        return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
    };

    const getSummary = (root, times) => {
        if (!times.length) return '';
        const isPartial = isVideoPage
            ? root.data?.totalVideos > times.length
            : shownList.querySelector(':scope > ytd-continuation-item-renderer, :scope > * > yt-continuation-item-view-model') !== null;
        const add = key => times.reduce((total, time) => total + (time[key] ?? 0), 0);
        const total = add('seconds');
        const left = add('left');
        const count = `${times.length} ${isPartial ? 'loaded ' : ''}${times.length === 1 ? 'video' : 'videos'}`;
        return [count, formatTime(total), ...(left < total ? [`${formatTime(left)} left`] : [])].join(' • ');
    };

    const isInOrder = (times, { direction, key }) => {
        const values = times.map(time => time[key]);
        const known = values.filter(value => value !== null);
        if (values.slice(0, known.length).includes(null) || known[0] === known.at(-1)) return false;
        return known.every((value, index) => index === 0 || direction * (value - known[index - 1]) >= 0);
    };

    // A playlist can be in more than one order, so the last one the user picked is tried first
    const findSort = times => [lastSort, ...sortButtons.map(({ sort }) => sort)].find(sort => sort && isInOrder(times, sort));

    const getUndoTitle = undo => {
        if (!undo) return 'Undo';
        const language = document.documentElement.lang || undefined;
        const date = new Date(undo.date).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' });
        return `Undo the sort from ${date}`;
    };

    // A Mix is endless and has no saved order, so it gets no buttons
    const placeBar = root => {
        const header = isVideoPage
            ? root?.querySelector('#header-contents')
            : root?.querySelector('ytd-playlist-video-list-renderer')?.closest('ytd-item-section-renderer')?.querySelector(':scope > #header');
        const host = header ?? (isVideoPage ? null : root?.querySelector('#primary'));
        if (!playlistId || !host || (isVideoPage && root.data?.isInfinite)) {
            bar.remove();
            return false;
        }
        if (bar.parentElement !== host) {
            if (header) host.append(bar);
            else host.prepend(bar);
        }
        return true;
    };

    const update = () => {
        const root = getRoot();
        if (!placeBar(root)) return;

        if (!pageSort) {
            clearRowOrder();
            clearPanelOrder();
        } else if (isVideoPage) {
            applyPanelOrder(root);
        }

        const rows = getRows(root);
        const times = new Map(rows.map(row => [row, getRowTimes(row)]));
        shownList = rows[0]?.parentElement ?? null;
        if (pageSort && !isVideoPage) applyRowOrder(rows, times);

        const undo = pageSort ? null : getUndo(playlistId);
        const allTimes = [...times.values()];
        const shownSort = pageSort ?? findSort(allTimes);
        for (const { button, sort } of sortButtons) {
            button.setAttribute('aria-pressed', String(sort === shownSort));
            button.disabled = busy;
        }
        undoButton.disabled = busy;
        undoButton.hidden = !pageSort && !undo;
        undoButton.title = getUndoTitle(undo);

        // The observer sees text changes, so an unconditional write would loop
        const text = getSummary(root, allTimes);
        if (summary.textContent !== text) summary.textContent = text;
    };

    // Most changes on a page have nothing to do with the list, so they are ignored once the list is found
    const observer = new MutationObserver(records => {
        const isRelevant = !bar.isConnected || !shownList?.isConnected || records.some(record => shownList.contains(record.target));
        if (!isRelevant) return;
        updateTimer ??= setTimeout(() => {
            updateTimer = null;
            update();
        }, UPDATE_DELAY);
    });

    const start = () => {
        const id = getPlaylistId();
        const onVideoPage = location.pathname === '/watch';
        if (id !== playlistId || onVideoPage !== isVideoPage) {
            playlistId = id;
            isVideoPage = onVideoPage;
            pageSort = null;
            lastSort = null;
            shownList = null;
            showMessage('');
            clearRowOrder();
            clearPanelOrder();
        }

        observer.disconnect();
        if (!id) {
            bar.remove();
            return;
        }
        // A changed href means YouTube put another video in an existing row
        observer.observe(document.querySelector('ytd-app') ?? document.body, {
            childList: true,
            subtree: true,
            attributeFilter: ['href']
        });
        update();
    };

    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    document.body.append(messageBox);

    document.addEventListener('yt-navigate-finish', start);
    start();
})();
