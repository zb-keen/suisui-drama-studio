import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const studioCss = readFileSync(new URL('../app/assets/studio.css', import.meta.url), 'utf8')
const indexPage = readFileSync(new URL('../app/pages/index.vue', import.meta.url), 'utf8')
const defaultLayout = readFileSync(new URL('../app/layouts/default.vue', import.meta.url), 'utf8')
const episodeWorkbench = readFileSync(new URL('../app/views/drama/episode.vue', import.meta.url), 'utf8')
const episodeStudioCss = readFileSync(new URL('../app/assets/episode-studio.css', import.meta.url), 'utf8')
const dramaDetail = readFileSync(new URL('../app/views/drama/detail.vue', import.meta.url), 'utf8')
const settingsPage = readFileSync(new URL('../app/pages/settings.vue', import.meta.url), 'utf8')

function cssBlock(source, selector) {
  const start = source.indexOf(selector)
  assert.notEqual(start, -1, `missing selector ${selector}`)
  const open = source.indexOf('{', start)
  assert.notEqual(open, -1, `missing block for ${selector}`)

  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    if (source[i] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, i + 1)
    }
  }

  throw new Error(`unterminated block for ${selector}`)
}

// 材质令牌以现行设计系统为准（靛蓝体系 + 中性灰阶）
test('theme exposes an apple-inspired light material system', () => {
  assert.match(studioCss, /--surface-base:\s*#f3f4f8/)
  assert.match(studioCss, /--surface-raised:\s*#ffffff/)
  assert.match(studioCss, /--surface-muted:\s*#f4f5f9/)
  assert.match(studioCss, /--surface-outline:\s*#e4e7ef/)
  assert.match(studioCss, /--accent:\s*#4f46e5/)
})

test('project entry is redesigned as a poster card grid', () => {
  assert.match(indexPage, /class="project-grid"/)
  assert.match(indexPage, /class="gallery-card"/)
  assert.match(indexPage, /class="poster-img"/)
  assert.match(indexPage, /repeat\(auto-fill,\s*minmax\(270px,\s*1fr\)\)/)
  assert.match(indexPage, /box-shadow:\s*var\(--shadow-lift\)/)
})

test('global header uses the frosted glass material', () => {
  // 顶栏现为实色令牌面（--bg-0）+ 底边线，不再用毛玻璃
  assert.match(defaultLayout, /\.topbar\s*\{[\s\S]*?background:\s*var\(--bg-0\)/)
  assert.match(defaultLayout, /\.topbar\s*\{[\s\S]*?border-bottom:\s*1px solid var\(--border\)/)
})

test('workbench removes legacy light panels from the main production surface', () => {
  // 工作台样式已迁入 episode-studio.css，表面一律走 --bg-* 令牌
  assert.match(episodeStudioCss, /background:\s*var\(--bg-0\)/)
  assert.match(episodeStudioCss, /background:\s*var\(--bg-2\)/)
  assert.doesNotMatch(episodeWorkbench + episodeStudioCss, /rgba\(246,\s*248,\s*252,\s*0\.92\)/)
  assert.doesNotMatch(episodeWorkbench + episodeStudioCss, /rgba\(27,\s*41,\s*64,\s*0\.08\)/)
})

test('settings page removes the legacy quick setup recommendation cards', () => {
  // 上游的官方推荐卡体系已除；现行「百炼快捷配置」是自有卡（注释中的 Quick Setup 指它，不在此列）
  assert.doesNotMatch(settingsPage, /官方推荐配置/)
  assert.doesNotMatch(settingsPage, /officialPresetCards/)
  assert.doesNotMatch(settingsPage, /\.preset-card\s*\{/)
  assert.doesNotMatch(settingsPage, /background:\s*rgba\(255,255,255,0\.82\)/)
  assert.doesNotMatch(settingsPage, /background:\s*rgba\(244,248,255,0\.72\)/)
  assert.doesNotMatch(settingsPage, /background:\s*rgba\(255,255,255,0\.72\)/)
})

test('project episode dialog follows the light brand system', () => {
  assert.doesNotMatch(dramaDetail, /rgba\(122,167,255/)
  assert.doesNotMatch(dramaDetail, /rgba\(76,125,255/)
  assert.doesNotMatch(dramaDetail, /rgba\(242,247,255,0\.92\)/)
  assert.doesNotMatch(dramaDetail, /rgba\(244,248,255,0\.96\)/)
})

test('workbench active navigation uses quiet system-blue accents', () => {
  const pipeActive = cssBlock(episodeStudioCss, '.pipe-item.active {')
  const iconActive = cssBlock(episodeStudioCss, '.pipe-icon.icon-active')

  assert.match(pipeActive, /background:\s*var\(--bg-0\)/)
  assert.match(pipeActive, /color:\s*var\(--text-0\)/)
  assert.doesNotMatch(pipeActive, /inset 3px 0 0 var\(--accent\)/)
  // 激活标记 = 左侧 accent 竖条 + 图标靛蓝渐变面
  assert.match(episodeStudioCss, /\.pipe-item\.active::before\s*\{[\s\S]*?background:\s*var\(--accent\)/)
  assert.match(iconActive, /background:\s*linear-gradient\(135deg,\s*#5b52f5/)
})

test('workbench completed navigation uses quiet success states', () => {
  const doneIcon = cssBlock(episodeStudioCss, '.pipe-icon.icon-done')
  const okDot = cssBlock(episodeStudioCss, '.dot.ok')

  assert.doesNotMatch(episodeStudioCss, /#9fcaa7/)
  assert.match(doneIcon, /background:\s*var\(--success-bg\)/)
  assert.match(doneIcon, /color:\s*var\(--tag-success-text\)/)
  assert.match(okDot, /background:\s*var\(--success\)/)
})
