'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {spawnSync} = require('node:child_process')
const {join} = require('node:path')

function cli(args, status) {
  const child = spawnSync(process.execPath, [join(__dirname, '../cli.js'), ...args],
    {cwd: join(__dirname, '../examples'), encoding: 'utf8', timeout: 5000})
  assert.equal(child.status, status, child.stderr || child.stdout)
  return child
}

test('zero-argument demo runs outside the repo root and shows the two paths', () => {
  const {stdout} = cli([], 0)
  assert.match(stdout, /v4\.2\.1/)
  assert.match(stdout, /v8\.0\.2/)
  assert.match(stdout, /out\/kit-linux\/bin\/compass → out\/bin\/compass/)
})

test('JSON reports trial status and sources, exit code follows the trial', () => {
  const args = ['all.yml', 'files.txt', '--compare', 'v5', '--json', '--expect']
  const ok = JSON.parse(cli([...args, 'out/bin/compass'], 0).stdout)
  assert.equal(ok.current.check.state, 'missing')
  assert.equal(ok.trial.check.state, 'found')
  const bad = JSON.parse(cli([...args, 'out/kit-linux/bin/compass'], 1).stdout)
  assert.equal(bad.trial.check.state, 'missing')
  const merged = JSON.parse(cli(['steps.yml', 'files.txt', '--all', '--merge', 'true', '--json'], 1).stdout)
  assert.equal(merged.trial.conflicts[0].sources.length, 2)
})

test('empty pattern, missing name and invalid inputs have distinct exit behavior', () => {
  assert.match(cli(['--pattern', 'nothing-*'], 0).stdout, /zero files/)
  assert.match(cli(['--name', 'nothing'], 1).stdout, /named download fails/)
  for (const args of [['--compare', 'v99'], ['--compare'], ['--all', '--name', 'kit-linux'],
    ['--merge', 'maybe'], ['--expect', 'foo', '--expect', 'bar'], ['--other'], ['missing.yml', 'files.txt']]) {
    const bad = cli(['--json', ...args], 2)
    assert.equal(bad.stdout, '')
    assert.ok(JSON.parse(bad.stderr).error)
    assert.ok(!bad.stderr.includes(__dirname))
  }
})
