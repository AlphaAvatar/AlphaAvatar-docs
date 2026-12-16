import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Root, Table } from 'mdast'
import { toString } from 'mdast-util-to-string'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import { parse } from 'yaml'

// docs/manifest.yaml of the source repository; its header describes every field.

// A title or summary: one string for every language, or one per language.
export type Text = string | Record<string, string>

// A navigation group: its documents, then its own groups (one level deep).
export type Group = { id: string; title: Text; summary?: Text; groups?: Group[] }

export type Section = { id: string; title: Text; summary: Text; groups: Group[] }

export const textIn = (value: Text | undefined, locale: string): string =>
  value === undefined ? '' : typeof value === 'string' ? value : (value[locale] ?? value.en ?? Object.values(value)[0] ?? '')

export const sectionTitle = (section: Section | Group, locale: string): string => textIn(section.title, locale) || section.id

export type Doc = {
  id: string
  path: string
  title: string
  type: string
  lang: string
  route: string
  group: string
  order: number
  visibility: 'public' | 'internal'
  status: 'current' | 'planned' | 'historical' | 'illustrative'
  applies_to: string
  translation_group?: string
  release?: { tag: string; published: string }
  format?: 'html'
  // A Roadmap milestone's own file: the Roadmap it belongs to (its overview's path) and the
  // milestone. It has no manifest entry: it is published on its Roadmap's page.
  part?: { of: string; milestone: string }
}

export type Manifest = { schema: number; repository: string; sections: Section[]; documents: Doc[] }

export function loadManifest(root: string): Manifest {
  const manifest = parse(readFileSync(path.join(root, 'docs/manifest.yaml'), 'utf8')) as Manifest
  if (manifest.schema !== 2) throw new Error(`docs/manifest.yaml schema ${manifest.schema} is not supported; this site reads schema 2`)
  for (const doc of manifest.documents) {
    if (doc.release) doc.release.published = String(doc.release.published)
  }
  return manifest
}

// Where a group sits: its section and its groups from the section down, itself last.
export type Place = { section: Section; groups: Group[] }

export function places(manifest: Manifest): Map<string, Place> {
  const found = new Map<string, Place>()
  for (const section of manifest.sections) {
    for (const group of section.groups) {
      for (const [g, path] of [[group, [group]] as const, ...(group.groups ?? []).map((sub) => [sub, [group, sub]] as const)]) {
        if (found.has(g.id)) throw new Error(`manifest: group ${g.id} repeats`)
        found.set(g.id, { section, groups: [...path] })
      }
    }
  }
  return found
}

// The Timeline table's header, in each language (the source's Roadmap Format section).
export const TIMELINE = ['Milestone|Version|Theme|Release|Released|Release notes', '里程碑|版本|主题|发布|发布日期|Release 文档']

// A Roadmap's milestones, each the file its Timeline cell links, in the Timeline's order. A cell
// that links no file of the snapshot is left to the Roadmap's reader to report.
export function roadmapParts(root: string, roadmap: Doc): Doc[] {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(readFileSync(path.join(root, roadmap.path), 'utf8')) as Root
  const parts: Doc[] = []
  visit(tree, 'table', (table: Table) => {
    if (!TIMELINE.includes(table.children[0].children.map((c) => toString(c).trim()).join('|'))) return
    for (const row of table.children.slice(1)) {
      const cell = row.children[0]
      const link = cell?.children.find((c) => c.type === 'link')
      if (!link || /^[a-z][a-z0-9+.-]*:|^[#/]/i.test(link.url)) continue
      const file = path.posix.normalize(path.posix.join(path.posix.dirname(roadmap.path), link.url.split('#')[0]))
      parts.push({ ...roadmap, path: file, part: { of: roadmap.path, milestone: toString(cell).trim() } })
    }
  })
  return parts
}
