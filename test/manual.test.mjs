import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { page, render } from '../site/build.mjs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const manual = read('docs/MANUAL.md')
const [register, panel, ship, ticket, review] = ['register.tsx', 'panel.tsx', 'ship.ts', 'ticket.ts', 'review.ts'].map(f => read(`plugin/hooks/${f}`))
const all = (text, pattern) => [...new Set([...text.matchAll(pattern)].map(m => m[1]))]

/** Finding too few means the pattern went blind, not that the plugin shrank. */
function holds(what, found, atLeast, inManual = w => manual.includes(w)) {
  assert.ok(found.length >= atLeast, `only ${found.length} ${what} found in the source: ${found.join(', ')}`)
  assert.deepEqual(found.filter(w => !inManual(w)), [], `${what} missing from docs/MANUAL.md`)
}

test('the manual names every command', () => {
  holds('commands', [
    ...all(register, /\bword === '(\w+)'/g).map(w => `/done ${w}`),
    ...all(register, /\bsaid === '(\w+)'/g).map(w => `/done ticket ${w}`),
  ], 6, c => manual.includes(`| \`${c}\` |`))
})

test('the manual names every button', () => {
  holds('buttons', [...new Set([
    ...all(panel, /\blabel="([^"]+)"/g), ...all(panel, /\blabel: '([^']+)'/g), ...all(panel, /\bfinish\('([^']+)'/g), ...all(panel, /\bfinish\([^,]*: '([^']+)'/g),
    ...all(ticket, /\bkey: '\w+', label: '([^']+)'/g),
  ])], 14)
})

test('the manual names everything that holds a session open', () => {
  holds('row words', [...all(ship, /&& `\$\{[^}]+\} ([a-z ]+)`/g), ...all(ship, /&& count\([^,]+, '(\w+)'\)/g)], 6)
})

test('the manual names the model that judges a list', () => {
  const [model] = all(review, /REVIEW_MODEL = '(\w+)'/g)
  assert.match(manual, new RegExp(`\\b${model}\\b`, 'i'))
})

test('the site is built from this manual', () => {
  assert.equal(read('site/index.html'), page(), 'run: node site/build.mjs')
})

test('every link inside the manual leads somewhere', () => {
  const { html } = render(manual)
  const ids = new Set(all(html, /id="([^"]+)"/g))
  const links = all(html, /href="#([^"]+)"/g)
  assert.ok(links.length > 0)
  assert.deepEqual(links.filter(l => !ids.has(l)), [])
})

test('the page is drawn as text, and an unknown line stops the build', () => {
  assert.equal(render('a <b> `<i> **x**` **y**').html, '<p>a &lt;b&gt; <code>&lt;i&gt; **x**</code> <strong>y</strong></p>')
  assert.match(render('| A | B |\n| --- | --- |\n| 1 | $& |').html, /<td data-l="B">\$&amp;<\/td>/)
  assert.throws(() => render('> a quote'), /cannot draw/)
  assert.throws(() => render('```bash\nnever closed'), /never closes/)
})
