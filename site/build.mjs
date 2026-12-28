// Builds site/index.html from docs/MANUAL.md and site/page.html. Run: node site/build.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const slug = s => s.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/ +/g, '-')

/** Code first, so nothing inside it is read as a link or as bold. */
const inline = s => s.split(/(`[^`]+`)/).map(part => part.startsWith('`') && part.length > 1
  ? `<code>${esc(part.slice(1, -1))}</code>`
  : esc(part).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')).join('')
  .replace(/\[([^\]]+)\]\(((?:https:\/\/|#)[^)\s]+)\)/g, '<a href="$2">$1</a>')

const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())

/** The Markdown the manual uses, and no more. A line it does not know stops the build. */
export function render(md) {
  const lines = md.split('\n')
  const out = []
  const sections = []
  let i = 0
  const take = test => { const got = []; while (i < lines.length && test(lines[i])) got.push(lines[i++]); return got }
  while (i < lines.length) {
    const l = lines[i]
    if (l.trim() === '') { i++; continue }
    const fence = /^```(\w*)$/.exec(l)
    if (fence) {
      i++
      const code = take(x => x !== '```').join('\n')
      if (i++ >= lines.length) throw new Error('A code block in the manual never closes')
      out.push(`<div class="code">${fence[1] === 'bash' ? '<button type="button" class="copy">Copy</button>' : ''}<pre tabindex="0"><code>${esc(code)}</code></pre></div>`)
      continue
    }
    const head = /^(#{1,3}) (.+)$/.exec(l)
    if (head) {
      i++
      const [level, id] = [head[1].length, slug(head[2])]
      if (level === 1) continue
      if (level === 2) sections.push({ id, title: head[2] })
      out.push(`<h${level} id="${id}">${inline(head[2])}</h${level}>`)
      continue
    }
    if (l.startsWith('|')) {
      const [top, , ...rows] = take(x => x.startsWith('|')).map(cells)
      out.push(`<table><thead><tr>${top.map(c => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${
        rows.map(r => `<tr>${r.map((c, n) => `<td data-l="${esc(top[n])}">${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
      continue
    }
    const list = /^(- |\d+\. )/.exec(l)
    if (list) {
      const tag = list[1] === '- ' ? 'ul' : 'ol'
      out.push(`<${tag}>${take(x => (tag === 'ul' ? /^- / : /^\d+\. /).test(x)).map(x => `<li>${inline(x.replace(/^(- |\d+\. )/, ''))}</li>`).join('')}</${tag}>`)
      continue
    }
    if (/^[\s>#*+]/.test(l)) throw new Error(`site/build.mjs cannot draw this line of the manual: ${l}`)
    out.push(`<p>${inline(take(x => x.trim() !== '' && !/^(\||#|- |\d+\. |```)/.test(x)).join(' '))}</p>`)
  }
  return { html: out.join('\n'), sections }
}

export function page() {
  const { html, sections } = render(read('../docs/MANUAL.md'))
  const links = sections.map(s => `<a href="#${s.id}">${esc(s.title)}</a>`).join('')
  // Functions, as a "$" in the manual would otherwise be read as a pattern.
  return read('page.html').replace('<!-- links -->', () => links).replace('<!-- manual -->', () => html)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(new URL('index.html', import.meta.url), page())
