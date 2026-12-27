'use strict'

const {preview, selector, tree, versions, InputError} = globalThis.ArtifactPaths
const byId = id => document.getElementById(id)
const fields = ['steps', 'files', 'ref', 'mode', 'value', 'merge', 'expect']
const presets = [...document.querySelectorAll('[data-demo]')]
let report, draft
// file:// pages cannot fetch sibling text files in many browsers.
const steps = `steps:
  - uses: actions/upload-artifact@v4
    with:
      name: kit-linux
      path: build/linux/
  - uses: actions/upload-artifact@v4
    with:
      name: kit-macos
      path: build/macos/
  - uses: actions/download-artifact@v4.2.1
    with:
      pattern: kit-l*
      path: out`
const files = `build/linux/bin/compass
build/linux/LICENSE
build/macos/bin/compass
build/macos/NOTICE`
const both = steps.replace('kit-l*', 'kit-*')
const demos = {
  single: {steps, files},
  many: {steps: both, files},
  none: {steps: steps.replace('kit-l*', 'docs-*'), files},
  merge: {steps: both, files, merge: 'true'},
  roots: {
    steps: `steps:
  - uses: actions/upload-artifact@v7
    with:
      name: docs
      path: |
        site/pages/*/guide/
        site/manual.pdf
        !site/**/*.tmp
  - uses: actions/download-artifact@v8
    with:
      name: docs
      path: published/`,
    files: `site/pages/en/guide/start.html
site/pages/en/guide/.draft.html
site/pages/de/guide/start.html
site/pages/de/guide/cache.tmp
site/shared/style.css`,
    ref: 'v4.2.1'
  }
}

function element(tag, text, cls) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (cls) node.className = cls
  return node
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', '#' + name)
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}

function plural(number, noun) {
  const suffix = noun === 'match' ? 'es' : 's'
  return `${number} ${noun}${number === 1 ? '' : suffix}`
}

function highlight(id) {
  const area = byId(id), pre = byId(id + '-code')
  const lines = area.value.split('\n')
  const simple = lines.length > 250 || area.value.length > 16384
  area.parentElement.classList.toggle('ready', !simple)
  pre.replaceChildren()
  if (simple) return
  for (const [i, line] of lines.entries()) {
    if (i > 0) pre.append('\n')
    pre.append(element('i', String(i + 1)))
    const parts = id === 'steps' && /^(\s*(?:-\s+)?)([\w-]+:)(.*)$/.exec(line)
    if (parts) {
      pre.append(parts[1], element('b', parts[2]), element(parts[2] === 'uses:' ? 'span' : 'em', parts[3]))
    } else {
      pre.append(line)
    }
  }
  syncScroll(id)
}

function syncScroll(id) {
  const pre = byId(id + '-code')
  pre.scrollTop = byId(id).scrollTop
  pre.scrollLeft = byId(id).scrollLeft
}

function renderSide(id, side) {
  const root = byId(id)
  const {config, matches, entries} = side
  const meta = element('div', '', 'meta')
  const title = element('h2', id === 'current' ? 'YAML' : 'Trial')
  const pin = element('code', config.version)
  pin.title = `${config.ref} modeled as ${config.version}`
  const count = side.state === 'blocked' ? 'Blocked' : plural(matches.length, 'match')
  title.append(pin, element('small', count))
  meta.append(title, element('p', `${selector(config)} · merge ${config.merge ? 'on' : 'off'}`))
  const list = element('div', '', 'tree')
  if (!entries.length) list.append(element('p', 'No files to extract', 'empty'))
  for (const item of tree(side, 100)) {
    const risk = item.files.some(f => f.unsafe)
    const target = item.files[0]?.path
    const row = element(target ? 'button' : 'div', '', 'tree-row' + (item.directory ? ' directory' : '') + (risk ? ' risk' : ''))
    const limb = element('span', item.indent + item.branch, 'limb')
    limb.setAttribute('aria-hidden', 'true')
    row.append(limb, icon(item.directory ? 'folder' : 'file'), item.name + (item.directory ? '/' : ''))
    if (risk) row.append(element('span', 'Conflict', 'flag'))
    if (target) {
      row.title = item.files.map(f => `${f.artifact} · ${f.source} → ${f.path}`).join('\n')
      row.setAttribute('aria-label', 'Check ' + target)
      row.setAttribute('aria-pressed', String(target === side.check?.path))
      row.addEventListener('click', () => {
        byId('expect').value = target
        update('expect')
        byId('expect').focus({preventScroll: true})
        byId('checks').scrollIntoView({block: 'nearest'})
      })
    }
    list.append(row)
  }
  if (entries.length > 100) list.append(element('p', 'Large tree. Export JSON for all entries.', 'empty'))
  const reason = element('div', '', 'reason')
  reason.append(element('p', side.reason, ['blocked', 'missing-name'].includes(side.state) ? 'warning' : ''))
  for (const note of side.notes) reason.append(element('p', note, side.conflicts.length ? 'warning' : ''))
  root.replaceChildren(meta, list, reason)
  for (const conflict of side.conflicts.slice(0, 10)) {
    const warning = element('div', '', 'alert')
    warning.append(element('strong', `${conflict.type} conflict · ${conflict.at}`))
    for (const row of conflict.sources.slice(0, 10)) {
      warning.append(element('code', `${row.artifact} ← ${row.source}`))
    }
    if (conflict.sources.length > 10) warning.append('More sources in JSON.')
    root.append(warning)
  }
  if (side.conflicts.length > 10) root.append(element('p', 'More conflicts in JSON.', 'alert'))
}

function pair(before, after) {
  const row = element('div', '', 'delta')
  const left = element('span'), right = element('span')
  row.append(left, icon('arrow'), right)
  // Only mark complete changed path segments. A common filename stays legible.
  const a = before?.split('/') || [], b = after?.split('/') || []
  let top = '', tail = ''
  while (a.length && b.length && a[0] === b[0]) {
    top += a.shift() + '/'
    b.shift()
  }
  while (a.length && b.length && a.at(-1) === b.at(-1)) {
    tail = '/' + a.pop() + tail
    b.pop()
  }
  function paint(node, value, parts, cls) {
    if (!value) {
      node.append(element('span', 'No target', 'sub'))
    } else if (parts.length && top + tail) {
      node.append(top, element('mark', parts.join('/') + (tail ? '/' : ''), cls), tail.slice(1))
    } else {
      node.append(value)
    }
  }
  paint(left, before, a, 'removed')
  paint(right, after, b, 'added')
  return row
}

function renderDiff(diff) {
  const root = byId('diff')
  const heading = element('h3')
  const count = type => diff.filter(d => d.type === type).length
  const summary = ['moved', 'added', 'removed', 'at-risk', 'resolved']
    .filter(type => count(type))
    .map(type => `${plural(count(type), 'file')} ${type === 'at-risk' ? 'at risk' : type}`)
  heading.append(icon('route'), summary.join(' · ') || 'No path changes')
  root.replaceChildren(heading)
  for (const d of diff.slice(0, 60)) {
    const row = pair(d.from, d.to)
    row.title = `${d.artifact} · ${d.source} · ${d.type}`
    root.append(row)
  }
  if (diff.length > 60) root.append(element('p', 'First 60 changes shown. Export JSON for all changes.'))
}

function renderArchives(uploads) {
  const root = byId('archives')
  root.replaceChildren()
  for (const u of uploads) {
    const block = element('section')
    block.append(element('strong', `${u.name} · ${u.version}`))
    block.append(element('p', `${u.rootRule} · ${u.root}/ · ${plural(u.members.length, 'file')}`))
    if (u.status !== 'packed') block.append(element('strong', `No artifact · if-no-files-found is ${u.policy}`, 'warning'))
    for (const rule of u.unmatched) block.append(element('p', `No source matches ${rule}`))
    for (const item of u.omitted.slice(0, 30)) block.append(element('p', `Omitted ${item.source} (${item.reason})`))
    for (const member of u.members.slice(0, 30)) block.append(element('code', `${member.source} → ${member.entry}`))
    if (u.members.length > 30 || u.omitted.length > 30) block.append(element('p', 'Showing a sample. Export JSON for the full list.'))
    root.append(block)
  }
}

function renderChecks() {
  const root = byId('checks')
  root.replaceChildren()
  if (!report.current.check) return
  for (const [title, {check}] of [['YAML', report.current], ['Trial', report.trial]]) {
    root.append(element('p', `${title} · ${check.state}`, check.state))
    for (const hint of check.hints.slice(0, 6)) root.append(element('p', hint, 'mono'))
    if (check.hints.length > 6) root.append(element('p', 'More hints in JSON.'))
  }
}

function showError(message) {
  report = null
  byId('result').hidden = true
  byId('checks').replaceChildren()
  byId('error').hidden = false
  byId('error').textContent = message
  byId('inventory').textContent = 'Preview paused'
  byId('export').disabled = true
}

function render(inspectUploads) {
  const trial = {}
  const mode = byId('mode').value
  if (byId('ref').value) trial.ref = byId('ref').value
  if (byId('merge').value) trial.merge = byId('merge').value
  byId('value-label').hidden = !['name', 'pattern'].includes(mode)
  if (mode) trial[mode] = mode === 'all' ? true : byId('value').value
  try {
    report = preview(byId('steps').value, byId('files').value, trial, byId('expect').value.trim())
    byId('error').hidden = true
    byId('result').hidden = false
    byId('export').disabled = false
    const count = report.uploads.filter(u => u.status === 'packed').length
    byId('inventory').textContent = `${plural(report.files, 'source file')} · ${plural(count, 'artifact')} packed`
    renderSide('current', report.current)
    renderSide('trial', report.trial)
    renderDiff(report.diff)
    renderArchives(report.uploads)
    renderChecks()
    if (inspectUploads && report.uploads.some(u => u.status !== 'packed' || u.omitted.length || u.unmatched.length)) {
      byId('trace').open = true
    }
  } catch (error) {
    showError(error instanceof InputError ? error.message : 'Could not preview these inputs. Check the guide.')
  }
}

function selectDemo(key) {
  for (const btn of presets) {
    btn.setAttribute('aria-pressed', String(btn.dataset.demo === key))
    btn.hidden = btn.dataset.demo === 'custom' && !draft
  }
}

function loadDemo(key) {
  const data = key === 'custom' ? draft : {ref: 'v8', ...demos[key]}
  for (const id of fields) byId(id).value = data[id] || ''
  for (const id of ['steps', 'files']) {
    byId(id).scrollTop = byId(id).scrollLeft = 0
    highlight(id)
  }
  byId('trace').open = false
  selectDemo(key)
  render(true)
}

function update(id) {
  if (id === 'mode' && ['name', 'pattern'].includes(byId('mode').value)) {
    const config = report?.current.config
    const key = byId('mode').value
    byId('value').value = config?.[key] || (key === 'pattern' ? '*' : report?.uploads[0]?.name || '')
  }
  if (id === 'steps' || id === 'files') highlight(id)
  draft = Object.fromEntries(fields.map(key => [key, byId(key).value]))
  selectDemo('custom')
  render(id === 'steps' || id === 'files')
}

for (const ref of ['', ...Object.keys(versions.download)]) {
  const label = ref && ref !== versions.download[ref] ? `${ref} (${versions.download[ref]})` : ref || 'From YAML'
  byId('ref').add(new Option(label, ref))
}
for (const btn of presets) btn.addEventListener('click', () => loadDemo(btn.dataset.demo))
for (const id of fields) byId(id).addEventListener('input', () => update(id))
for (const id of ['steps', 'files']) {
  byId(id).addEventListener('scroll', () => syncScroll(id))
  const picker = byId('load-' + id)
  byId('open-' + id).addEventListener('click', () => picker.click())
  picker.addEventListener('change', async () => {
    const file = picker.files[0]
    picker.value = ''
    if (!file) return
    try {
      if (file.size > (id === 'steps' ? 256 * 1024 : 2 * 1024 * 1024)) throw new Error()
      byId(id).value = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer())
      update(id)
    } catch {
      showError('Choose a smaller UTF-8 text file. Your previous inputs are unchanged.')
    }
  })
}
byId('help').addEventListener('click', () => byId('guide').showModal())
byId('dismiss').addEventListener('click', () => byId('guide').close())
byId('export').addEventListener('click', () => {
  if (!report) return
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type: 'application/json'}))
  const link = element('a')
  link.download = 'artifact-paths.json'
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})
loadDemo('single')
