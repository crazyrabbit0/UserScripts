import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { slugForScript, buildReleaseInfo } from '../.github/scripts/release-meta.mjs'

const CHECK_SCRIPT = path.resolve('.github/scripts/check-headers.mjs')

test('slugForScript produces stable lowercase hyphenated filenames', () => {
  assert.equal(slugForScript('Ant1+ - Better Player.user.js'), 'ant1-better-player.user.js')
  assert.equal(slugForScript('Distill - Simulate Tab Visibility.user.js'), 'distill-simulate-tab-visibility.user.js')
  assert.equal(slugForScript('MEGA TV - Episode Navigation.user.js'), 'mega-tv-episode-navigation.user.js')
  assert.equal(slugForScript('Narto Drama - Bypass Ads.user.js'), 'narto-drama-bypass-ads.user.js')
  assert.equal(slugForScript('YouTube - Sort Playlist by Duration.user.js'), 'youtube-sort-playlist-by-duration.user.js')
  assert.equal(
    slugForScript('YouTube Music - Mark All Podcast Episodes as Played.user.js'),
    'youtube-music-mark-all-podcast-episodes-as-played.user.js',
  )
  assert.equal(slugForScript('YouTube Playlist AutoPlay.user.js'), 'youtube-playlist-autoplay.user.js')
  assert.equal(slugForScript('YouTube Remove Important Notifications.user.js'), 'youtube-remove-important-notifications.user.js')
})

test('buildReleaseInfo creates date-sha tag, versioned title and asset table', () => {
  const scripts = [
    { file: 'Ant1+ - Better Player.user.js', name: 'Ant1+ - Better Player', version: '2.15.5', slug: 'ant1-better-player.user.js' },
    { file: 'MEGA TV - Episode Navigation.user.js', name: 'MEGA TV - Episode Navigation', version: '1.4', slug: 'mega-tv-episode-navigation.user.js' },
  ]
  const one = buildReleaseInfo({
    scripts,
    changedSet: new Set(['Ant1+ - Better Player.user.js']),
    prevVersions: new Map([['Ant1+ - Better Player.user.js', '2.15.4']]),
    date: '2026-12-28',
    sha: '1234567abcdef',
  })
  assert.equal(one.tag, '2026.12.28-1234567')
  assert.equal(one.title, '2026-12-28 — Ant1+ - Better Player 2.15.5')
  assert.match(one.body, /^### Updated\n\n- \*\*Ant1\+ - Better Player\*\* `2\.15\.4` → `2\.15\.5`\n\n/)
  assert.match(one.body, /\| Script \| Version \| Status \| Install \|\n\|---\|---\|---\|---\|/)
  assert.match(one.body, /\| Ant1\+ - Better Player \| 2\.15\.5 \| Updated \| \[Install\]\(https:\/\/github\.com\/crazyrabbit0\/UserScripts\/releases\/download\/2026\.12\.28-1234567\/ant1-better-player\.user\.js\) \|/)
  assert.match(one.body, /\| MEGA TV - Episode Navigation \| 1\.4 \| Unchanged \| \[Install\]\(https:\/\/github\.com\/crazyrabbit0\/UserScripts\/releases\/download\/2026\.12\.28-1234567\/mega-tv-episode-navigation\.user\.js\) \|/)

  const many = buildReleaseInfo({
    scripts: [...scripts,
      { file: 'A.user.js', name: 'A', version: '1.0', slug: 'a.user.js' },
      { file: 'B.user.js', name: 'B', version: '1.0', slug: 'b.user.js' },
    ],
    changedSet: new Set(scripts.map((s) => s.file).concat(['A.user.js', 'B.user.js'])),
    prevVersions: new Map(),
    date: '2026-12-28',
    sha: 'abcdef0123456',
  })
  assert.equal(many.title, '2026-12-28 — 4 scripts updated')
  assert.match(many.body, /- \*\*Ant1\+ - Better Player\*\* `2\.15\.5`\n- \*\*MEGA TV - Episode Navigation\*\* `1\.4`\n- \*\*A\*\* `1\.0`\n- \*\*B\*\* `1\.0`\n/)
})

function runHeaderCheck(dir) {
  try {
    const out = execFileSync(process.execPath, [CHECK_SCRIPT], { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
    return { status: 0, stdout: out, stderr: '' }
  } catch (err) {
    return { status: err.status ?? 1, stdout: err.stdout || '', stderr: err.stderr || '' }
  }
}

function makeScript({ name, downloadURL, updateURL }) {
  return [
    '// ==UserScript==',
    `// @name         ${name}`,
    '// @namespace    https://github.com/crazyrabbit0',
    '// @version      1.0',
    '// @description  Test script',
    '// @author       CrazyRabbit',
    '// @match        https://example.com/*',
    '// @grant        none',
    '// @license      GPL-3.0-or-later; http://www.gnu.org/licenses/gpl-3.0.txt',
    '// @copyright    2026+, CrazyRabbit (https://github.com/crazyrabbit0)',
    '// @homepageURL  https://github.com/crazyrabbit0/UserScripts',
    '// @supportURL   https://github.com/crazyrabbit0/UserScripts/issues/new?title=Test',
    `// @downloadURL  ${downloadURL}`,
    `// @updateURL    ${updateURL}`,
    '// ==/UserScript==',
    '',
    '(() => {})()',
    '',
  ].join('\n')
}

test('check-headers requires release @downloadURL and raw @updateURL matching script', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us-hdr-'))
  try {
    const file = 'Demo App - Test.user.js'
    const rawUrl = `https://github.com/crazyrabbit0/UserScripts/raw/master/${encodeURIComponent(file)}`
    const relUrl = 'https://github.com/crazyrabbit0/UserScripts/releases/latest/download/demo-app-test.user.js'

    fs.writeFileSync(path.join(dir, file), makeScript({ name: 'Demo App - Test', downloadURL: relUrl, updateURL: rawUrl }))
    const ok = runHeaderCheck(dir)
    assert.equal(ok.status, 0, ok.stderr)

    fs.writeFileSync(path.join(dir, file), makeScript({ name: 'Demo App - Test', downloadURL: rawUrl, updateURL: rawUrl }))
    const badRaw = runHeaderCheck(dir)
    assert.equal(badRaw.status, 1)
    assert.match(badRaw.stderr, /@downloadURL/)

    fs.writeFileSync(
      path.join(dir, file),
      makeScript({
        name: 'Demo App - Test',
        downloadURL: 'https://github.com/crazyrabbit0/UserScripts/releases/latest/download/wrong.user.js',
        updateURL: rawUrl,
      }),
    )
    const badSlug = runHeaderCheck(dir)
    assert.equal(badSlug.status, 1)
    assert.match(badSlug.stderr, /@downloadURL/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
