#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {preview, tree, selector, failed, InputError} = require('./src/preview.js')

const help = `artifact-paths — preview GitHub Actions artifact extraction offline

  node cli.js                                  Run the bundled v4.2.1 → v8 demo
  node cli.js STEPS.yml FILES.txt [options]    Preview a snippet and a file list

Supply 1–32 upload steps and one download step. List one relative file per
line. No file in the list will be read. The following options create a trial
alongside the download in the YAML, leaving uploads and inputs unchanged.

  --compare REF    Trial download version, e.g. v4.2.1, v5, v8 or v8.0.2
  --all            Trial with no selector
  --name NAME      Trial with an exact name
  --pattern GLOB   Trial with a name glob (quote it to protect * from the shell)
  --merge BOOL     Trial merge-multiple setting (true or false)

  --expect FILE    Require a safe file at this workspace-relative path
  --json           Emit the complete report, including member provenance
  --help, -h       Show this help

Exit 0 for a valid plan (including empty pattern matches), 1 for a conflict,
blocked upload, missing name or failed expectation on the final side, 2 for
invalid input. With no file arguments the sample is used.`

function options(argv) {
  const files = [], seen = new Set(), trial = {}
  let json = false, expect = ''
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (!key.startsWith('-')) {
      files.push(key)
      continue
    }
    if (seen.has(key)) throw new InputError('Each option can only appear once.')
    seen.add(key)
    if (key === '--json') json = true
    else if (key === '--all') trial.all = true
    else if (['--compare', '--name', '--pattern', '--merge', '--expect'].includes(key)) {
      const value = argv[++i]
      if (!value?.trim() || value.startsWith('--')) throw new InputError(`${key} needs a value.`)
      if (key === '--expect') expect = value
      else trial[key === '--compare' ? 'ref' : key.slice(2)] = value
    } else {
      throw new InputError('Unknown option. See node cli.js --help.')
    }
  }
  if (!files.length) {
    files.push(path.join(__dirname, 'examples', 'steps.yml'), path.join(__dirname, 'examples', 'files.txt'))
    if (!Object.keys(trial).length) trial.ref = 'v8'
  }
  if (files.length !== 2) throw new InputError('Supply STEPS.yml and FILES.txt together. See node cli.js --help.')
  return {files, trial: Object.keys(trial).length ? trial : null, expect, json}
}

function read(file, label, bytes) {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > bytes) throw new Error()
    return new TextDecoder('utf-8', {fatal: true}).decode(fs.readFileSync(file))
  } catch {
    throw new InputError(`${label} must be a readable UTF-8 regular file up to ${bytes / 1024} KiB. Check the path and encoding.`)
  }
}

function printSide(side, title) {
  const {config, check, matches} = side
  const version = config.ref === config.version ? config.version : `${config.ref} (${config.version})`
  console.log(`\n${title}  ${version}  ·  ${selector(config)}  ·  merge ${config.merge ? 'on' : 'off'}`)
  console.log(`  ${matches.length} matched${matches.length ? '  ' + matches.join(', ') : ''}`)
  console.log(`  ${side.reason}`)
  for (const note of side.notes) console.log(`  ! ${note}`)
  for (const line of tree(side)) {
    const mark = line.files.some(f => f.unsafe) ? '  [unsafe]' : ''
    console.log(`  ${line.indent}${line.branch}${line.name}${line.directory ? '/' : ''}${mark}`)
  }
  for (const conflict of side.conflicts) {
    console.log(`  ! ${conflict.type} conflict at ${conflict.at}`)
    for (const row of conflict.sources) console.log(`    ${row.artifact}  ${row.source} → ${row.path}`)
  }
  if (check) {
    console.log(`  ${check.state.toUpperCase()}  ${check.path}`)
    for (const hint of check.hints) console.log(`    ${hint}`)
  }
}

function print(report) {
  console.log(`artifact-paths  ·  ${report.files} input files  ·  upload roots`)
  for (const u of report.uploads) {
    const status = u.members.length ? `${u.members.length} packed` : `no files (${u.policy})`
    console.log(`  ${u.step}. ${u.name}  ${u.version}  ${u.root}/  ${status}  ·  ${u.rootRule}`)
    for (const rule of u.unmatched) console.log(`     no source matches ${rule}`)
    for (const item of u.omitted) console.log(`     omitted ${item.source} (${item.reason})`)
  }
  printSide(report.current, 'YAML ')
  if (!report.trial) return
  printSide(report.trial, 'TRIAL')
  console.log(`\n${report.diff.length ? 'Path changes' : 'No path changes'}`)
  for (const delta of report.diff) {
    console.log(`  ${delta.type}  ${delta.from || '∅'} → ${delta.to || '∅'}  [${delta.artifact}]`)
  }
}

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(help)
} else {
  try {
    const {files, trial, expect, json} = options(argv)
    const report = preview(read(files[0], 'Steps', 256 * 1024), read(files[1], 'Files', 2 * 1024 * 1024), trial, expect)
    if (json) console.log(JSON.stringify(report, null, 2))
    else print(report)
    process.exitCode = failed(report) ? 1 : 0
  } catch (error) {
    // Do not echo YAML, filesystem paths or parser excerpts into a CI log.
    const message = error instanceof InputError ? error.message : 'Preview failed. Check the input format and limits.'
    console.error(argv.includes('--json') ? JSON.stringify({error: message}) : `artifact-paths: ${message}`)
    process.exitCode = 2
  }
}
