'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {preview, failed, tree, InputError} = require('../src/preview.js')

const sample = name => readFileSync(join(__dirname, '../examples', name), 'utf8')
const yaml = sample('steps.yml')
const files = sample('files.txt')
const destinations = side => side.entries.map(row => row.path)

// JSON is also valid YAML. Use objects here to isolate the layout rules from indentation.
function steps(uploadInputs, download = {}, version = 'v8', uploadVersion = 'v7') {
  const items = uploadInputs.map(inputs => ({uses: 'actions/upload-artifact@' + uploadVersion, with: inputs}))
  items.push({uses: 'actions/download-artifact@' + version, with: download})
  return JSON.stringify(items)
}

test('a single all-artifacts download changes its root at v5 (#426)', () => {
  const source = sample('all.yml')
  const refs = ['v4.2.1', 'v4.3.0', 'v4', 'v5', 'v5.0.0', 'v6', 'v6.0.0', 'v7', 'v7.0.0',
    'v8', 'v8.0.0', 'v8.0.1', 'v8.0.2']
  for (const ref of refs) {
    const {current, trial, diff} = preview(source, files, {ref})
    assert.deepEqual(destinations(current), ['out/kit-linux/LICENSE', 'out/kit-linux/bin/compass'])
    const v4 = ref.startsWith('v4')
    assert.deepEqual(destinations(trial), v4 ? destinations(current) : ['out/LICENSE', 'out/bin/compass'], ref)
    assert.equal(diff.length, v4 ? 0 : 2)
    assert.ok(diff.every(row => row.type === 'moved'))
  }
})

test('filtering happens before the count, name takes precedence and merge can force direct extraction', () => {
  const {current, trial} = preview(yaml, files, {ref: 'v8'})
  assert.deepEqual(current.matches, ['kit-linux'])
  assert.deepEqual(trial.skipped, ['kit-macos'])
  assert.equal(current.layout, 'folders')
  assert.equal(trial.layout, 'direct')
  assert.equal(preview(yaml, files, {merge: 'true'}).trial.layout, 'direct')
  const named = preview(yaml.replace('pattern: kit-l*', 'name: kit-macos\n      pattern: kit-l*'), files)
  assert.deepEqual(destinations(named.current), ['out/NOTICE', 'out/bin/compass'])
  assert.match(named.current.notes[0], /ignores pattern/)
  const replaced = preview(yaml.replace('pattern: kit-l*', 'name: kit-macos'), files, {pattern: 'kit-linu?'})
  assert.deepEqual(replaced.trial.matches, ['kit-linux'])
  assert.equal(replaced.trial.layout, 'folders')
})

test('multiple matches keep folders by default on old and new versions', () => {
  for (const ref of ['v4', 'v5', 'v8']) {
    const {trial} = preview(yaml, files, {ref, pattern: 'kit-*'})
    assert.equal(trial.layout, 'folders')
    assert.deepEqual(destinations(trial), ['out/kit-linux/LICENSE', 'out/kit-linux/bin/compass',
      'out/kit-macos/NOTICE', 'out/kit-macos/bin/compass'])
    assert.deepEqual(trial.conflicts, [])
  }
})

test('a merge reports every writer and never chooses a winner (#395)', () => {
  const report = preview(yaml, files, {ref: 'v8', all: true, merge: true}, 'out/bin/compass')
  const {trial} = report
  assert.equal(failed(report), true)
  assert.equal(trial.state, 'conflict')
  assert.equal(trial.check.state, 'unsafe')
  assert.deepEqual(trial.conflicts, [{
    type: 'same-path', at: 'out/bin/compass',
    sources: [
      {artifact: 'kit-linux', source: 'build/linux/bin/compass', path: 'out/bin/compass'},
      {artifact: 'kit-macos', source: 'build/macos/bin/compass', path: 'out/bin/compass'}
    ]
  }])
  assert.equal(tree(trial).find(line => line.name === 'compass').files.length, 2)
  assert.equal(trial.entries.filter(row => row.unsafe).length, 2)
})

test('case-only and file-vs-directory conflicts include both paths. Prefix lookalikes are safe', () => {
  const config = steps([{name: 'one', path: 'a'}, {name: 'two', path: 'b'}], {'merge-multiple': true})
  for (const [file, type] of [['foo/x', 'file-directory'], ['FOO', 'case'], ['FOO/x', 'case-file-directory']]) {
    const {current} = preview(config, 'a/foo\nb/' + file)
    assert.equal(current.conflicts[0].type, type)
    assert.equal(current.conflicts[0].sources.length, 2)
    assert.ok(current.entries.every(row => row.unsafe))
  }
  assert.equal(preview(config, 'a/foo\nb/foobar/x').current.state, 'ok')
})

test('zero pattern hits are empty, a missing name fails, and an expectation makes empty output actionable', () => {
  const noPattern = preview(yaml, files, {pattern: 'docs-*'})
  assert.equal(noPattern.trial.state, 'empty')
  assert.equal(failed(noPattern), false)
  assert.deepEqual(tree(noPattern.trial), [])
  const missingName = preview(yaml, files, {name: 'absent'})
  assert.equal(missingName.trial.state, 'missing-name')
  assert.equal(failed(missingName), true)
  assert.equal(failed(preview(yaml, files, {pattern: 'doc?'}, 'out/example')), true)
  assert.equal(preview(yaml, '').current.state, 'empty')
})

test('empty uploads honor warn, ignore and error before choosing the layout', () => {
  for (const policy of ['warn', 'ignore', 'error']) {
    const config = steps([{name: 'a', path: 'a'}, {name: 'b', path: 'b', 'if-no-files-found': policy}])
    const report = preview(config, 'a/file')
    const fatal = policy === 'error'
    assert.equal(report.uploads[1].status, fatal ? 'failed' : 'empty')
    assert.equal(report.current.state, fatal ? 'blocked' : 'ok')
    assert.deepEqual(destinations(report.current), fatal ? [] : ['file'])
    assert.equal(failed(report), fatal)
  }
})

test('single literal file, directory and wildcard have different roots even for one hit', () => {
  for (const [path, entry] of [
    ['a/b/readme', 'readme'], ['a/b/', 'readme'], ['a', 'b/readme'],
    ['a/*/readme', 'b/readme'], ['a/**/read?e', 'b/readme'], ['**', 'a/b/readme'],
    ['.', 'a/b/readme'], ['./a/*', 'b/readme'], ['a/b/**', 'readme']
  ]) {
    const report = preview(steps([{path}]), './a/b/readme')
    assert.equal(report.uploads[0].name, 'artifact')
    assert.deepEqual(destinations(report.current), [entry], path)
  }
  assert.equal(preview(steps([{path: 'a/b/'}]), 'a/b').current.state, 'empty')
  assert.equal(preview(steps([{path: 'foo.txt'}]), 'foo.txt').uploads[0].root, '.')
})

test('unmatched positive paths change the common root. Exclusions cannot widen it', () => {
  const result = preview(sample('roots.yml'), sample('site.txt'))
  const [upload] = result.uploads
  assert.equal(upload.root, 'site')
  assert.deepEqual(upload.unmatched, ['site/manual.pdf'])
  assert.deepEqual(destinations(result.current), ['published/pages/de/guide/start.html', 'published/pages/en/guide/start.html'])
  assert.deepEqual(upload.omitted.map(item => item.reason), ['!site/**/*.tmp', 'hidden file or directory'])
  const without = sample('roots.yml').replace('        site/manual.pdf', '')
  assert.equal(preview(without, sample('site.txt')).uploads[0].root, 'site/pages')
})

test('globstar handles zero or several directories. Later inclusions can restore excluded files', () => {
  const path = 'report/**/*.txt\n!report/**/old\nreport/old/keep.txt'
  const report = preview(steps([{path}]), 'report/x.txt\nreport/a/b/file.txt\nreport/old/a.txt\nreport/old/keep.txt')
  assert.deepEqual(destinations(report.current), ['a/b/file.txt', 'old/keep.txt', 'x.txt'])
  assert.equal(report.uploads[0].omitted[0].source, 'report/old/a.txt')
})

test('hidden upload paths and dot-prefixed artifact names have independent rules', () => {
  const hidden = 'build/.env\nbuild/.draft/x\nbuild/ok'
  for (const version of ['v4', 'v4.6.2', 'v5', 'v5.0.0', 'v6', 'v6.0.0', 'v7', 'v7.0.0', 'v7.0.1', 'v7.0.2']) {
    const plan = steps([{path: 'build'}], {}, 'v8', version)
    assert.deepEqual(destinations(preview(plan, hidden).current), ['ok'], version)
  }
  const config = steps([{name: '.docs', path: 'build/*', 'include-hidden-files': true}])
  assert.deepEqual(destinations(preview(config, hidden).current), ['.draft/x', '.env', 'ok'])
  assert.deepEqual(preview(config, hidden, {pattern: '*'}).trial.matches, [])
  assert.deepEqual(preview(config, hidden, {pattern: '.*'}).trial.matches, ['.docs'])
})

test('diagnostics distinguish moved, hidden, unselected and unknown files', () => {
  const report = preview(yaml, files, {ref: 'v8'}, 'out/kit-linux/bin/compass')
  assert.equal(report.current.check.state, 'found')
  assert.equal(report.trial.check.state, 'missing')
  assert.match(report.trial.check.hints.join('\n'), /out\/bin\/compass/)
  assert.match(report.trial.check.hints.join('\n'), /kit-macos.*not selected/)
  for (const [expected, reason] of [['.draft.html', /hidden/], ['style.css', /no upload path/], ['zzz', /supplied list/]]) {
    const {current} = preview(sample('roots.yml'), sample('site.txt'), null, expected)
    assert.match(current.check.hints[0], reason)
  }
})

test('CRLF, quoted names, literal Unicode and an unwrapped step list work', () => {
  const snippet = `- uses: actions/upload-artifact@v4
  with: {name: '2026', path: '分发 目录/*'}
- uses: actions/download-artifact@v8
  with: {name: '2026', path: ./out/, merge-multiple: "false"}`
  const result = preview('\uFEFF' + snippet.replaceAll('\n', '\r\n'), '分发 目录/图.png\r\n')
  assert.deepEqual(destinations(result.current), ['out/图.png'])
})

test('a composed destination can be checked even when it is longer than either input path', () => {
  const one = steps([{path: '.'}], {path: 'out'})
  const deep = 'd/'.repeat(63) + 'readme.txt'
  assert.equal(preview(one, deep, null, 'out/' + deep).current.check.state, 'found')
  assert.throws(() => preview(one, 'd/' + deep), /64 path segments/)

  const path = 'x/'.repeat(62) + 'y'.repeat(132) + '/' + 'z'.repeat(255)
  const name = 'A'.repeat(255)
  const snippet = steps([{path: '.', name}], {path}, 'v4')
  const expected = path + '/' + name + '/' + path
  assert.equal(expected.length, 1281)
  assert.equal(expected.split('/').length, 129)
  assert.equal(preview(snippet, path, null, expected).current.check.state, 'found')
  assert.throws(() => preview(snippet, path, null, 'a/' + expected), InputError)
})

test('ambiguous or executable input fails closed', () => {
  for (const bad of [
    yaml.replace('kit-linux', '${{ matrix.os }}'), yaml.replace('kit-linux', 'unknown/a'),
    yaml.replace('kit-linux', '&alias test'), yaml.replace('kit-linux', '!!str linux'),
    yaml.replace('kit-linux', '123'), yaml.replace('kit-linux', 'a\n      name: b'),
    yaml.replace('build/linux/', '>\n        foo\n        bar'), yaml + '\n---\nother: doc',
    yaml.replace('steps:', 'jobs:'), yaml.replace('uses:', 'run:'),
    yaml.replace('uses:', 'if: always()\n    uses:'), yaml.replace('kit-macos', 'KIT-LINUX'),
    yaml.replace('v4.2.1', 'v5.0.1'), yaml.replace('v4.2.1', 'main'),
    yaml.replace('upload-artifact@v4', 'upload-artifact@v4.2.1'),
    yaml.replace('pattern:', 'artifact-ids:'), yaml.replace('pattern:', 'github-token:'),
    steps([{path: 'x', archive: false}]), steps([{path: 'x', overwrite: true}]),
    steps([{path: 'x'}], {'skip-decompress': true}), steps([{path: 'x'}], {'merge-multiple': 'yes'}),
    steps([{path: 'x'}], {pattern: '!(linux)'}), steps([{path: 'x'}], {path: '../out'}),
    steps([{path: 'x'}], {'skip-decompress': false}, 'v5'),
    steps([{path: 'x'}], {pattern: ''}), steps([{path: 'x'}], {pattern: 'kit-{linux,macos}'}),
    steps([{path: '!foo'}]), steps([{path: '.hidden/inner'}]), steps([{path: './.'}]),
    steps([{path: 'x/**/'}]), steps([{path: 'x/[ab].txt'}])
  ]) assert.throws(() => preview(bad, files), InputError, bad)
  for (const path of ['../x', '/absolute', 'https://example.com', '~', 'C:\\work', 'a//b',
    'x\nx', 'a\na/b', 'dir/', 'x/./y', 'a\u0000b', 'a*', 'file\u001b[31m', 'build/linux/A\nbuild/linux/a']) {
    assert.throws(() => preview(yaml, path), InputError, path)
  }
  assert.throws(() => preview(yaml, files, {name: 'kit-linux', all: true}), /one trial selector/)
  assert.throws(() => preview(yaml, files, {ref: 'v9'}), /unverified/)
  assert.throws(() => preview(yaml, files, null, '/etc/passwd'), InputError)
})
