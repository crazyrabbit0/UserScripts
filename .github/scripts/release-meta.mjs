export const REPO = 'crazyrabbit0/UserScripts'

export function slugForScript(file) {
    const base = file.endsWith('.user.js') ? file.slice(0, -'.user.js'.length) : file
    const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    return `${slug}.user.js`
}

export function parseHeader(text) {
    const block = text.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/)
    if (!block) return null
    const meta = {}
    for (const [, key, value] of block[1].matchAll(/^\/\/ @(\S+)[ \t]*(.*)$/gm)) {
        ;(meta[key] ??= []).push(value.trim())
    }
    return meta
}

export function buildReleaseInfo({ scripts, changedSet, prevVersions, date, time, sha, repo = REPO }) {
    const shortSha = sha.slice(0, 7)
    const [year, month, day] = date.split('-').map(Number)
    const tag = `${year}.${month}.${day}-t${time.replace(/:/g, '')}-${shortSha}`
    const changed = scripts.filter((s) => changedSet.has(s.file))

    let title
    if (changed.length === 0) {
        title = `${date} — All scripts (${scripts.length})`
    } else if (changed.length <= 2) {
        title = `${date} — ${changed.map((s) => `${s.name} ${s.version}`).join(', ')}`
    } else {
        title = `${date} — ${changed.length} scripts updated`
    }

    const lines = []
    if (changed.length) {
        lines.push('### Updated', '')
        for (const s of changed) {
            const prev = prevVersions.get(s.file)
            const ver = prev && prev !== s.version ? `\`${prev}\` → \`${s.version}\`` : `\`${s.version}\``
            lines.push(`- **${s.name}** ${ver}`)
        }
        lines.push('')
    }
    lines.push('| Script | Version | Status | Install |', '|---|---|---|---|')
    for (const s of scripts) {
        const status = changedSet.has(s.file) ? 'Updated' : 'Unchanged'
        const assetUrl = `https://github.com/${repo}/releases/download/${tag}/${s.slug}`
        lines.push(`| ${s.name} | ${s.version} | ${status} | [Install](${assetUrl}) |`)
    }
    return { tag, title, body: `${lines.join('\n')}\n` }
}
