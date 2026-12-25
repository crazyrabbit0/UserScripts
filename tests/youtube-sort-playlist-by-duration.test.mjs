import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const source = readFileSync(new URL('../YouTube - Sort Playlist by Duration.user.js', import.meta.url), 'utf8');
const LIST = 'PLmine';
const urlOf = id => `https://www.youtube.com/playlist?list=${id}`;
const videoOf = (id, video = 'v0') => `https://www.youtube.com/watch?v=${video}&list=${id}&index=11`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (check, what, timeout = 12000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(10)) if (check()) return;
    assert.fail(`timed out waiting for ${what}`);
};
const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// A message still on screen holds a timer that would keep the test run waiting
const windows = [];
after(() => windows.forEach(window => window.close()));

// A video is its length in seconds, null without one, or an object that adds percent, position or unplayable
class Server {
    constructor(videos, options = {}) {
        this.videos = videos.map((video, index) => ({ id: `s${index}`, video: `v${index}`, ...(typeof video === 'object' && video ? video : { seconds: video }) }));
        this.all = [...this.videos];
        this.first = [...this.videos];
        Object.assign(this, { canReorder: true, pageSize: 100, staleAnswers: 0, edits: [], headers: [] }, options);
    }

    get lengths() { return this.videos.map(v => v.seconds); }

    secondsOf(id) { return this.all.find(v => v.id === id || v.video === id).seconds; }

    overlays(v) { return v.percent ? [{ thumbnailOverlayResumePlaybackRenderer: { percentDurationWatched: v.percent } }] : []; }

    endpoint(v) { return { watchEndpoint: { videoId: v.video, ...(v.position && { startTimeSeconds: v.position }) } }; }

    items(start) {
        const page = this.videos.slice(start, start + this.pageSize).map(v => this.canReorder
            ? { playlistVideoRenderer: { videoId: v.video, setVideoId: v.id, ...(v.seconds !== null && { lengthSeconds: String(v.seconds) }), thumbnailOverlays: this.overlays(v), navigationEndpoint: this.endpoint(v) } }
            : { lockupViewModel: { contentId: v.video } });
        const next = start + this.pageSize;
        if (next < this.videos.length) page.push({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: `page:${next}` } } } });
        return page;
    }

    listData() { return { contents: this.items(0), isEditable: true, canReorder: true }; }

    headerData() { return { playVideo: this.videos[0].video }; }

    watch(video, playlistId, videos = this.videos, isInfinite = false) {
        const at = videos.findIndex(v => v.video === video);
        const set = (mode, next, previous) => ({ mode, autoplayVideo: next && this.endpoint(next), nextButtonVideo: next && this.endpoint(next), previousButtonVideo: previous && this.endpoint(previous) });
        return {
            playlist: { playlist: {
                playlistId, isInfinite, totalVideos: this.totalVideos ?? videos.length, currentIndex: at, localCurrentIndex: at,
                contents: videos.map((v, index) => ({ playlistPanelVideoRenderer: {
                    videoId: v.video, playlistSetVideoId: v.id, selected: index === at, thumbnailOverlays: this.overlays(v), navigationEndpoint: this.endpoint(v),
                    ...(v.seconds !== null && { lengthText: { simpleText: clock(v.seconds) } }), ...(v.unplayable && { unplayableText: { simpleText: 'Private' } })
                } }))
            } },
            autoplay: { autoplay: { sets: [set('NORMAL', videos[at + 1], videos[at - 1]), set('LOOP', videos[at + 1] ?? videos[0], videos.at(at - 1)), set('SHUFFLE', { video: 'shuffled' })] } }
        };
    }

    reply(url, body) {
        if (url.includes('/browse/edit_playlist')) {
            this.edits.push(body);
            if (this.failEdit?.(this.edits.length)) return [200, { status: 'STATUS_FAILED' }];
            if (!this.ignoreEdits) body.actions.forEach(action => this.move(action));
            return [200, { status: 'STATUS_SUCCEEDED' }];
        }
        if (url.includes('/next')) {
            const videos = this.staleAnswers-- > 0 ? this.first : this.videos;
            return [200, { contents: { twoColumnWatchNextResults: this.watch(body.videoId, body.playlistId, videos) } }];
        }
        if (body.continuation) {
            assert.match(body.continuation, /^page:/, 'only the continuation of the video list is followed');
            if (this.failPage) return [500, {}];
            return [200, { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: this.items(Number(body.continuation.slice(5))) } }] }];
        }
        const contents = this.canReorder ? [{ playlistVideoListRenderer: this.listData() }] : this.items(0);
        return [200, { header: { playlistHeaderRenderer: this.headerData() }, contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [
            { itemSectionRenderer: { contents } },
            { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'related' } } } }
        ] } } } }] } } }];
    }

    move({ action, setVideoId, movedSetVideoIdPredecessor }) {
        assert.equal(action, 'ACTION_MOVE_VIDEO_AFTER');
        const [video] = this.videos.splice(this.videos.findIndex(v => v.id === setVideoId), 1);
        assert.equal(video.id, setVideoId);
        const at = movedSetVideoIdPredecessor === undefined ? 0 : this.videos.findIndex(v => v.id === movedSetVideoIdPredecessor) + 1;
        assert.ok(movedSetVideoIdPredecessor === undefined || at > 0, 'predecessor exists');
        this.videos.splice(at, 0, video);
    }

    fetch = async (input, init) => {
        this.headers.push(init.headers);
        const [status, json] = this.reply(String(input), JSON.parse(init.body));
        return { ok: status < 400, status, json: async () => json };
    };
}

const OWNED = `<ytd-playlist-header-renderer></ytd-playlist-header-renderer><ytd-item-section-renderer><div id="header"><chip-bar-view-model></chip-bar-view-model></div>
<div id="contents"><ytd-playlist-video-list-renderer><div id="contents" class="videos"></div></ytd-playlist-video-list-renderer></div></ytd-item-section-renderer>`;
const PUBLIC = `<yt-section-list-renderer><yt-item-section-renderer><div id="contents" class="videos"></div></yt-item-section-renderer>
<yt-item-section-renderer><div id="contents"><div><horizontal-shelf-view-model><div class="shelf"><yt-lockup-view-model>25 videos</yt-lockup-view-model></div></horizontal-shelf-view-model></div></div></yt-item-section-renderer></yt-section-list-renderer>`;
const WATCH = `<ytd-watch-flexy hidden><div id="movie_player"></div><ytd-playlist-panel-renderer id="playlist">
<div class="header"><div id="header-contents"></div></div><div id="items" class="playlist-items"></div></ytd-playlist-panel-renderer></ytd-watch-flexy>`;

function open(server, { url = urlOf(LIST), storage = {}, account = 'me', frozen = false } = {}) {
    const virtualConsole = new VirtualConsole();
    let reloads = 0;
    const errors = [];
    virtualConsole.on('jsdomError', error => { if (/navigation/.test(error.message)) reloads++; else errors.push(error); });
    const html = `<!doctype html><html><head></head><body><ytd-app><yt-playlist-manager></yt-playlist-manager><ytd-browse><div id="primary">${server.canReorder ? OWNED : PUBLIC}</div></ytd-browse>${WATCH}</ytd-app></body></html>`;
    const { window } = new JSDOM(html, { url, runScripts: 'outside-only', virtualConsole });
    windows.push(window);
    const { document } = window;
    const videos = document.querySelector('.videos');
    const items = document.querySelector('#items');
    const panel = document.querySelector('ytd-playlist-panel-renderer');
    const header = document.querySelector('ytd-playlist-header-renderer');
    const manager = document.querySelector('yt-playlist-manager');
    manager.setAutoplayRenderer = data => { manager.autoplayData = data; };

    // Stands in for a YouTube element that draws its rows again whenever its data is replaced
    let drawing = true;
    const bindData = (element, draw) => {
        let value;
        Object.defineProperty(element, 'data', { get: () => value, set: next => { value = next; if (drawing) draw(next); } });
    };
    const createRow = (name, data, id) => {
        const row = document.createElement(name);
        const link = document.createElement('a');
        link.href = `/watch?v=${data.videoId}`;
        row.append(link);
        row.data = data;
        row.seconds = server.secondsOf(id);
        row.toggleAttribute('selected', data.selected === true);
        return row;
    };
    bindData(panel, ({ contents }) => items.replaceChildren(...contents.map(({ playlistPanelVideoRenderer: data }) => createRow('ytd-playlist-panel-video-renderer', data, data.playlistSetVideoId))));

    const addLockup = ({ seconds, percent }) => {
        const row = document.createElement('div');
        row.innerHTML = `<yt-lockup-view-model><badge-shape>${seconds === null ? 'LIVE' : clock(seconds)}</badge-shape>${percent ? `<div class="ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment" style="width: ${percent}%"></div>` : ''}</yt-lockup-view-model>`;
        row.seconds = seconds;
        videos.append(row);
    };
    if (server.canReorder) {
        bindData(videos.parentElement, ({ contents }) => videos.replaceChildren(...contents.map(({ playlistVideoRenderer: data }) => data
            ? createRow('ytd-playlist-video-renderer', data, data.setVideoId)
            : document.createElement('ytd-continuation-item-renderer'))));
        videos.parentElement.data = server.listData();
        header.data = server.headerData();
    } else {
        server.videos.forEach(addLockup);
    }

    const display = (target, isInfinite = false) => {
        const { pathname, searchParams } = new URL(target);
        document.querySelector('ytd-browse').hidden = pathname === '/watch';
        document.querySelector('ytd-watch-flexy').hidden = pathname !== '/watch';
        if (pathname !== '/watch') return;
        const { playlist, autoplay } = server.watch(searchParams.get('v'), searchParams.get('list'), server.videos, isInfinite);
        panel.data = playlist.playlist;
        manager.setAutoplayRenderer(autoplay.autoplay);
    };
    display(url);
    drawing = !frozen;
    document.querySelector('#movie_player').getCurrentTime = () => 83.4;

    document.cookie = 'SAPISID=secret';
    const config = { INNERTUBE_CONTEXT: { client: { clientName: 'WEB' } }, SESSION_INDEX: '1', DATASYNC_ID: account };
    window.ytcfg = { get: key => config[key] };
    window.fetch = server.fetch;
    window.TextEncoder = TextEncoder;
    Object.defineProperty(window, 'crypto', { value: webcrypto });
    for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
    window.eval(source);

    const bar = () => document.querySelector('#playlist-duration-sort');
    const button = name => [...document.querySelectorAll('#playlist-duration-sort button')].find(b => b.getAttribute('aria-label') === name && !b.hidden);
    const isPressed = name => button(name)?.getAttribute('aria-pressed') === 'true';
    const shownIn = list => [...list.children]
        .filter(row => row.seconds !== undefined)
        .map((row, index) => ({ row, index, order: Number(row.style.order) || 0 }))
        .sort((a, b) => a.order - b.order || a.index - b.index)
        .map(({ row }) => row.seconds);
    const lengthOf = endpoint => endpoint && server.secondsOf(endpoint.watchEndpoint.videoId);
    return {
        window, document, button, errors, panel, header, manager, videos, addLockup,
        bars: () => document.querySelectorAll('#playlist-duration-sort').length,
        reloads: () => reloads,
        status: () => document.querySelector('#playlist-duration-sort-message[role="status"]')?.textContent ?? '',
        text: () => bar()?.textContent ?? '',
        highlighted: () => ['Shortest first', 'Shortest time left first', 'Longest first', 'Longest time left first'].filter(isPressed),
        storage: () => ({ ...window.localStorage }),
        click: name => { assert.ok(button(name), `button "${name}" exists`); button(name).click(); },
        shown: () => shownIn(videos),
        shownInPanel: () => shownIn(items),
        next: (mode = 'NORMAL') => lengthOf(manager.autoplayData.sets.find(set => set.mode === mode).autoplayVideo),
        previous: (mode = 'NORMAL') => lengthOf(manager.autoplayData.sets.find(set => set.mode === mode).previousButtonVideo),
        go: (target, isInfinite) => {
            window.history.pushState({}, '', target);
            display(target, isInfinite);
            document.dispatchEvent(new window.Event('yt-navigate-finish'));
        }
    };
}

const finish = async (page, name) => {
    const done = name === 'Undo' ? 'The old order is back.' : 'Saved.';
    page.click(name);
    await until(() => page.status() === done, `"${done}" after "${name}"`);
    assert.equal(page.reloads(), 0, 'no reload');
    return page;
};
const save = (server, name, options) => finish(open(server, options), name);

test('changes nothing until a button is clicked', async () => {
    const server = new Server([300, 100, 200]);
    const page = open(server);
    await sleep(250);
    assert.ok(page.button('Shortest first') && page.button('Longest first'), 'both buttons exist');
    assert.equal(server.edits.length, 0);
    assert.deepEqual(page.shown(), [300, 100, 200]);
});

test('saves the shortest video first', async () => {
    const server = new Server([300, 1000, 90, 200]);
    await save(server, 'Shortest first');
    assert.deepEqual(server.lengths, [90, 200, 300, 1000]);
    assert.equal(server.edits[0].playlistId, LIST);
});

test('saves the longest video first', async () => {
    const server = new Server([300, 1000, 90, 200]);
    await save(server, 'Longest first');
    assert.deepEqual(server.lengths, [1000, 300, 200, 90]);
});

test('sorts Watch Later', async () => {
    const server = new Server([300, 100]);
    await save(server, 'Shortest first', { url: urlOf('WL') });
    assert.deepEqual(server.lengths, [100, 300]);
    assert.equal(server.edits[0].playlistId, 'WL');
});

test('shows the saved order without a reload', async () => {
    const page = await save(new Server([300, 100, 200]), 'Shortest first');
    assert.deepEqual(page.shown(), [100, 200, 300]);
    assert.equal(page.header.data.playVideo, 'v1');
});

test('includes videos the page has not loaded', async () => {
    const server = new Server([500, 400, 300, 200, 100], { pageSize: 2 });
    const page = await save(server, 'Shortest first');
    assert.deepEqual(server.lengths, [100, 200, 300, 400, 500]);
    assert.deepEqual(page.shown(), [100, 200]);
    assert.ok(page.videos.querySelector('ytd-continuation-item-renderer'), 'YouTube can load the rest');
});

test('reloads when the page does not show the saved order', async () => {
    const server = new Server([300, 100]);
    const page = open(server, { frozen: true });
    page.click('Shortest first');
    await until(() => page.reloads() === 1, 'the reload');
    assert.deepEqual(server.lengths, [100, 300]);
});

test('puts videos without a length last in both directions', async () => {
    const up = new Server([null, 300, 100]);
    await save(up, 'Shortest first');
    assert.deepEqual(up.lengths, [100, 300, null]);
    const down = new Server([null, 100, 300]);
    await save(down, 'Longest first');
    assert.deepEqual(down.lengths, [300, 100, null]);
});

test('keeps the order of videos with the same length', async () => {
    const server = new Server([200, 100, 200, 100]);
    await save(server, 'Longest first');
    assert.deepEqual(server.videos.map(v => v.id), ['s0', 's2', 's1', 's3']);
});

test('moves only the videos that are out of place', async () => {
    const server = new Server([100, 200, 300, 400, 50]);
    await save(server, 'Shortest first');
    assert.deepEqual(server.lengths, [50, 100, 200, 300, 400]);
    assert.equal(server.edits.flatMap(e => e.actions).length, 1);
});

test('splits a long sort into small requests', async () => {
    const lengths = Array.from({ length: 65 }, (_, i) => 1000 - i);
    const server = new Server(lengths);
    await save(server, 'Shortest first');
    assert.deepEqual(server.lengths, [...lengths].reverse());
    assert.ok(server.edits.length > 1, 'several requests');
    assert.ok(server.edits.every(e => e.actions.length <= 20), 'at most 20 moves each');
});

test('signs requests for the active account', async () => {
    const server = new Server([300, 100]);
    await save(server, 'Shortest first');
    for (const headers of server.headers) {
        const [, time, hash] = headers.Authorization.match(/^SAPISIDHASH (\d+)_([0-9a-f]{40})$/);
        assert.equal(hash, createHash('sha1').update(`${time} secret https://www.youtube.com`).digest('hex'));
        assert.equal(headers['X-Goog-AuthUser'], '1');
    }
});

test('saves nothing when the playlist is already sorted', async () => {
    const server = new Server([100, 200, 300]);
    const page = open(server);
    page.click('Shortest first');
    await until(() => /already/i.test(page.status()), 'the already sorted message');
    assert.equal(server.edits.length, 0);
    assert.equal(page.button('Undo'), undefined);
});

test('saves nothing when part of the playlist cannot be read', async () => {
    const server = new Server([500, 400, 300], { pageSize: 2, failPage: true });
    const page = open(server);
    page.click('Shortest first');
    await until(() => /nothing was changed/i.test(page.status()), 'the error message');
    assert.equal(server.edits.length, 0);
    assert.equal(page.button('Shortest first').disabled, false);
});

test('ignores clicks while a sort is running', async () => {
    const server = new Server([300, 100, 200]);
    const page = open(server);
    const other = page.button('Longest first');
    page.click('Shortest first');
    other.click();
    await until(() => page.status() === 'Saved.', 'the saved message');
    await sleep(100);
    assert.deepEqual(server.lengths, [100, 200, 300]);
});

test('reports an order YouTube did not keep', async () => {
    const page = open(new Server([300, 100], { ignoreEdits: true }));
    page.click('Shortest first');
    await until(() => /did not keep/i.test(page.status()), 'the mismatch message');
    assert.ok(page.button('Undo'), 'Undo stays available');
});

test('Undo brings the old order back', async () => {
    const server = new Server([300, 100, 200]);
    const page = await save(server, 'Shortest first');
    await finish(page, 'Undo');
    assert.deepEqual(server.lengths, [300, 100, 200]);
    assert.deepEqual(page.shown(), [300, 100, 200]);
    assert.equal(page.button('Undo'), undefined);
});

test('Undo is still there after the tab closes, with the date of the sort', async () => {
    const server = new Server([300, 100, 200]);
    const first = await save(server, 'Shortest first');
    const second = open(server, { storage: first.storage() });
    assert.ok(second.button('Undo').title.includes(String(new Date().getFullYear())), 'the tooltip has the date');
    await finish(second, 'Undo');
    assert.deepEqual(server.lengths, [300, 100, 200]);
    assert.equal(open(server, { storage: second.storage() }).button('Undo'), undefined);
});

test('Undo is there when saving stopped halfway', async () => {
    const lengths = Array.from({ length: 45 }, (_, i) => 1000 - i);
    const server = new Server(lengths, { failEdit: count => count === 2 });
    const first = open(server);
    first.click('Shortest first');
    await until(() => /undo/i.test(first.status()), 'the partly sorted message');
    await save(server, 'Undo', { storage: first.storage() });
    assert.deepEqual(server.lengths, lengths);
});

test('Undo after a halfway stop and a new sort returns to the first order', async () => {
    const lengths = Array.from({ length: 45 }, (_, i) => 1000 - i);
    const server = new Server(lengths, { failEdit: count => count === 2 });
    const page = open(server);
    page.click('Shortest first');
    await until(() => /undo/i.test(page.status()), 'the partly sorted message');
    await finish(page, 'Shortest first');
    await finish(page, 'Undo');
    assert.deepEqual(server.lengths, lengths);
});

test('Undo after sorts in a row returns to the order before the first', async () => {
    const server = new Server([300, 100, 200]);
    const page = await save(server, 'Shortest first');
    server.videos = server.videos.filter(v => v.seconds !== 200);
    await finish(page, 'Longest first');
    await finish(page, 'Undo');
    assert.deepEqual(server.lengths, [300, 100]);
});

test('Undo returns to the latest order the user made', async () => {
    const server = new Server([300, 100, 200]);
    const page = await save(server, 'Shortest first');
    const added = { id: 'new', video: 'vnew', seconds: 250 };
    server.all.push(added);
    server.videos.unshift(added);
    await finish(page, 'Longest first');
    await finish(page, 'Undo');
    assert.deepEqual(server.lengths, [250, 100, 200, 300]);
});

test('Undo is offered only for the playlist and the account that was sorted', async () => {
    const server = new Server([300, 100]);
    const storage = (await save(server, 'Shortest first')).storage();
    assert.ok(open(server, { storage }).button('Undo'), 'same playlist and account');
    assert.equal(open(server, { url: urlOf('PLother'), storage }).button('Undo'), undefined);
    assert.equal(open(server, { account: 'someone else', storage }).button('Undo'), undefined);
});

test('sorts by the time left', async () => {
    const server = new Server([{ seconds: 3600, percent: 91, position: 3300 }, 400, { seconds: 1000, percent: 80 }, { seconds: 500, percent: 100 }, { seconds: 350, position: 340 }]);
    const page = await save(server, 'Shortest time left first');
    assert.deepEqual(server.lengths, [500, 1000, 3600, 350, 400]);
    await finish(page, 'Longest time left first');
    assert.deepEqual(server.lengths, [400, 350, 3600, 1000, 500]);
    await finish(page, 'Shortest first');
    assert.deepEqual(server.lengths, [350, 400, 500, 1000, 3600]);
});

for (const [name, url, shown] of [['page', urlOf(LIST), 'shown'], ['panel', videoOf(LIST), 'shownInPanel']]) {
    test(`sorts only the ${name} by the time left when the playlist cannot be reordered`, async () => {
        const page = open(new Server([300, { seconds: 1000, percent: 90 }, 200], { canReorder: false }), { url });
        page.click('Shortest time left first');
        await until(() => /only/.test(page.status()), 'the message');
        assert.deepEqual(page[shown](), [1000, 200, 300]);
        assert.deepEqual(page.highlighted(), ['Shortest time left first']);
        page.click('Shortest first');
        await until(() => page[shown]()[0] === 200, 'the order by length');
        assert.deepEqual(page[shown](), [200, 300, 1000]);
        assert.deepEqual(page.highlighted(), ['Shortest first']);
    });
}

test('has the time left button right after the button of the same direction', () => {
    const page = open(new Server([300, 100]));
    for (const name of ['Shortest', 'Longest']) {
        assert.ok(page.button(`${name} time left first`), `the time left button of ${name} exists`);
        assert.equal(page.button(`${name} first`).nextElementSibling, page.button(`${name} time left first`));
    }
    assert.equal(page.button('Time left'), undefined);
});

test('highlights the order the playlist is in', async () => {
    assert.deepEqual(open(new Server([100, 200, null])).highlighted(), ['Shortest first']);
    assert.deepEqual(open(new Server([200, 100, null])).highlighted(), ['Longest first']);
    assert.deepEqual(open(new Server([100, 100])).highlighted(), []);
    const page = open(new Server([300, 100, 200]));
    assert.deepEqual(page.highlighted(), []);
    await finish(page, 'Longest first');
    assert.deepEqual(page.highlighted(), ['Longest first']);
    await finish(page, 'Undo');
    assert.deepEqual(page.highlighted(), []);
});

test('highlights the order by time left when the lengths are not in order', () => {
    assert.deepEqual(open(new Server([{ seconds: 200, percent: 90 }, 100, 300])).highlighted(), ['Shortest time left first']);
    assert.deepEqual(open(new Server([300, 100, { seconds: 200, percent: 90 }])).highlighted(), ['Longest time left first']);
});

test('highlights the clicked button when the playlist is in more than one order', async () => {
    const page = open(new Server([100, 200, { seconds: 300, percent: 10 }]));
    assert.deepEqual(page.highlighted(), ['Shortest first']);
    page.click('Shortest time left first');
    await until(() => /already/i.test(page.status()), 'the already sorted message');
    assert.deepEqual(page.highlighted(), ['Shortest time left first']);
});

for (const [name, url] of [['page', urlOf(LIST)], ['panel', videoOf(LIST)]]) {
    test(`highlights a ${name} only sort until Undo`, async () => {
        const page = open(new Server([300, 100, 200], { canReorder: false }), { url });
        page.click('Shortest first');
        await until(() => /only/.test(page.status()), 'the message');
        assert.deepEqual(page.highlighted(), ['Shortest first']);
        page.click('Undo');
        assert.deepEqual(page.highlighted(), []);
    });
}

test('a message goes away by itself', async () => {
    const page = open(new Server([100, 200]));
    page.click('Shortest first');
    await until(() => /already/i.test(page.status()), 'the message');
    await sleep(2000);
    assert.match(page.status(), /already/i);
    await until(() => page.status() === '', 'the message to go away');
});

test('shows the total length and the time left', () => {
    const unwatched = open(new Server([3600, 1800, null])).text();
    assert.match(unwatched, /3 videos • 1h 30m/);
    assert.doesNotMatch(unwatched, /\dm left/);
    assert.match(open(new Server([3600, { seconds: 1800, percent: 50 }])).text(), /2 videos • 1h 30m • 1h 15m left/);
    assert.match(open(new Server([3600, 1800]), { url: videoOf('WL') }).text(), /2 videos • 1h 30m/);
    assert.match(open(new Server([3600, { seconds: 1800, percent: 50 }], { canReorder: false })).text(), /2 videos • 1h 30m • 1h 15m left/);
});

test('says when the total covers only the loaded videos', () => {
    assert.match(open(new Server([60, 60, 60], { pageSize: 2 })).text(), /2 loaded videos • 2m/);
    assert.match(open(new Server([60, 60], { totalVideos: 300 }), { url: videoOf('WL') }).text(), /2 loaded videos • 2m/);
});

test('sorts only the page when the playlist cannot be reordered', async () => {
    const server = new Server([300, 100, null, 200], { canReorder: false });
    const page = open(server);
    page.click('Shortest first');
    await until(() => /this page only/i.test(page.status()), 'the page only message');
    assert.deepEqual(page.shown(), [100, 200, 300, null]);
    page.click('Longest first');
    await until(() => page.shown()[0] === 300 && page.shown()[1] === 200, 'longest first');
    assert.deepEqual(page.shown(), [300, 200, 100, null]);
    page.click('Undo');
    assert.deepEqual(page.shown(), [300, 100, null, 200]);
    assert.equal(server.edits.length, 0);
    assert.equal(page.reloads(), 0);
});

test('sorts in rows that load after a page only sort', async () => {
    const page = open(new Server([300, 100, 200], { canReorder: false }));
    page.click('Shortest first');
    await until(() => page.shown()[0] === 100, 'the sorted page');
    page.addLockup({ seconds: 150 });
    await sleep(250);
    assert.deepEqual(page.shown(), [100, 150, 200, 300]);
    assert.match(page.text(), /4 videos/);
});

test('leaves the rows alone when only the rest of the page changes', async () => {
    const page = open(new Server([300, 100, 200], { canReorder: false }));
    page.click('Shortest first');
    await until(() => page.shown()[0] === 100, 'the sorted page');
    await sleep(250);
    let reads = 0;
    for (const row of page.videos.children) {
        const { querySelectorAll } = row;
        row.querySelectorAll = function (...args) { reads++; return querySelectorAll.apply(this, args); };
    }
    page.document.querySelector('ytd-app').append(page.document.createElement('div'));
    await sleep(250);
    assert.equal(reads, 0);
});

test('leaves related playlists under the list alone', async () => {
    const page = open(new Server([300, 100], { canReorder: false }));
    page.click('Shortest first');
    await until(() => page.shown()[0] === 100, 'the sorted page');
    assert.equal(page.document.querySelector('.shelf').innerHTML, '<yt-lockup-view-model>25 videos</yt-lockup-view-model>');
    assert.equal(page.document.querySelector('.shelf').closest('[playlist-duration-sorted]'), null);
});

test('forgets a page only sort when navigating to another playlist', async () => {
    const page = open(new Server([300, 100, 200], { canReorder: false }));
    page.click('Shortest first');
    await until(() => page.shown()[0] === 100, 'the sorted page');
    page.go(urlOf('PLother'));
    await sleep(250);
    assert.deepEqual(page.shown(), [300, 100, 200]);
    assert.equal(page.status(), '');
    assert.equal(page.bars(), 1);
});

test('shows no buttons away from playlists', async () => {
    const page = open(new Server([300, 100]), { url: 'https://www.youtube.com/watch?v=v0' });
    await sleep(250);
    assert.equal(page.bars(), 0);
    page.go(urlOf(LIST));
    assert.equal(page.bars(), 1);
    page.go('https://www.youtube.com/');
    assert.equal(page.bars(), 0);
});

for (const [name, url, canReorder] of [['playlist', urlOf(LIST), true], ['video', videoOf(LIST), true], ['sorted panel', videoOf(LIST), false]]) {
    test(`stops touching the ${name} page once it is done`, async () => {
        const page = open(new Server([300, 100], { canReorder }), { url });
        assert.equal(page.bars(), 1);
        if (!canReorder) {
            page.click('Shortest first');
            await until(() => page.shownInPanel()[0] === 100, 'the sorted panel');
        }
        await sleep(250);
        let changes = 0;
        new page.window.MutationObserver(records => { changes += records.length; })
            .observe(page.document.body, { childList: true, subtree: true, characterData: true, attributes: true });
        await sleep(500);
        assert.equal(changes, 0);
        assert.deepEqual(page.errors, []);
    });
}

test('shows the buttons in the playlist panel of a video', () => {
    const page = open(new Server([300, 100]), { url: videoOf('WL') });
    assert.equal(page.bars(), 1);
    assert.ok(page.button('Shortest first').closest('ytd-playlist-panel-renderer #header-contents'));
});

test('saves from a video page and shows it in the panel without a reload', async () => {
    const server = new Server([300, 500, 100, 200], { pageSize: 2 });
    const page = await save(server, 'Shortest first', { url: videoOf('WL', 'v3') });
    assert.deepEqual(server.lengths, [100, 200, 300, 500]);
    assert.equal(server.edits[0].playlistId, 'WL');
    assert.deepEqual(page.shownInPanel(), [100, 200, 300, 500]);
    assert.equal(page.next(), 300);
    assert.deepEqual(Object.fromEntries(new URL(page.window.location.href).searchParams), { v: 'v3', list: 'WL' });
});

test('waits until YouTube answers with the new panel', async () => {
    const page = await save(new Server([300, 100], { staleAnswers: 1 }), 'Shortest first', { url: videoOf('WL') });
    assert.deepEqual(page.shownInPanel(), [100, 300]);
});

test('continues the video where it was when a reload is needed', async () => {
    const page = open(new Server([300, 100]), { url: videoOf('WL'), frozen: true });
    page.click('Shortest first');
    await until(() => page.reloads() === 1, 'the reload');
    assert.deepEqual(Object.fromEntries(new URL(page.window.location.href).searchParams), { v: 'v0', list: 'WL', t: '83s' });
});

test('Undo works on a video page after sorting on the playlist page', async () => {
    const server = new Server([300, 100, 200]);
    const first = await save(server, 'Shortest first');
    const second = await save(server, 'Undo', { url: videoOf(LIST), storage: first.storage() });
    assert.deepEqual(server.lengths, [300, 100, 200]);
    assert.deepEqual(second.shownInPanel(), [300, 100, 200]);
});

const sortPanel = async (server, name = 'Shortest first', video = 'v0') => {
    const page = open(server, { url: videoOf(LIST, video) });
    page.click(name);
    await until(() => /this panel only/i.test(page.status()), 'the panel only message');
    return page;
};

test('sorts only the panel when the playlist of a video cannot be reordered', async () => {
    const server = new Server([300, 1000, null, 90], { canReorder: false });
    const page = await sortPanel(server);
    assert.deepEqual(page.shownInPanel(), [90, 300, 1000, null]);
    page.click('Undo');
    assert.deepEqual(page.shownInPanel(), [300, 1000, null, 90]);
    assert.equal(page.next(), 1000);
    assert.equal(server.edits.length, 0);
    assert.equal(page.reloads(), 0);
});

test('autoplay follows a sorted panel', async () => {
    const page = await sortPanel(new Server([300, 1000, 200, 90], { canReorder: false }));
    assert.equal(page.next(), 1000);
    assert.equal(page.previous(), 200);
    assert.equal(page.manager.autoplayData.sets.find(set => set.mode === 'SHUFFLE').autoplayVideo.watchEndpoint.videoId, 'shuffled');
    page.click('Longest first');
    await until(() => page.shownInPanel()[0] === 1000, 'longest first');
    assert.equal(page.next(), 200);
    assert.equal(page.previous(), 1000);
});

test('autoplay ends or loops at the end of a sorted panel', async () => {
    const page = await sortPanel(new Server([300, 100, 200], { canReorder: false }));
    assert.equal(page.next(), undefined);
    assert.equal(page.next('LOOP'), 100);
    assert.equal(page.panel.data.currentIndex, 2);
});

test('autoplay skips videos that cannot be played', async () => {
    const page = await sortPanel(new Server([100, 400, { seconds: 200, unplayable: true }, 300], { canReorder: false }));
    assert.equal(page.next(), 300);
});

test('YouTube Playlist AutoPlay finds the next video of a sorted panel', async () => {
    const page = await sortPanel(new Server([300, 1000, 200, 400], { canReorder: false }));
    const selector = readFileSync(new URL('../YouTube Playlist AutoPlay.user.js', import.meta.url), 'utf8').match(/next_video = document\.querySelector\('([^']+)'\)/)[1];
    assert.equal(page.document.querySelector(selector).getAttribute('href'), '/watch?v=v3');
});

test('keeps following a sorted panel when the next video starts', async () => {
    const page = await sortPanel(new Server([300, 1000, 200, 400], { canReorder: false }));
    page.go(videoOf(LIST, 'v3'));
    assert.deepEqual(page.shownInPanel(), [200, 300, 400, 1000]);
    assert.equal(page.next(), 1000);
    page.click('Undo');
    assert.deepEqual(page.shownInPanel(), [300, 1000, 200, 400]);
    assert.equal(page.next(), undefined);
});

test('forgets a page only sort when opening a video of the playlist', async () => {
    const page = open(new Server([300, 100], { canReorder: false }));
    page.click('Shortest first');
    await until(() => page.shown()[0] === 100, 'the sorted page');
    page.go(videoOf(LIST));
    await sleep(250);
    assert.deepEqual(page.shownInPanel(), [300, 100]);
    assert.equal(page.status(), '');
    assert.equal(page.bars(), 1);
});

test('keeps clicks away from the panel header, which would collapse the panel', async () => {
    const page = open(new Server([300, 100], { canReorder: false }), { url: videoOf(LIST) });
    let headerClicks = 0;
    page.panel.querySelector('.header').addEventListener('click', () => { headerClicks++; });
    page.click('Shortest first');
    await until(() => page.shownInPanel()[0] === 100, 'the sorted panel');
    page.click('Undo');
    page.document.querySelector('#playlist-duration-sort').click();
    assert.equal(headerClicks, 0);
});

test('shows no buttons for an endless Mix', async () => {
    const page = open(new Server([300, 100]), { url: videoOf('WL') });
    assert.equal(page.bars(), 1);
    page.go(videoOf('RDabc'), true);
    await sleep(250);
    assert.equal(page.bars(), 0);
    page.go(videoOf('WL'));
    assert.equal(page.bars(), 1);
});
