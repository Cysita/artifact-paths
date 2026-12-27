'use strict'

// One parser for both file:// and Node. The only imported code is the pinned YAML reader.
;(function (yaml) {
  const versions = {
    upload: {
      v4: 'v4.6.2', v5: 'v5.0.0', v6: 'v6.0.0', v7: 'v7.0.2',
      'v7.0.0': 'v7.0.0', 'v7.0.1': 'v7.0.1'
    },
    download: {
      v4: 'v4.3.0', v5: 'v5.0.0', v6: 'v6.0.0', v7: 'v7.0.0', v8: 'v8.0.2',
      'v4.2.1': 'v4.2.1', 'v8.0.0': 'v8.0.0', 'v8.0.1': 'v8.0.1'
    }
  }
  for (const table of Object.values(versions)) {
    for (const pin of Object.values(table)) table[pin] = pin
  }

  class InputError extends Error {}
  function requireInput(ok, message) {
    if (!ok) throw new InputError(message)
  }

  function fields(object, allowed, label) {
    requireInput(object && typeof object === 'object' && !Array.isArray(object),
      `${label} must be a YAML mapping.`)
    for (const key of Object.keys(object)) {
      const safeKey = /^[a-zA-Z][\w-]{0,39}$/.test(key) ? ` "${key}"` : ''
      requireInput(allowed.includes(key), `${label} has an unsupported key${safeKey}.`)
    }
  }

  function parseYaml(source) {
    requireInput(source.length <= 65536, 'Keep the YAML snippet under 64 Ki characters.')
    source = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    requireInput(!source.includes('${{'), 'Replace GitHub expressions with literal values before previewing.')
    requireInput(!/[\0\r]/.test(source), 'Use UTF-8 text with LF or CRLF line endings.')
    try {
      const events = yaml.parseEvents(source, {maxDepth: 10})
      for (const e of events) {
        requireInput(e.type !== yaml.EVENT_ALIAS && !(e.anchorStart >= 0 || e.tagStart >= 0 || e.directives?.length),
          'Use plain YAML without anchors, aliases, tags or directives.')
        if (e.type === yaml.EVENT_SCALAR && e.style !== yaml.SCALAR_STYLE_LITERAL_BLOCK) {
          requireInput(e.style !== yaml.SCALAR_STYLE_FOLDED_BLOCK &&
            !source.slice(e.valueStart, e.valueEnd).includes('\n'),
          'Use | for multiple paths. Folded or wrapped values can combine different paths.')
        }
      }
      const docs = yaml.constructFromEvents(events, {source, schema: yaml.CORE_SCHEMA, maxAliases: 0})
      requireInput(docs.length === 1, 'Provide one YAML document containing the artifact steps.')
      const doc = docs[0]
      if (Array.isArray(doc)) return doc
      fields(doc, ['steps'], 'Snippet (paste only the steps list)')
      return doc.steps
    } catch (error) {
      if (error instanceof InputError) throw error
      const at = error.mark ? ` at line ${error.mark.line + 1}, column ${error.mark.column + 1}` : ''
      const hint = error.reason === 'duplicated mapping key' ? 'Duplicate key.' : 'Check indentation and quote leading * or !.'
      throw new InputError(`Invalid YAML${at}. ${hint}`)
    }
  }

  function literal(value, label) {
    requireInput(typeof value === 'string' && value.trim() && !value.includes('${{'),
      `${label} needs a nonempty literal string. Quote numeric or boolean-looking text.`)
    return value.trim()
  }

  function flag(value, label) {
    if (value === undefined) return false
    requireInput([true, false, 'true', 'True', 'TRUE', 'false', 'False', 'FALSE'].includes(value),
      `${label} must be true or false.`)
    return String(value).toLowerCase() === 'true'
  }

  function segment(part, globs, label) {
    const safe = globs ? /^[\p{L}\p{N}\p{M}._@+ *?-]+$/u : /^[\p{L}\p{N}\p{M}._@+ -]+$/u
    requireInput(part && part !== '.' && part !== '..' && part === part.trim() &&
      part.length <= 255 && safe.test(part) && !/[\ud800-\udfff]/.test(part) &&
      (!part.includes('**') || part === '**'),
    `${label} contains an unsupported path or pattern. Use simple relative names${globs ? ', * or ? within a name, or ** as a whole segment' : ''}.`)
    return part
  }

  function pathParts(raw, label, {file = false, globs = false, destination = false} = {}) {
    let value = literal(raw, label)
    // A downloaded file can combine a 512-unit destination, a 255-unit
    // artifact name and a 512-unit member path, separated by two slashes.
    const maxParts = destination ? 129 : 64
    requireInput(value.length <= (destination ? 1281 : 512) && !value.startsWith('/') && !value.includes('//') &&
      (!file || !value.endsWith('/')), `${label} needs a workspace-relative ${file ? 'file' : 'path'} with / separators.`)
    if (!file && ['.', './'].includes(value)) return []
    value = value.replace(/^\.\//, '').replace(/\/$/, '')
    const parts = value.split('/')
    requireInput(parts.length <= maxParts, `${label} exceeds ${maxParts} path segments.`)
    return parts.map(part => segment(part, globs, label))
  }

  function filePath(raw, label, destination = false) {
    return pathParts(raw, label, {file: true, destination}).join('/')
  }

  function readFiles(text) {
    requireInput(text.length <= 524288, 'Keep the file list under 512 Ki characters.')
    const files = new Set()
    for (const [i, line] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
      if (!line.trim()) continue
      const label = `Files line ${i + 1}`
      requireInput(line === line.trim(), `${label} has leading or trailing space.`)
      const path = filePath(line, label)
      requireInput(!files.has(path), `${label} duplicates an earlier file.`)
      files.add(path)
    }
    requireInput(files.size <= 4096, 'Keep the file list to 4,096 names or fewer.')
    for (const file of files) {
      let at = file.indexOf('/')
      while (at !== -1) {
        requireInput(!files.has(file.slice(0, at)), 'The file list uses one path as both a file and a directory.')
        at = file.indexOf('/', at + 1)
      }
    }
    return [...files].sort()
  }

  function rules(value, label) {
    const result = []
    for (const line of literal(value, label).split('\n')) {
      const raw = line.trim()
      if (!raw || raw.startsWith('#')) continue
      const negative = raw.startsWith('!')
      const body = negative ? raw.slice(1).trim() : raw
      const parts = pathParts(body, label, {globs: true})
      const wildcard = parts.findIndex(p => /[*?]/.test(p))
      const prefix = wildcard < 0 ? parts : parts.slice(0, wildcard)
      requireInput(!body.endsWith('**/'), `${label} ends with **/. Use ** to include descendant files.`)
      result.push({raw, negative, parts, prefix, directory: body.endsWith('/')})
    }
    requireInput(result.some(r => !r.negative), `${label} needs an inclusion path.`)
    return result
  }

  function resolveVersion(kind, ref, label) {
    requireInput(Object.hasOwn(versions[kind], ref),
      `${label} has an unverified ${kind}-artifact version. Supported refs: ${Object.keys(versions[kind]).join(', ')}.`)
    return versions[kind][ref]
  }

  function upload(withInputs, ref, step) {
    const label = `Upload step ${step}`
    fields(withInputs, ['name', 'path', 'include-hidden-files', 'if-no-files-found', 'overwrite',
      'compression-level', 'retention-days', 'archive'], label)
    const version = resolveVersion('upload', ref, label)
    const name = withInputs.name === undefined ? 'artifact' :
      segment(literal(withInputs.name, `${label} name`), false, `${label} name`)
    const policy = withInputs['if-no-files-found'] ?? 'warn'
    requireInput(withInputs['if-no-files-found'] !== null && ['ignore', 'warn', 'error'].includes(policy),
      `${label} needs if-no-files-found: warn, ignore or error.`)
    requireInput(!flag(withInputs.overwrite, `${label} overwrite`), `${label} uses overwrite. Model just the final upload for each name.`)
    if ('archive' in withInputs) {
      requireInput(version.startsWith('v7.') && flag(withInputs.archive, 'archive'),
        `${label} supports only zipped uploads. The archive input requires v7.`)
    }
    for (const [key, max] of [['compression-level', 9], ['retention-days', 90]]) {
      const v = withInputs[key]
      if (v !== undefined) {
        requireInput(['string', 'number'].includes(typeof v) && /^\d+$/.test(v) && Number(v) <= max,
          `${label} expects ${key} between 0 and ${max}.`)
      }
    }
    return {step, ref, version, name, policy, rules: rules(withInputs.path, `${label} path`),
      hidden: flag(withInputs['include-hidden-files'], `${label} include-hidden-files`)}
  }

  // A trial replaces the entire selector. Do not silently mix a trial pattern with a YAML name.
  function download(inputs, ref, step) {
    const label = `Download step ${step}`
    fields(inputs, ['name', 'pattern', 'merge-multiple', 'path', 'skip-decompress', 'digest-mismatch'], label)
    const version = resolveVersion('download', ref, label)
    if ('skip-decompress' in inputs || 'digest-mismatch' in inputs) {
      requireInput(version.startsWith('v8.'), 'skip-decompress and digest-mismatch require download-artifact v8.')
      requireInput(!flag(inputs['skip-decompress'], 'skip-decompress'), 'Only extracted ZIP downloads are supported.')
      requireInput(!('digest-mismatch' in inputs) || ['ignore', 'info', 'warn', 'error'].includes(inputs['digest-mismatch']),
        'Unsupported digest-mismatch setting.')
    }
    const name = inputs.name === undefined ? '' : segment(literal(inputs.name, 'Download name'), false, 'Download name')
    const pattern = inputs.pattern === undefined ? '' : segment(literal(inputs.pattern, 'Download pattern'), true, 'Download pattern')
    const path = inputs.path === undefined ? '.' : pathParts(inputs.path, 'Download path').join('/') || '.'
    return {step, ref, version, name, pattern, path, merge: flag(inputs['merge-multiple'], 'merge-multiple')}
  }

  function parse(stepsText, filesText, trial = null) {
    const steps = parseYaml(stepsText)
    requireInput(Array.isArray(steps) && steps.length >= 2 && steps.length <= 33,
      'Paste 1–32 upload steps followed by one download step.')
    const uploads = []
    const names = new Set()
    let original, changed
    for (const [i, step] of steps.entries()) {
      const label = `Step ${i + 1}`
      fields(step, ['uses', 'name', 'id', 'with'], label)
      for (const key of ['name', 'id']) if (key in step) literal(step[key], `${label} ${key}`)
      const last = i === steps.length - 1
      const kind = last ? 'download' : 'upload'
      const prefix = `actions/${kind}-artifact@`
      requireInput(typeof step.uses === 'string' && step.uses.startsWith(prefix),
        `${label} must use ${prefix}<version>. Paste only uploads and one final download.`)
      const ref = step.uses.slice(prefix.length)
      const inputs = step.with === undefined ? {} : step.with
      if (!last) {
        const config = upload(inputs, ref, i + 1)
        requireInput(!names.has(config.name.toLowerCase()),
          `${label} repeats an artifact name (including case variants). Use distinct names.`)
        names.add(config.name.toLowerCase())
        uploads.push(config)
      } else {
        original = download(inputs, ref, i + 1)
        if (trial) {
          fields(trial, ['ref', 'merge', 'name', 'pattern', 'all'], 'Trial')
          const candidate = {...inputs}
          const keys = ['name', 'pattern', 'all'].filter(key => Object.hasOwn(trial, key))
          requireInput(keys.length <= 1, 'Choose one trial selector: name, pattern or all.')
          if (keys.length) {
            delete candidate.name
            delete candidate.pattern
            if (keys[0] !== 'all') candidate[keys[0]] = trial[keys[0]]
          }
          if (trial.merge !== undefined) candidate['merge-multiple'] = trial.merge
          changed = download(candidate, trial.ref ?? ref, i + 1)
        }
      }
    }
    const files = readFiles(filesText)
    const count = uploads.reduce((n, u) => n + u.rules.length, 0)
    requireInput(count <= 128 && count * files.length <= 131072,
      'Reduce the number of paths or files in this preview (128 rules, 131,072 rule × file pairs).')
    return {uploads, files, original, changed}
  }

  const api = {parse, filePath, requireInput, InputError, versions}
  if (typeof module === 'object') module.exports = api
  else globalThis.ArtifactInputs = api
})(typeof module === 'object' ? require('../vendor/js-yaml.umd.min.js') : globalThis.jsyaml)
