import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendDir = path.resolve(__dirname, '..')
const repoRoot = path.resolve(backendDir, '..')

test('WO-11: backend/package.json test script runs all *.test.ts and *.test.mjs with zero excluded files', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(backendDir, 'package.json'), 'utf8'))
  assert.match(pkg.scripts.test, /tests\/\*\.test\.ts/)
  assert.match(pkg.scripts.test, /tests\/\*\.test\.mjs/)
})

test('WO-11: zero skipped tests (test.skip / skip: true) across backend/tests/', () => {
  const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.ts') || f.endsWith('.test.mjs'))
  const offenders: string[] = []
  for (const file of files) {
    if (file === 'wo11-regression-gate.test.ts') continue
    const content = fs.readFileSync(path.join(__dirname, file), 'utf8')
    if (/\b(?:test|it|describe)\.skip\s*\(/.test(content) || /\{\s*skip\s*:\s*true\s*\}/.test(content)) {
      offenders.push(file)
    }
  }
  assert.deepEqual(offenders, [], `Found skipped tests: ${offenders.join(', ')}`)
})

test('WO-11: GitHub Actions CI workflow enforces typecheck + full test suite on PRs', () => {
  const ci = fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')
  assert.match(ci, /pull_request:/)
  assert.match(ci, /npm run typecheck/)
  assert.match(ci, /npm test/)
})
