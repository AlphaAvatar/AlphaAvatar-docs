import type { Element, Root as HastRoot } from 'hast'
import type { Heading as MdHeading, ListItem, Nodes, PhrasingContent, Root, RootContent, Table, TableCell } from 'mdast'
import { toString } from 'mdast-util-to-string'
import { visit } from 'unist-util-visit'
import { htmlOf, renderDocument, type Heading } from './markdown'
import { TIMELINE, type Doc } from './manifest'
import { partsOf, type Version } from './site'

// The Roadmap page's model, read from the same parsed trees as the documents' other outputs and
// by the rules of the overview's "Format" section. The overview's Timeline lists the milestones in
// groups, each a `###` heading and its tables; each milestone is the file its cell links: its `#`
// heading, its detail bullets (release, summary, …) before the first table, item tables grouped
// by `##` area headings, then its planning notes, each a `pn-` anchor and a `##` heading. The
// Areas table names the areas. Text stays the source's, rendered as Markdown. Each milestone's
// file is also kept whole, its headings two levels down, as its full plan; whatever else the
// overview holds is rendered after the timeline as it is. A table, row or milestone that does not
// follow the format is a problem, never dropped.

export const STATUSES = ['proposed', 'planned', 'in-progress', 'implemented', 'done'] as const
export const RELEASES = ['released', 'in-development', 'planned', 'unscheduled'] as const

export type Item = {
  id: string
  // The `<AREA>` part of the ID.
  area: string
  // Where it sits in its milestone's full plan: its area heading's id, else the milestone's.
  anchor: string
  // A leading bold title, else the whole text; `text` is what follows the title's dash.
  title: HastRoot
  text?: HastRoot
  status: string
  priority?: string
  date?: string
  notes?: HastRoot
}

export type Area = { heading?: Heading; anchors: string[]; items: Item[] }

export type Milestone = {
  id: string
  // Other ids of its anchor.
  anchors: string[]
  heading: Heading
  // The heading up to its ` · ` (a version, or the group's name).
  label: string
  version?: string
  theme: HastRoot
  release: string
  released?: string
  notes?: HastRoot
  notesHref?: string
  details: HastRoot
  // The summary bullet's text, else the first detail after the release bullet.
  summary?: HastRoot
  // The milestone's file as written: heading, details, item tables and planning notes.
  plan: HastRoot
  areas: Area[]
}

// A group of the Timeline, in document order, with its heading's ids.
export type MilestoneGroup = { heading: Heading; ids: string[]; milestones: string[] }

export type AreaName = { code: string; name: string }

export type Roadmap = {
  title?: Heading
  // Paragraphs of links only between the title and the lead (the language switch).
  preamble: HastRoot
  lead?: HastRoot
  // The Timeline section the page replaces: its heading and every id it defined.
  timeline: { heading: string; ids: string[] }
  // Milestones in Timeline order; `groups` lists them as the document does.
  milestones: Milestone[]
  groups: MilestoneGroup[]
  areas: AreaName[]
  rest: HastRoot
  problems: string[]
}

const ITEMS = ['ID|Item|Status|Priority|Date|Notes', 'ID|事项|状态|优先级|日期|说明']
const AREAS = ['Code|Area|Scope', '代码|领域|范围']
// Detail bullets by their bold label, in each language.
const RELEASE_LABEL = /^(Release:|发布)$/
const SUMMARY_LABEL = /^(Summary:|摘要)$/
const MILESTONE = /^(v\d+\.\d+\.\d+|earlier|backlog)$/
const ITEM_ID = /^([A-Z]+)-\d+$/
const DATE = /^\d{4}-\d{2}(-\d{2})?$|^\d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}$/
const PRIORITIES = ['🔸', '🔹']
const NONE = '—'

const text = (node: Nodes) => toString(node, { includeHtml: false }).trim()
const header = (table: Table) => table.children[0].children.map(text).join('|')
const headingOf = (node: MdHeading): Heading => ({ depth: node.depth, id: String(node.data?.hProperties?.id ?? ''), text: text(node) })

// `<a id="…"></a>` on its own line: a paragraph of inline HTML only, naming what follows.
function anchorsOf(node: RootContent | undefined): string[] | undefined {
  if (node?.type !== 'paragraph' || !node.children.every((c) => c.type === 'html' || (c.type === 'text' && !c.value.trim()))) return
  const ids = node.children.flatMap((c) => (c.type === 'html' ? [...c.value.matchAll(/\b(?:id|name)="([^"]+)"/g)].map((m) => m[1]) : []))
  return ids.length ? ids : undefined
}

// A heading opens a section; an anchor paragraph right before it belongs to it. The first
// section holds what precedes the first heading.
type Section = { anchors: string[]; heading?: MdHeading; nodes: RootContent[]; body: RootContent[] }

function split(nodes: RootContent[], depth: number): Section[] {
  const sections: Section[] = [{ anchors: [], nodes: [], body: [] }]
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    const next = nodes[i + 1]
    const anchors = anchorsOf(node)
    if (anchors && next?.type === 'heading' && next.depth <= depth) {
      sections.push({ anchors, heading: next, nodes: [node, next], body: [] })
      i++
    } else if (node.type === 'heading' && node.depth <= depth) {
      sections.push({ anchors: [], heading: node, nodes: [node], body: [] })
    } else {
      sections.at(-1)!.nodes.push(node)
      sections.at(-1)!.body.push(node)
    }
  }
  return sections
}

const linkOnly = (node: RootContent) =>
  node.type === 'paragraph' && node.children.every((c) => c.type === 'link' || (c.type === 'text' && !c.value.trim()))

// A detail bullet's label and what follows it: `**Summary:** text` or `**摘要**：text`.
function labelled(item: ListItem): { label?: string; rest: PhrasingContent[]; all: PhrasingContent[] } {
  const paragraph = item.children[0]
  const all = paragraph?.type === 'paragraph' ? paragraph.children : []
  const [first, ...rest] = all
  if (first?.type !== 'strong') return { rest: all, all }
  const [next, ...more] = rest
  const trimmed = next?.type === 'text' ? [{ ...next, value: next.value.replace(/^[\s：:]+/, '') }, ...more] : rest
  return { label: text(first), rest: trimmed, all }
}

// `**Title** — text`: the bold lead is the item's title; without one, the whole text is.
function titled(nodes: PhrasingContent[]): { title: PhrasingContent[]; text?: PhrasingContent[] } {
  const [first, second, ...more] = nodes
  if (first?.type !== 'strong' || second?.type !== 'text' || !/^\s*—\s*/.test(second.value)) return { title: nodes }
  const value = second.value.replace(/^\s*—\s*/, '')
  return { title: first.children, text: value ? [{ ...second, value }, ...more] : more }
}

function firstLink(cell: TableCell): string | undefined {
  let href: string | undefined
  visit(cell, 'link', (link) => {
    href ??= link.url
  })
  return href
}

// A milestone's own file, rendered for the page: its tree, and its path for problems.
export type MilestoneFile = { tree: Root; where: string }

export function parseRoadmap(tree: Root, where: string, fileOf: (milestone: string) => MilestoneFile | undefined): Roadmap {
  const problems: string[] = []
  // Returns no rows, for the row parsers.
  const problem = (node: Nodes | undefined, message: string, file = where): [] => {
    problems.push(`${file}:${node?.position?.start.line ?? ''} ${message}`)
    return []
  }
  const definitionsOf = (root: Root) => root.children.filter((n) => n.type === 'definition')
  const definitions = definitionsOf(tree)
  const html = (nodes: RootContent[], defs = definitions) => htmlOf([...nodes, ...defs])
  const inline = (nodes: PhrasingContent[]): HastRoot => {
    const p = htmlOf([{ type: 'paragraph', children: nodes }]).children.find((c): c is Element => c.type === 'element')
    return { type: 'root', children: p?.children ?? [] }
  }

  const rest: RootContent[] = []
  const at = tree.children.findIndex((n) => n.type === 'heading' && n.depth === 1)
  if (at < 0) problem(undefined, 'has no `#` title')
  rest.push(...tree.children.slice(0, Math.max(at, 0)))
  const [intro, ...sections] = split(tree.children.slice(at + 1), 2)

  const preamble: RootContent[] = []
  let lead: RootContent | undefined
  for (const node of intro.nodes) {
    if (!lead && linkOnly(node)) preamble.push(node)
    else if (!lead && node.type === 'paragraph') lead = node
    else rest.push(node)
  }

  type Row = Omit<Milestone, 'anchors' | 'heading' | 'label' | 'details' | 'summary' | 'plan' | 'areas'>
  const timelineRows = (table: Table): Row[] =>
    table.children.slice(1).flatMap((row) => {
      const cells = row.children
      if (cells.length !== 6) return problem(row, `Timeline row has ${cells.length} cells, not 6`)
      const [id, version, , release, released, notes] = cells.map(text)
      if (!MILESTONE.test(id)) return problem(row, `Timeline milestone ${id} is not vX.Y.Z, earlier or backlog`)
      if (!(RELEASES as readonly string[]).includes(release)) return problem(row, `${id}: release state ${release} is not one of ${RELEASES.join(', ')}`)
      if (released !== NONE && !DATE.test(released)) return problem(row, `${id}: release date ${released} is not a date, a range or —`)
      return [
        {
          id,
          version: version === NONE ? undefined : version,
          theme: inline(cells[2].children),
          release,
          released: released === NONE ? undefined : released,
          notes: notes === NONE ? undefined : inline(cells[5].children),
          notesHref: firstLink(cells[5]),
        },
      ]
    })

  const seen = new Set<string>()
  const itemRows = (table: Table, milestone: string, anchor: string, file: string): Item[] =>
    table.children.slice(1).flatMap((row) => {
      const cells = row.children
      const fail = (message: string) => problem(row, message, file)
      if (cells.length !== 6) return fail(`${milestone}: item row has ${cells.length} cells, not 6`)
      const [id, item, status, priority, date, notes] = cells.map(text)
      const area = ITEM_ID.exec(id)?.[1]
      if (!area) return fail(`${milestone}: item ID ${id} is not <AREA>-<NN>`)
      if (seen.has(id)) return fail(`${milestone}: item ${id} appears twice`)
      seen.add(id)
      if (!item) return fail(`${id} has no text`)
      if (!(STATUSES as readonly string[]).includes(status)) return fail(`${id}: status ${status} is not one of ${STATUSES.join(', ')}`)
      if (priority !== NONE && !PRIORITIES.includes(priority)) return fail(`${id}: priority ${priority} is not 🔸, 🔹 or —`)
      if (date !== NONE && !DATE.test(date)) return fail(`${id}: date ${date} is not a date, a range or —`)
      const parts = titled(cells[1].children)
      return [
        {
          id,
          area,
          anchor,
          title: inline(parts.title),
          text: parts.text?.length ? inline(parts.text) : undefined,
          status,
          priority: priority === NONE ? undefined : priority,
          date: date === NONE ? undefined : date,
          notes: notes === NONE ? undefined : inline(cells[5].children),
        },
      ]
    })

  // A milestone's file: details until its first table, item tables under optional area headings,
  // then planning notes, which only its full plan shows.
  const milestoneOf = (row: Row, file: MilestoneFile): Milestone | undefined => {
    const nodes = file.tree.children.filter((n) => n.type !== 'definition')
    const top = nodes[0]
    if (top?.type !== 'heading' || top.depth !== 1) {
      problem(top, `${row.id}: its file does not start with a \`#\` heading`, file.where)
      return
    }
    const [first, ...subsections] = split(nodes.slice(1), 2)
    const details: RootContent[] = []
    const areas: Area[] = []
    const take = (body: RootContent[], area: () => Area) => {
      for (const node of body) {
        if (node.type === 'table' && ITEMS.includes(header(node))) area().items.push(...itemRows(node, row.id, area().heading?.id || row.id, file.where))
        else if (!areas.length) details.push(node)
        else problem(node, `${row.id}: ${node.type === 'table' ? 'a table that is not an item table' : `${node.type} between item tables`}`, file.where)
      }
    }
    take(first.body, () => {
      if (!areas.length) areas.push({ anchors: [], items: [] })
      return areas[0]
    })
    let notes = false
    for (const s of subsections) {
      if (s.anchors.some((a) => a.startsWith('pn-'))) {
        notes = true
        for (const node of s.body) if (node.type === 'table' && ITEMS.includes(header(node))) problem(node, `${row.id}: an item table in a planning note`, file.where)
        continue
      }
      if (notes) problem(s.heading, `${row.id}: an area heading after the planning notes`, file.where)
      const area: Area = { heading: headingOf(s.heading!), anchors: s.anchors, items: [] }
      areas.push(area)
      take(s.body, () => area)
    }

    const bullets = details.flatMap((n) => (n.type === 'list' ? n.children.map(labelled) : []))
    const own = bullets.find((b) => b.label && SUMMARY_LABEL.test(b.label))
    const other = bullets.find((b) => !b.label || !(RELEASE_LABEL.test(b.label) || SUMMARY_LABEL.test(b.label)))
    const summary = own ? own.rest : other?.all
    // On the page a milestone is a section of the Roadmap: its file's headings two levels down.
    const plan = nodes.map((n) => (n.type === 'heading' ? { ...n, depth: Math.min(n.depth + 2, 6) as MdHeading['depth'] } : n))
    const heading = { ...headingOf(top), depth: 3 }
    return {
      ...row,
      anchors: [],
      heading,
      label: heading.text.split(' · ')[0],
      details: html(details, definitionsOf(file.tree)),
      summary: summary?.length ? inline(summary) : undefined,
      plan: html(plan, definitionsOf(file.tree)),
      areas,
    }
  }

  // The Timeline section is replaced by the timeline, which takes its ids, each of its groups by
  // that group's cards; any other section stays, under its heading.
  const isTimeline = (node: RootContent): node is Table => node.type === 'table' && TIMELINE.includes(header(node))
  let rows: Row[] | undefined
  let timeline = { heading: '', ids: [] as string[] }
  const groups: MilestoneGroup[] = []
  for (const section of sections) {
    if (!section.body.some(isTimeline)) {
      rest.push(...section.nodes)
      continue
    }
    if (rows) {
      problem(section.heading, 'has a second Timeline section')
      continue
    }
    rows = []
    const heading = headingOf(section.heading!)
    timeline = { heading: heading.text, ids: [...section.anchors, heading.id] }
    const [own, ...subsections] = split(section.body, 3)
    for (const node of own.body) problem(node, isTimeline(node) ? 'a Timeline table is not under a `###` group heading' : `${node.type} in the Timeline before its first group`)
    for (const sub of subsections) {
      const group = headingOf(sub.heading!)
      const ids: string[] = []
      for (const node of sub.body) {
        if (!isTimeline(node)) {
          problem(node, `${node.type} in Timeline group ${group.text}`)
          continue
        }
        for (const row of timelineRows(node)) {
          rows.push(row)
          ids.push(row.id)
        }
      }
      groups.push({ heading: group, ids: [...sub.anchors, group.id], milestones: ids })
    }
  }
  if (!rows) problem(undefined, 'has no Timeline table')

  const named = new Set<string>()
  const milestones = (rows ?? []).flatMap((row) => {
    if (named.has(row.id)) return problem(undefined, `Timeline milestone ${row.id} repeats`)
    named.add(row.id)
    const file = fileOf(row.id)
    if (!file) return problem(undefined, `Timeline milestone ${row.id} links no milestone file`)
    const milestone = milestoneOf(row, file)
    return milestone ? [milestone] : []
  })
  for (const group of groups) group.milestones = group.milestones.filter((id) => milestones.some((m) => m.id === id))

  const areas: AreaName[] = []
  visit(tree, 'table', (table: Table) => {
    if (!AREAS.includes(header(table))) return
    for (const row of table.children.slice(1)) areas.push({ code: text(row.children[0]), name: text(row.children[1]) })
  })

  return {
    title: at < 0 ? undefined : headingOf(tree.children[at] as MdHeading),
    preamble: html(preamble),
    lead: lead && html([lead]),
    timeline,
    milestones,
    groups,
    areas,
    rest: html(rest),
    problems,
  }
}

const cache = new Map<string, Roadmap>()

// `locale` is the language the page is read in, as for renderDocument; so are its milestone files.
export function roadmapOf(v: Version, doc: Doc, locale: string): Roadmap {
  const key = `${v.id}|${locale}|${doc.path}`
  let roadmap = cache.get(key)
  if (!roadmap) {
    const parts = partsOf(v, doc)
    const fileOf = (milestone: string): MilestoneFile | undefined => {
      const part = parts.find((p) => p.part!.milestone === milestone)
      return part && { tree: renderDocument(v, part, locale).tree, where: part.path }
    }
    cache.set(key, (roadmap = parseRoadmap(renderDocument(v, doc, locale).tree, doc.path, fileOf)))
  }
  return roadmap
}
