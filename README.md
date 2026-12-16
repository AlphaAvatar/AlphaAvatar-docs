# AlphaAvatar Docs

The documentation site of [AlphaAvatar](https://github.com/AlphaAvatar/AlphaAvatar), for
https://docs.alphaavatar.io. Every page is generated from the main repository; this repository
holds no documentation text.

## Build

```bash
pnpm install
pnpm build                                  # the static site is written to out/
ALPHAAVATAR_SOURCE=../AlphaAvatar pnpm dev  # read a local clone instead of GitHub
```

The build runs the main repository's documentation check, which needs Python 3 with PyYAML:
`python3`, or the interpreter `PYTHON` names, a command or a path from where the build runs
(for example `PYTHON=../AlphaAvatar/.venv/bin/python`).

| Step | Does | Writes |
| --- | --- | --- |
| `pnpm sources` | Resolves each version in `site.config.ts` to one commit, extracts it, and runs that snapshot's own `scripts/docs/check_docs.py` on it: a snapshot that fails is not built | `.cache/sources.json`, `.cache/snapshots/<sha>/` |
| `pnpm generate` | Markdown and HTML sources, repository images, search indexes, `llms.txt`, sitemap, `build.json` | `public/` (ignored) |
| `pnpm test`, `pnpm typecheck`, `pnpm lint` | The code's checks | — |
| `next build` | One HTML page per published document, language and version | `out/` |
| `pnpm check:export` | `out/` as the host serves it: no address served from two different files; every address of the site that a page, Markdown file, index or the sitemap names is served as named, with no redirect; each redirect leads in one step to an address of this site that is served | — |

`pnpm build` runs every step in this order; Vercel runs it too (`vercel.json`,
`scripts/vercel-build.sh`, which first gives its Python PyYAML), so any failure fails the
deployment and the site keeps serving the last one that succeeded. `pnpm check:export URL` reads a
deployment of what `out/` was built from (a protected one with `VERCEL_AUTOMATION_BYPASS_SECRET`
set): each address answers 200 with what `out/` holds for it, and its old form with a slash leads
there; every address it names answers 200; a missing page answers 404; each redirect leads as
`vercel.json` says, past the host's own slash redirect, in one step and with no loop, to what
`out/` holds there. A redirect's `Location` is read whole: one to another site (or to this one
without TLS) is never followed, and is reported. Nothing is requested, nor the secret sent,
anywhere but the deployment: an address is set as the path of its URL there, so even
`//host/…` stays a path of the deployment.

## Publishing

https://docs.alphaavatar.io is this repository's `main`, built by Vercel. Its
[`build.json`](https://docs.alphaavatar.io/build.json) says what it was built from: `site`, this
repository's commit, and for each version the ref and the main repository's commit (`sha`);
`deployment` is Vercel's ID of the deployment that built it. Every
output of a build reads that one commit: each page's "View source", the Markdown files'
repository links, `search.json` and `llms.txt`.

- **Updating the documentation.** Push to the main repository's `dev/v0.7.0`. A push that touches
  what the site reads (`docs/` but `docs/agent-logs/`, any Markdown, HTML or image file) runs its
  **Docs site** workflow, which runs this repository's **Publish** workflow
  (`.github/workflows/publish.yml`, `scripts/publish.ts`):
  1. checks the main repository's documentation (`scripts/docs/check_docs.py`) at the pushed
     commit, and stops there on a problem;
  2. reads the deployment the site serves (`build.json`, up to three tries; without it nothing is
     posted), posts the Vercel Deploy Hook of `main` (secret `DOCS_DEPLOY_HOOK_URL`) and records
     the job Vercel accepted, which is not yet a deployment;
  3. waits until `build.json` names another deployment than that one, `main` or a later commit,
     and the pushed commit or a later one, or fails after 30 minutes: a site that already served
     those commits does not answer the request. It then says the site serves them, never that the
     request's own build is done: a deployment started otherwise (a push, another request) looks
     the same, and only Vercel's records of its deployments say what started each. It says which production deployments Vercel reports failed
     meanwhile, but does not take one for its own: GitHub's record of a deployment names its
     commit, not what started it;
  4. fetches and checks out the site commit the site serves, builds `out/` as that deployment
     did, from exactly the commits it serves, and runs `pnpm check:export` on the site.

  The build itself checks the commit it actually takes (`pnpm sources`), which can be later
  than the one pushed: a failing snapshot fails the deployment before anything of it is served.

  A push to this repository's `main` is built by Vercel itself; Publish then waits for that
  commit and checks.
- **Commits triggered and built.** A build takes each ref's latest commit when it starts, so it
  can include commits pushed after the one that triggered it. Publish records both: the commit
  it was started for, and the one `build.json` then names.
- **Updates in quick succession.** Two cancellations are not one. A new run of the Docs
  site workflow, or of Publish in this repository, cancels the Actions run in progress, not a
  Vercel build that run already requested. Vercel builds this project one deployment at a time,
  in the order requested, and promotes each when it is ready: measured on 2026-11-29, a second
  Deploy Hook request made while the first one's build ran was queued behind it, not cancelling
  it, and both were promoted in turn. Each build reads the content when it starts, so the last
  one has the latest, and an earlier build never replaces a later one. A run whose request is
  still queued can end on the earlier request's deployment, then saying `Served` (step 3): which
  request each deployment was built for, only Vercel's deployment records tell, and Publish holds
  no Vercel credential to read them, by design.
- **Retrying.** Actions → Publish → Run workflow, on `main`; optionally the main repository
  commit the build must include. It checks, triggers, waits for the new deployment and checks it
  as above.
  A failed build leaves the site as it was; Vercel's deployment log says why.
- **A new documentation version.** An entry in `site.config.ts` `versions` (a tag or a branch).
  A branch is also listed under `branches` in the main repository's Docs site workflow on that
  branch.

## Sources

- The main repository's `docs/manifest.yaml` (schema 2), read from each snapshot: the sections
  and their groups, with titles and summaries in each language; which files are published, with
  their group and order, title, language, translation group, route, status, and release tag and
  date. The files it lists hold all text, including the Roadmap.
- This repository: layout and components from the Figma file's Docs page, interface text
  (`lib/i18n.ts`), and `site.config.ts` (published refs, their edit branches, language names).

## How the site reads the repository

- **One snapshot per build.** Every version is pinned to one commit in `.cache/sources.json`;
  HTML, Markdown, search indexes and `llms.txt` all come from that commit. A branch is resolved
  when the site is built, a tag is fixed. Only a snapshot with `docs/manifest.yaml` can be
  published, so `v0.6.9` and earlier are not.
- **Versions are configuration.** Each entry in `site.config.ts` `versions` is one version of
  the docs, built from its own ref; adding a version adds an entry, not a branch of this site.
  The first entry, `v0.7.0`, reads AlphaAvatar's `dev/v0.7.0` branch.
- **Sections.** The header shows the manifest's sections (Guide, Development, Reference, Updates).
  Every page belongs to one: a document by its group, a section's entry page and a release index
  by their own. The page's section is current in the header, and the rail shows only that
  section's tree: groups, their documents, then their own groups, each level 16px further in. On
  entering a page its groups open; others stay as the reader left them in that section, version
  and language for the session. Tablet and mobile show the sections as tabs and in the drawer,
  which can switch section. Previous and next stay within the section.
- **Generated pages.** Each section has an entry page at `/{section}` (one card per group, with
  its summary and first page); a group whose documents are all release notes has a release index
  at `/{group}`. Ordinary groups have no page of their own.
- **Home page.** `/{lang}/{version}/` is the site's own page, not a document: an introduction, the
  latest release, three directions, two featured documents and resources (`lib/home.ts`). Its
  HTML and `index.md` come from one model whose entries name manifest sections, groups and
  documents; a missing one stops the build. No document may take the route `/`. The repository's
  README is GitHub's front page, not a page of this site: the manifest keeps it internal, and links
  to it lead to GitHub at the snapshot commit.
- **URLs.** Pages at `/{lang}/{version}/{route}/`, without the slash where the last segment reads
  as a file name (`/en/v0.7.0`, `/en/v0.7.0/releases/v0.6.9`): the host and `next dev` apply
  Next's trailing-slash rule, which leads the address with a slash there by a 308, so every link,
  menu, canonical and sitemap entry names it so (`pageHref`); the Markdown source at
  `/{lang}/{version}/{route}.md`, the home page's at `index.md`; an HTML document's own file at
  `/_html/{lang}/{version}/{route}/`, which its page frames and "View HTML source", `llms.txt` and
  the `.md` output link (`sourceHref`); search at `/{lang}/{version}/search.json` (each record
  names its document and section); `llms.txt` per version and language, by section and group, and
  at `/llms.txt`; repository images at `/_assets/{sha12}/{path}`. The host serves `X.html` at
  `/X/` and nothing at `X.html`, so an HTML file beside its page would take the page's address; a
  directory's `index.html` is served at the directory, as every page is. `next dev` serves a
  public file only at its own name; a rewrite of its own (`next.config.ts`, development only)
  serves the directory there too.
- **Links.** A link to a published document leads to its page in the language being read (in the
  `.md` output, to its `.md` in the document's own language), whatever file it names; only a link
  between two languages of one document (same `translation_group`), its language switch, keeps the
  language it names. Where the page shown is another language of the file named, the anchor is
  the heading at the same position, since translations keep their headings in order (the source
  repository checks this). A link to an image leads to the copied file; any other repository
  path, to GitHub at the snapshot commit. The `.md` output is the source text with only link
  targets changed. A link or anchor that resolves to nothing stops the
  build.
- **Languages.** Documents in one `translation_group` are one page. Where a document has no
  version in the chosen language, its page shows the original and says so; it never shows another
  document or version. Interface text follows the chosen language.
- **Languages and anchors.** Switching language keeps the document, its query (the Roadmap's
  filters) and its place: an anchor maps to the same heading in the other language's file. An
  anchor that does not decode (a stray `%`) is dropped, and a name such as `constructor` is no
  entry of a map: every reader of an anchor (the language menu, the Roadmap's views and its
  details' links) opens the page as it is.
- **Redirects.** `vercel.json`, which the host reads before the build, redirects `/` (temporarily)
  to the first version's home in the default language, at the address it is served at, so one
  redirect reaches it, and the retired `/get-started/` and
  `/architecture/` to `/guide/` and `/reference/`, keeping language and version; a test keeps it
  in step with `site.config.ts`.
- **Versions.** Switching version keeps the document (by translation group or id); if the target
  version does not publish it, the reader stays on the current page and is told.
- **Roadmap.** The page of a `type: roadmap` document reads its milestones, items and areas from
  the same parse as its other outputs, by the rules of the Roadmap's own "Format" section
  (`lib/roadmap.ts`). The document is an overview whose grouped Timeline links one file per
  milestone (`docs/ROADMAP/<milestone>/README.md`); those files have no manifest entry, are found
  from the Timeline (`roadmapParts` in `lib/manifest.ts`) and published on the overview's page,
  each also as Markdown under the page's address (`roadmap/<milestone>.md`). On the page a
  milestone file's `#` heading has the milestone's id and its other headings the milestone and
  their own id, so links into a milestone file, and the language menu, land on the same place.
  It shows one view at a time (`components/timeline.tsx`):
  - the timeline: a compact card per milestone (title, summary bullet, release state and date,
    item counts), grouped and ordered as the document groups them, items listed on expanding;
  - results: the items meeting three independent filters, combined (target version, category
    from the Areas table, status); choices come from the snapshot, and a draft changes nothing
    until applied;
  - a milestone's full plan: its file as written, with its planning notes, chosen by the URL's
    anchor (so links into the Roadmap open the right plan; an anchor no plan holds chooses
    none);
  - an item's details, over the others.
  Filters, expanded milestones and the open item live in the URL (`lib/roadmap-view.ts`);
  leaving the timeline for details or a plan keeps its scroll position and focus to come back
  to, by the back button or the browser's. Every anchor the source defines stays on the page; a
  row or milestone that does not follow the format stops the build. The page is written as the
  timeline; where the URL names another view (filters, an expanded milestone, a full plan's
  anchor), a script ahead of the Roadmap holds it behind a placeholder of one steady size until
  the page shows that view, never the timeline first, and a reload or a return then goes back to
  where the reader was. Where the view has not opened 8 s after the wait began, or 3 s after the
  page loaded, the placeholder says so and offers to load the page again or to show the whole
  Roadmap as without JavaScript; it never shows the timeline instead, and the view still opens if
  the script runs later. Without JavaScript nothing waits, and every milestone, item and plan is
  shown. Its `.md` output and search text are those of any document.
- **Code blocks.** A block's kind comes from what the source says it is, never from its words:
  ```` ```terminal NAME ```` shows recording NAME of the repository's `docs/cli/cli-output.json`
  in its recorded colors (the data's palette for 4-bit codes, 256-color and RGB codes as recorded;
  `lib/terminal.ts`), and must hold the text it showed; a language the site reads (Bash, YAML,
  JSON, Python, `.env`, INI, TOML) is colored by its grammar (`lib/highlight.ts`); anything else,
  an unknown language too, is plain text, labeled so. Copy takes the whole text, hidden preview
  lines too, never the toolbar or escape codes; a failure says what there is to do: a code
  block's code is selected for copying by hand, and its hint says so only while it is. A long
  block previews 320 px (240 px on a phone) until expanded; only the code scrolls sideways.
- **Diagrams.** A ```` ```mermaid ```` block is drawn in the browser; the HTML keeps the code
  block, which is what a reader without JavaScript sees, and Mermaid is loaded only by pages
  that hold a diagram.
- **Editing.** "Edit source" opens the file on the version's `editRef` (for v0.7.0,
  `dev/v0.7.0`); "View source" stays at the snapshot's commit. Published snapshots are never
  edited.
