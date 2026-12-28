import { readdirSync, readFileSync } from 'node:fs'
import { parseHeader, REPO, slugForScript } from './release-meta.mjs'

const REQUIRED = [
    'name', 'namespace', 'version', 'description', 'author', 'match', 'grant',
    'license', 'copyright', 'homepageURL', 'supportURL', 'downloadURL', 'updateURL',
]

const files = readdirSync('.').filter((f) => f.endsWith('.user.js')).sort()
const errors = []

for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const meta = parseHeader(text)
    if (!meta) {
        errors.push(`${file}: no ==UserScript== block`)
        continue
    }
    for (const key of REQUIRED) {
        if (!meta[key]?.[0]) errors.push(`${file}: missing @${key}`)
    }
    const expectedName = file.slice(0, -'.user.js'.length)
    if (meta.name && meta.name[0] !== expectedName) {
        errors.push(`${file}: @name "${meta.name[0]}" does not match the file name`)
    }
    const expectedDownload = `https://github.com/${REPO}/releases/latest/download/${slugForScript(file)}`
    if (meta.downloadURL?.[0] && meta.downloadURL[0] !== expectedDownload) {
        errors.push(`${file}: @downloadURL must be "${expectedDownload}"`)
    }
    const updateUrl = meta.updateURL?.[0]
    if (updateUrl && !updateUrl.endsWith(`/${encodeURIComponent(file)}`) && !updateUrl.endsWith(`/${encodeURI(file)}`)) {
        errors.push(`${file}: @updateURL points to another file`)
    }
    if (updateUrl && !updateUrl.includes('/raw/')) {
        errors.push(`${file}: @updateURL must point to a raw GitHub URL`)
    }
}

if (errors.length) {
    console.error(errors.join('\n'))
    process.exit(1)
}
console.log(`Headers OK in ${files.length} scripts`)
