'use strict'

;(function (inputs) {
  const {parse, filePath, requireInput} = inputs

  // A restricted wildcard matcher. Never compile user patterns as regular expressions.
  function matches(pattern, text) {
    let p = 0, i = 0, star = -1, retry = 0
    while (i < text.length) {
      if (pattern[p] === '?' || pattern[p] === text[i]) {
        p++
        i++
      } else if (pattern[p] === '*') {
        star = p++
        retry = i
      } else if (star !== -1) {
        p = star + 1
        i = ++retry
      } else {
        return false
      }
    }
    while (pattern[p] === '*') p++
    return p === pattern.length
  }

  // Matching a directory includes its descendants. Track all possible offsets
  // past ** without recursively retrying every possible partition of the path.
  function matchesFile(rule, parts) {
    const limit = parts.length - Number(rule.directory)
    let positions = [0]
    for (const token of rule.parts) {
      if (token === '**') {
        const start = positions[0]
        positions = []
        for (let i = start; i <= limit; i++) positions.push(i)
      } else {
        positions = positions.filter(i => i < limit && matches(token, parts[i])).map(i => i + 1)
      }
      if (!positions.length) return false
    }
    return true
  }

  function commonPrefix(paths) {
    const prefix = [...paths[0]]
    for (const parts of paths.slice(1)) {
      let i = 0
      while (i < prefix.length && prefix[i] === parts[i]) i++
      prefix.length = i
    }
    return prefix
  }

  function pack(config, files) {
    const {step, ref, version, name, rules, hidden, policy} = config
    const positive = rules.filter(r => !r.negative)
    const bases = positive.map(r => r.prefix)
    // Glob traversal starts at each actual search root. With a path *inside*
    // a hidden parent that parent might never be visited by the runner.
    if (!hidden) {
      requireInput(!bases.some(parts => parts.slice(0, -1).some(p => p.startsWith('.'))),
        `Upload step ${step} starts inside a hidden directory. Use a visible search root or explicitly set include-hidden-files.`)
    }
    const paths = [...new Set(bases.map(parts => parts.join('/') || '.'))]
    const root = commonPrefix(bases)
    const sources = []
    const omitted = []
    const hit = new Set()
    for (const source of files) {
      const parts = source.split('/')
      let included = false, excludedBy = ''
      for (const rule of rules) {
        if (!matchesFile(rule, parts)) continue
        if (rule.negative) {
          if (included) excludedBy = rule.raw
          included = false
        } else {
          hit.add(rule)
          included = true
        }
      }
      if (included && !hidden && parts.some(p => p.startsWith('.'))) {
        omitted.push({source, reason: 'hidden file or directory'})
      } else if (included) {
        sources.push(source)
      } else if (excludedBy) {
        omitted.push({source, reason: excludedBy})
      }
    }
    // Even absent positive paths participate in the common root. The special
    // case is a search rooted at the file itself, not any one-file glob.
    let rootRule = paths.length > 1 ? 'common search root' : 'search root'
    if (sources.length === 1 && sources[0] === root.join('/')) {
      root.pop()
      rootRule = 'parent of single file'
    }
    const members = sources.map(source => ({source, entry: source.split('/').slice(root.length).join('/')}))
    requireInput(new Set(members.map(m => m.entry.toLowerCase())).size === members.length,
      `Upload step ${step} contains paths that differ only in case. Rename one before predicting the archive.`)
    return {
      step, ref, version, name, policy, root: root.join('/') || '.', rootRule, searchPaths: paths,
      members, omitted, unmatched: positive.filter(r => !hit.has(r)).map(r => r.raw),
      status: members.length ? 'packed' : policy === 'error' ? 'failed' : 'empty'
    }
  }

  function selected(config, artifact) {
    const {name, pattern} = config
    if (name) return artifact === name
    if (!pattern) return true
    // Download patterns match one artifact name. Minimatch defaults to dot: false.
    if (artifact.startsWith('.') && !pattern.startsWith('.')) return false
    return matches(pattern, artifact)
  }

  function conflictsFor(entries) {
    const byPath = new Map()
    for (const row of entries) {
      const key = row.path.toLowerCase()
      if (!byPath.has(key)) byPath.set(key, [])
      byPath.get(key).push(row)
    }
    const conflicts = []
    function record(type, rows) {
      for (const row of rows) row.unsafe = true
      conflicts.push({type, at: rows[0].path, sources: rows.map(row => ({
        artifact: row.artifact, source: row.source, path: row.path
      }))})
    }
    const children = new Map()
    for (const [key, group] of byPath) {
      if (group.length > 1) {
        const same = new Set(group.map(row => row.path)).size
        record(same === group.length ? 'case' : 'same-path', group)
      }
      let i = key.lastIndexOf('/')
      while (i > 0) {
        const prefix = key.slice(0, i)
        if (byPath.has(prefix)) {
          if (!children.has(prefix)) children.set(prefix, [])
          children.get(prefix).push(...group)
          // The nearest file ancestor already links this subtree to any higher conflict.
          break
        }
        i = key.lastIndexOf('/', i - 1)
      }
    }
    for (const [parent, descendants] of children) {
      const parents = byPath.get(parent)
      const exact = parents.some(p => descendants.some(d => d.path.startsWith(p.path + '/')))
      record(exact ? 'file-directory' : 'case-file-directory', parents.concat(descendants))
    }
    return conflicts
  }

  const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0

  function unpack(config, uploads) {
    const {name, pattern, merge, version, path} = config
    const available = uploads.filter(u => u.status === 'packed')
    const chosen = available.filter(u => selected(config, u.name))
    const result = {
      config, state: 'ok', matches: [], skipped: [], layout: 'none', reason: '', notes: [],
      entries: [], conflicts: []
    }
    if (name && pattern) result.notes.push('name takes priority. The download action ignores pattern.')
    const failed = uploads.find(u => u.status === 'failed')
    if (failed) {
      result.state = 'blocked'
      result.reason = `${failed.name} has no files and if-no-files-found is error. Download blocked.`
      return result
    }
    result.matches = chosen.map(u => u.name)
    result.skipped = available.filter(u => !chosen.includes(u)).map(u => u.name)
    if (!chosen.length) {
      result.state = name ? 'missing-name' : 'empty'
      if (name) result.reason = `No artifact named ${name}. A named download fails.`
      else if (!available.length) result.reason = 'No upload produced an artifact. There is nothing to download.'
      else result.reason = `No artifact names match ${pattern}. A pattern can return zero files without failing.`
      return result
    }

    // download-artifact v4 only treats an explicit name as a single download.
    // v5+ also checks the count *after* applying the pattern.
    result.layout = 'direct'
    if (name) result.reason = 'An explicit name extracts directly into the destination.'
    else if (merge) result.reason = 'merge-multiple is true. Selected archives share one destination.'
    else if (chosen.length === 1 && !version.startsWith('v4.')) {
      result.reason = 'One match. This version omits the artifact folder even with merge off.'
    } else {
      result.layout = 'folders'
      result.reason = chosen.length === 1
        ? 'One match. This version keeps the artifact folder without an explicit name.'
        : `${chosen.length} matches with merge off. Each keeps its artifact folder.`
    }
    for (const u of chosen) {
      const prefix = [path === '.' ? '' : path, result.layout === 'folders' ? u.name : ''].filter(Boolean)
      for (const member of u.members) {
        result.entries.push({...member, artifact: u.name, path: [...prefix, member.entry].join('/'), unsafe: false})
      }
    }
    result.entries.sort(byPath)
    result.conflicts = conflictsFor(result.entries)
    if (result.conflicts.length) {
      result.state = 'conflict'
      result.notes.push('Files may collide during extraction. No winner is assumed. Keep separate folders or rename the files.')
    }
    return result
  }

  function changes(before, after) {
    // Identity is the artifact and its member, even if the destination is ambiguous.
    const index = report => new Map(report.entries.map(row => [row.artifact + '/' + row.entry, row]))
    const left = index(before), right = index(after)
    const diff = []
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(id), b = right.get(id)
      if (a?.path === b?.path && a?.unsafe === b?.unsafe) continue
      const type = !a ? 'added' : !b ? 'removed' : a.path !== b.path ? 'moved' : b.unsafe ? 'at-risk' : 'resolved'
      const {artifact, source} = a || b
      diff.push({type, artifact, source, from: a?.path ?? null, to: b?.path ?? null})
    }
    return diff
  }

  function checkPath(path, report, uploads, files) {
    const rows = report.entries.filter(row => row.path === path)
    if (rows.length) {
      const hints = rows.map(row => `${row.source} → ${row.artifact} [${row.entry}] → ${row.path}`)
      return {path, state: rows.some(row => row.unsafe) ? 'unsafe' : 'found', hints}
    }
    if (report.state === 'blocked') return {path, state: 'blocked', hints: [report.reason]}
    const leaf = path.split('/').pop()
    const hints = new Set()
    for (const row of report.entries) {
      if (row.path.split('/').pop() === leaf) hints.add(`${row.artifact} → ${row.path}${row.unsafe ? ' (unsafe)' : ''}`)
    }
    for (const upload of uploads) {
      if (report.skipped.includes(upload.name) && upload.members.some(m => m.entry.split('/').pop() === leaf)) {
        hints.add(`${upload.name} contains that filename but was not selected.`)
      }
      for (const item of upload.omitted) {
        if (item.source.split('/').pop() === leaf) hints.add(`${upload.name} omitted ${item.source} (${item.reason}).`)
      }
    }
    if (!hints.size) {
      const present = files.some(file => file.split('/').pop() === leaf)
      hints.add(present ? 'The filename exists in the list but matches no upload path.'
        : 'No file with that exact filename appears in the supplied list.')
    }
    return {path, state: 'missing', hints: [...hints]}
  }

  function preview(yaml, manifest, trial = null, expectation = '') {
    const {uploads: plans, files, original, changed} = parse(yaml, manifest, trial)
    let packedCount = 0
    const uploads = plans.map(plan => {
      const upload = pack(plan, files)
      packedCount += upload.members.length
      requireInput(packedCount <= 16384, 'Reduce this preview to at most 16,384 packed files across all uploads.')
      return upload
    })
    const current = unpack(original, uploads)
    const report = {files: files.length, uploads, current}
    if (changed) {
      report.trial = unpack(changed, uploads)
      report.diff = changes(current, report.trial)
    }
    if (expectation) {
      const path = filePath(expectation, 'Expected path', true)
      for (const side of [current, report.trial]) if (side) side.check = checkPath(path, side, uploads, files)
    }
    return report
  }

  function failed(report) {
    const final = report.trial || report.current
    return !['ok', 'empty'].includes(final.state) || Boolean(final.check && final.check.state !== 'found')
  }

  function tree(side, limit = Infinity) {
    if (!side.entries.length) return []
    const root = {name: side.config.path, children: new Map(), files: []}
    const start = root.name === '.' ? 0 : root.name.length + 1
    const lines = []
    for (const row of side.entries.slice(0, limit)) {
      let parent = root
      for (const name of row.path.slice(start).split('/')) {
        if (!parent.children.has(name)) parent.children.set(name, {name, children: new Map(), files: []})
        parent = parent.children.get(name)
      }
      parent.files.push(row)
    }
    function visit(node, indent, branch) {
      const directory = node.children.size > 0
      lines.push({indent, branch, directory, name: node.name, files: node.files})
      const kids = [...node.children.values()].sort((a, b) => Number(!a.children.size) - Number(!b.children.size))
      for (const [i, child] of kids.entries()) {
        visit(child, indent + (branch ? (branch === '└─ ' ? '   ' : '│  ') : ''), i === kids.length - 1 ? '└─ ' : '├─ ')
      }
    }
    visit(root, '', '')
    return lines
  }

  function selector(config) {
    if (config.name) return 'name ' + config.name
    if (config.pattern) return 'pattern ' + config.pattern
    return 'all artifacts'
  }

  const api = {preview, failed, tree, selector, versions: inputs.versions, InputError: inputs.InputError}
  if (typeof module === 'object') module.exports = api
  else globalThis.ArtifactPaths = api
})(typeof module === 'object' ? require('./inputs.js') : globalThis.ArtifactInputs)
