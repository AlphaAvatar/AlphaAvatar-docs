import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { Root } from 'mdast'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import { site } from '../site.config'
import { RoadmapArticle } from '../components/roadmap'
import { anchorMap, outline, renderDocument } from '../lib/markdown'
import { roadmapOf, type Milestone } from '../lib/roadmap'
import { pageOf, partsOf, sourceHref, versions, type DocPage, type Version } from '../lib/site'
import { entry, ONE_SECTION, snapshot as write } from './fixture'

const ITEMS = '| ID | Item | Status | Priority | Date | Notes |\n| --- | --- | --- | --- | --- | --- |'
const TIMELINE = '| Milestone | Version | Theme | Release | Released | Release notes |\n| --- | --- | --- | --- | --- | --- |'

// A Roadmap's overview, docs/ROADMAP/README.md: its milestones are the files its Timeline links.
const OVERVIEW = `# Plan

[Guide](../guide.md)

What the plan is.

## Goal

Build it.

## Timeline

### Upcoming

${TIMELINE}
| [\`v1.0.0\`](v1.0.0/README.md) | v1.0.0 | Next | in-development | — | — |

### Released

${TIMELINE}
| [\`earlier\`](earlier/README.md) | v0.1.0–v0.2.0 | Before | released | 2025-01-02 – 2025-03-04 | Not verified |

### Long-term

${TIMELINE}
| [\`backlog\`](backlog/README.md) | — | Later | unscheduled | — | — |

## Areas

| Code | Area | Scope |
| --- | --- | --- |
| \`CFG\` | Configuration | Settings. |
| \`CORE\` | Core runtime | Contracts. |
`

const MILESTONES: Record<string, string> = {
  'v1.0.0': `# v1.0.0 · Next

- **Release:** in-development
- **Summary:** One way to *configure*.
- **Open:** which way.

${ITEMS}
| \`CFG-01\` | **One configuration** — The same in every client. | planned | — | — | See the [guide](../../guide.md) and [the proposal](#pn-next) |
| \`DOC-01\` | Docs without a title. | in-progress | 🔸 | 2026-11 | — |

<a id="pn-next"></a>
## Next proposal

Not current behavior; the [earlier memory](../earlier/README.md#memory).
`,
  earlier: `# Through v0.2.0

- **Release:** released

## Core

${ITEMS}
| \`CORE-01\` | **Model** — Added. | done | — | 2025-02 | — |

## Memory

${ITEMS}
| \`MEM-01\` | **Store** — Added. | done | 🔹 | 2025-03-01 | [Core](#core) |
`,
  backlog: `# Unscheduled

${ITEMS}
| \`RFL-01\` | Reflection. | proposed | — | — | — |
`,
}

const roadmapEntry = (id: string, file: string, lang: string, extra = '') =>
  entry(id, file, 'Roadmap', lang, '/roadmap', extra).replace('type: guide', 'type: roadmap')

// A snapshot holding one Roadmap (docs/ROADMAP/, route /roadmap) and a guide that links into it.
const snapshot = (id: string, overview = OVERVIEW, milestones = MILESTONES, guide = '# Guide\n'): Version =>
  write(
    {
      'docs/guide.md': guide,
      'docs/ROADMAP/README.md': overview,
      ...Object.fromEntries(Object.entries(milestones).map(([m, text]) => [`docs/ROADMAP/${m}/README.md`, text])),
    },
    [roadmapEntry('roadmap', 'docs/ROADMAP/README.md', 'en'), entry('guide', 'docs/guide.md', 'Guide', 'en', '/guide')],
    ONE_SECTION,
    id,
  )

const OWN = 'docs/ROADMAP/README.md'
const ids = (m: Milestone) => m.areas.flatMap((a) => a.items.map((i) => i.id))
const page = (v: Version, locale: string) => pageOf(v, locale, '/roadmap') as DocPage

test('milestones follow the Timeline, items their milestone and area', () => {
  const v = snapshot('fixture')
  const r = roadmapOf(v, v.docs.get(OWN)!, 'en')
  assert.deepEqual(r.problems, [])
  assert.deepEqual(r.title, { depth: 1, id: 'plan', text: 'Plan' })
  assert.deepEqual(
    r.milestones.map((m) => [m.id, m.label, m.version, m.release, m.released]),
    [
      ['v1.0.0', 'v1.0.0', 'v1.0.0', 'in-development', undefined],
      ['earlier', 'Through v0.2.0', 'v0.1.0–v0.2.0', 'released', '2025-01-02 – 2025-03-04'],
      ['backlog', 'Unscheduled', undefined, 'unscheduled', undefined],
    ],
  )
  const [next, earlier, backlog] = r.milestones
  assert.deepEqual(earlier.areas.map((a) => [a.heading?.text, a.items.map((i) => i.id)]), [['Core', ['CORE-01']], ['Memory', ['MEM-01']]])
  assert.deepEqual(ids(next), ['CFG-01', 'DOC-01'])
  assert.deepEqual(ids(backlog), ['RFL-01'])

  const [config, docs] = next.areas[0].items
  assert.deepEqual([config.area, config.status, config.priority, config.date], ['CFG', 'planned', undefined, undefined])
  assert.deepEqual([docs.status, docs.priority, docs.date, docs.text, docs.notes], ['in-progress', '🔸', '2026-11', undefined, undefined])
  assert.equal(earlier.areas[1].items[0].date, '2025-03-01')
  // A bold lead is the title; the notes keep their links, resolved like the rest of the page:
  // relative to the milestone's file, a place in that file by the page's id for it.
  assert.match(JSON.stringify(config.title), /"value":"One configuration"/)
  assert.match(JSON.stringify(config.text), /The same in every client\./)
  assert.match(JSON.stringify(config.notes), /"href":"\/en\/fixture\/guide\/"/)
  assert.match(JSON.stringify(config.notes), /"href":"#pn-next"/)
  assert.match(JSON.stringify(earlier.areas[1].items[0].notes), /"href":"#earlier-core"/)
  assert.match(JSON.stringify(next.details), /which way/)

  // The Timeline section gives the timeline its ids, each of its groups its group of cards, in
  // document order; the rest of the overview stays.
  assert.deepEqual(r.timeline, { heading: 'Timeline', ids: ['timeline'] })
  assert.deepEqual(
    r.groups.map((g) => [g.heading.text, g.ids, g.milestones]),
    [
      ['Upcoming', ['upcoming'], ['v1.0.0']],
      ['Released', ['released'], ['earlier']],
      ['Long-term', ['long-term'], ['backlog']],
    ],
  )
  // A summary bullet is the card's summary; without one, the first other detail stands in.
  assert.match(JSON.stringify(next.summary), /"value":"One way to "/)
  assert.ok(!JSON.stringify(next.summary).includes('Summary'))
  assert.equal(earlier.summary, undefined)
  assert.deepEqual(r.areas, [
    { code: 'CFG', name: 'Configuration' },
    { code: 'CORE', name: 'Core runtime' },
  ])
  // A milestone's file shares the page: its `#` heading is the milestone, any other heading the
  // milestone and its own id. An item's place in the full plan is its area heading, else its
  // milestone.
  assert.deepEqual(next.heading, { depth: 3, id: 'v1.0.0', text: 'v1.0.0 · Next' })
  assert.deepEqual([config.anchor, earlier.areas[1].items[0].anchor], ['v1.0.0', 'earlier-memory'])
  // The full plan is the milestone's whole file, its headings two levels down: details, items
  // and its planning notes.
  const plan = JSON.stringify(next.plan)
  for (const kept of ['"tagName":"h3"', '"id":"v1.0.0"', '"id":"pn-next"', '"id":"v1.0.0-next-proposal"', 'which way', 'CFG-01', 'DOC-01', 'Not current behavior'])
    assert.ok(plan.includes(kept), kept)
  assert.match(plan, /"href":"\/en\/fixture\/roadmap\/#earlier-memory"/)
  assert.ok(JSON.stringify(earlier.plan).includes('"tagName":"h4"'))
  const rest = JSON.stringify(r.rest)
  for (const kept of ['"id":"goal"', '"id":"areas"']) assert.ok(rest.includes(kept), kept)
  assert.ok(!rest.includes('CFG-01') && !rest.includes('"id":"upcoming"') && !rest.includes('pn-next'))
  assert.match(JSON.stringify(r.preamble), /"href":"\/en\/fixture\/guide\/"/)
  assert.match(JSON.stringify(r.lead), /What the plan is\./)
})

test('rows and milestones the format does not allow are reported, not dropped', () => {
  const overview = OVERVIEW.replace(
    '| [`backlog`](backlog/README.md) | — | Later | unscheduled | — | — |',
    '| [`v3.0.0`](v3.0.0/README.md) | v3.0.0 | Far | planned | — | — |\n| [`backlog`](backlog/README.md) | — | Later | someday | — | — |',
  ).replace('### Upcoming\n\n', `${TIMELINE}\n| [\`v2.0.0\`](v2.0.0/README.md) | v2.0.0 | Ungrouped | planned | — | — |\n\n### Upcoming\n\n`)
  const milestones = {
    ...MILESTONES,
    'v1.0.0': MILESTONES['v1.0.0']
      .replace('| planned | — | — | See', '| wip | — | — | See')
      .replace('| in-progress | 🔸 | 2026-11 |', '| in-progress | high | 2026-11 |')
      .concat('\n## Late area\n'),
    earlier: MILESTONES.earlier
      .replace('| `CORE-01` |', '| `core one` |')
      .replace('| `MEM-01` | **Store** — Added. | done | 🔹 | 2025-03-01 | [Core](#core) |', '| `MEM-01` | **Store** — Added. | done | 🔹 | 2025-03-01 |'),
    'v2.0.0': '# v2.0.0 · Ungrouped\n',
  }
  const v = snapshot('broken', overview, milestones)
  const problems = roadmapOf(v, v.docs.get(OWN)!, 'en').problems.map((p) => p.replace(/^docs\/ROADMAP\/(\S*\/)?README\.md:\d* /, '$1 ').trim())
  assert.deepEqual(problems.sort(), [
    'Timeline milestone v3.0.0 links no milestone file',
    'a Timeline table is not under a `###` group heading',
    'backlog: release state someday is not one of released, in-development, planned, unscheduled',
    'earlier/ earlier: item ID core one is not <AREA>-<NN>',
    'earlier/ earlier: item row has 5 cells, not 6',
    'v1.0.0/ CFG-01: status wip is not one of proposed, planned, in-progress, implemented, done',
    'v1.0.0/ DOC-01: priority high is not 🔸, 🔹 or —',
    'v1.0.0/ v1.0.0: an area heading after the planning notes',
  ])
})

test('a link into a milestone file opens the Roadmap page at its place', () => {
  const guide =
    '# Guide\n\n[a](ROADMAP/v1.0.0/README.md) [b](ROADMAP/v1.0.0/README.md#pn-next) [c](ROADMAP/earlier/README.md#memory) [d](ROADMAP/earlier/README.md#nowhere)\n'
  const v = snapshot('links', OVERVIEW, MILESTONES, guide)
  const rendered = renderDocument(v, v.docs.get('docs/guide.md')!, 'en')
  const hrefs = [...JSON.stringify(rendered.hast).matchAll(/"href":"([^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(hrefs, ['/en/links/roadmap/#v1.0.0', '/en/links/roadmap/#pn-next', '/en/links/roadmap/#earlier-memory', '/en/links/roadmap/#earlier'])
  assert.deepEqual(rendered.problems, ['docs/guide.md: ROADMAP/earlier/README.md#nowhere: docs/ROADMAP/README.md has no anchor for #nowhere'])
  // The Markdown output links the milestone's own file, which is written under the page's address.
  assert.equal(sourceHref(v.id, v.docs.get('docs/ROADMAP/earlier/README.md')!), '/en/links/roadmap/earlier.md')
  assert.ok(rendered.markdown.includes(`(${site.url}/en/links/roadmap/v1.0.0.md#pn-next)`), rendered.markdown)
  assert.deepEqual(
    partsOf(v, v.docs.get(OWN)!).map((p) => p.part!.milestone),
    ['v1.0.0', 'earlier', 'backlog'],
  )
})

test('switching language keeps a place in a milestone file', () => {
  const zh = (text: string) =>
    text.replace('## Core', '## 核心').replace('## Memory', '## 记忆').replace('(#core)', '(#核心)').replace('../earlier/README.md', '../earlier/README-zh.md')
  const v = write(
    {
      'docs/guide.md': '# Guide\n',
      'docs/ROADMAP/README.md': OVERVIEW,
      'docs/ROADMAP/README-zh.md': OVERVIEW.replace(/\/README\.md\)/g, '/README-zh.md)'),
      ...Object.fromEntries(
        Object.entries(MILESTONES).flatMap(([m, text]) => [
          [`docs/ROADMAP/${m}/README.md`, text],
          [`docs/ROADMAP/${m}/README-zh.md`, zh(text)],
        ]),
      ),
    },
    [
      roadmapEntry('roadmap', OWN, 'en', ', translation_group: roadmap'),
      roadmapEntry('roadmap-zh', 'docs/ROADMAP/README-zh.md', 'zh-CN', ', translation_group: roadmap'),
      entry('guide', 'docs/guide.md', 'Guide', 'en', '/guide'),
    ],
    ONE_SECTION,
    'switch',
  )
  const [en, zhDoc] = [v.docs.get(OWN)!, v.docs.get('docs/ROADMAP/README-zh.md')!]
  const map = anchorMap(v, en, zhDoc)
  assert.equal(map['earlier-memory'], 'earlier-记忆')
  assert.equal(map['earlier-core'], 'earlier-核心')
  assert.equal(map['v1.0.0'], undefined)
  assert.equal(map['pn-next'], undefined)
  assert.deepEqual(roadmapOf(v, zhDoc, 'zh-CN').problems, [])
})

// The ids a file defines on the page: an overview's as written; a milestone file's `#` heading is
// the milestone, its other headings the milestone and their own ids, its `<a id>` as written.
function pageIds(v: Version, file: string): string[] {
  const doc = v.docs.get(file)!
  const tree = unified().use(remarkParse).use(remarkGfm).parse(readFileSync(path.join(v.source.root, file), 'utf8')) as Root
  const headings = outline(v, doc).headings.map((h) => h.id)
  const found = doc.part ? headings.map((id, i) => (i === 0 ? doc.part!.milestone : `${doc.part!.milestone}-${id}`)) : headings
  visit(tree, 'html', (node) => {
    for (const m of node.value.matchAll(/\b(?:id|name)="([^"]+)"/g)) found.push(m[1])
  })
  return found
}

test('the page keeps every anchor of its files', () => {
  for (const v of [snapshot('anchors'), versions()[0]]) {
    for (const locale of v.locales) {
      const p = page(v, locale)
      const html = renderToString(createElement(RoadmapArticle, { v, page: p }))
      const rendered = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
      for (const file of [p.doc, ...partsOf(v, p.doc)]) {
        for (const id of pageIds(v, file.path)) assert.ok(rendered.includes(id), `${v.id} ${locale}: ${file.path} #${id}`)
      }
      assert.equal(new Set(rendered).size, rendered.length, `${v.id} ${locale}: ids are unique`)
    }
  }
})

test('both languages of the pinned Roadmap hold the same milestones and items', () => {
  const v = versions()[0]
  const read = (file: string, locale: string) => {
    const r = roadmapOf(v, v.docs.get(file)!, locale)
    assert.deepEqual(r.problems, [], file)
    return r.milestones.map((m) => ({
      id: m.id,
      release: [m.release, m.released ?? null],
      items: m.areas.flatMap((a) => a.items.map((i) => [i.id, i.status, i.priority ?? '—', i.date ?? '—'])),
    }))
  }
  const en = read('docs/ROADMAP/README.md', 'en')
  const zh = read('docs/ROADMAP/README-zh.md', 'zh-CN')
  assert.ok(en.length > 0 && en.some((m) => m.items.length))
  assert.deepEqual(zh, en)
})
