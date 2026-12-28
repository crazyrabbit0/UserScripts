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

export function buildReleaseInfo({ scripts, changedSet, prevVersions, date, sha, repo = REPO }) {
    const shortSha = sha.slice(0, 7)
    const tag = `${date.replace(/-/g, '.')}-${shortSha}`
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
        const summary = changed.map((s) => {
            const prev = prevVersions.get(s.file)
            return prev && prev !== s.version ? `**${s.name}** \`${prev}\` → \`${s.version}\`` : `**${s.name}** \`${s.version}\``
        })
        lines.push(`Updated: ${summary.join(', ')}`, '')
    }
    lines.push('| Script | Version | Asset |', '|---|---|---|')
    for (const s of scripts) {
        const label = changedSet.has(s.file) ? `${s.name} *(updated)*` : s.name
        const assetUrl = `https://github.com/${repo}/releases/download/${tag}/${s.slug}`
        lines.push(`| ${label} | ${s.version} | [\`${s.slug}\`](${assetUrl}) |`)
    }
    return { tag, title, body: `${lines.join('\n')}\n` }
}
