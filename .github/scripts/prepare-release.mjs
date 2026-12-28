import { appendFileSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { buildReleaseInfo, parseHeader, slugForScript } from './release-meta.mjs'

const OUT_DIR = path.resolve('.release-assets')
const BODY_FILE = path.resolve('.release-notes.md')
const ZERO_SHA = '0000000000000000000000000000000000000000'

function git(args) {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function getChangedFiles(before, sha, allFiles) {
    const base = before && before !== ZERO_SHA ? before : ''
    if (!base) {
        try {
            return new Set(git(['diff', '--name-only', `${sha}~1`, sha, '--', '*.user.js']).split('\n').filter(Boolean))
        } catch {
            return new Set(allFiles)
        }
    }
    return new Set(git(['diff', '--name-only', base, sha, '--', '*.user.js']).split('\n').filter(Boolean))
}

function getPrevVersion(before, sha, file) {
    const ref = before && before !== ZERO_SHA ? before : `${sha}~1`
    try {
        const text = git(['show', `${ref}:${file}`])
        return parseHeader(text)?.version?.[0] ?? null
    } catch {
        return null
    }
}

const sha = process.env.GITHUB_SHA || git(['rev-parse', 'HEAD'])
const before = process.env.GITHUB_BEFORE || ''
const stamp = new Date().toISOString()
const date = stamp.slice(0, 10)
const time = stamp.slice(11, 19)
const repo = process.env.GITHUB_REPOSITORY || 'crazyrabbit0/UserScripts'

const files = readdirSync('.').filter((f) => f.endsWith('.user.js')).sort()
const scripts = files.map((file) => {
    const meta = parseHeader(readFileSync(file, 'utf8'))
    if (!meta?.name?.[0] || !meta?.version?.[0]) {
        throw new Error(`${file}: missing @name or @version`)
    }
    return { file, name: meta.name[0], version: meta.version[0], slug: slugForScript(file) }
})

const changedSet = getChangedFiles(before, sha, files)
const prevVersions = new Map()
for (const file of changedSet) {
    const prev = getPrevVersion(before, sha, file)
    if (prev) prevVersions.set(file, prev)
}

const { tag, title, body } = buildReleaseInfo({ scripts, changedSet, prevVersions, date, time, sha, repo })

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })
for (const s of scripts) {
    copyFileSync(s.file, path.join(OUT_DIR, s.slug))
}
writeFileSync(BODY_FILE, body, 'utf8')

if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\ntitle=${title}\nbody_file=${BODY_FILE}\nassets_dir=${OUT_DIR}\n`)
}
console.log(`Prepared release ${tag}: ${title} (${scripts.length} assets)`)
