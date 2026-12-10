import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const studioCss = readFileSync(new URL('../app/assets/studio.css', import.meta.url), 'utf8')
const indexPage = readFileSync(new URL('../app/pages/index.vue', import.meta.url), 'utf8')
const defaultLayout = readFileSync(new URL('../app/layouts/default.vue', import.meta.url), 'utf8')
const baseSelect = readFileSync(new URL('../app/components/BaseSelect.vue', import.meta.url), 'utf8')
const dramaDetail = readFileSync(new URL('../app/views/drama/detail.vue', import.meta.url), 'utf8')
const episodeStudioCss = readFileSync(new URL('../app/assets/episode-studio.css', import.meta.url), 'utf8')

// 令牌值以现行设计系统为准（靛蓝体系：pill 999px、边框 #d8dde8、焦点环靛蓝）
test('global button system exposes complete button tokens and states', () => {
  assert.match(studioCss, /--button-height:\s*36px/)
  assert.match(studioCss, /--button-height-sm:\s*30px/)
  assert.match(studioCss, /--button-height-lg:\s*40px/)
  assert.match(studioCss, /--button-border:\s*#d8dde8/)
  assert.match(studioCss, /--button-focus:\s*rgba\(79, 70, 229, 0\.22\)/)
  assert.match(studioCss, /--radius-pill:\s*999px/)
  assert.match(studioCss, /\.btn\s*\{[\s\S]*?border-radius:\s*var\(--button-radius\)/)
  assert.match(studioCss, /\.btn:focus-visible\s*\{/)
  assert.match(studioCss, /\.btn-danger\s*\{/)
  assert.match(studioCss, /\.btn-danger:hover:not\(:disabled\)\s*\{/)
})

test('button-like controls share focus-visible and active hooks', () => {
  assert.match(indexPage, /\.gallery-card:focus-visible\s*\{/)
  assert.match(studioCss, /\.app-menu-item:focus-visible\s*\{/)
  assert.match(defaultLayout, /\.nav-link:focus-visible\s*\{/)
  assert.match(defaultLayout, /\.brand:focus-visible\s*\{/)
  assert.match(baseSelect, /\.base-select-trigger:focus-visible\s*\{/)
  // 下拉选项已统一为 .app-menu-item（BaseSelect / ModelSelect 共用），焦点环在 studio.css
  assert.match(baseSelect, /class="app-menu-item"/)
})

test('custom return buttons use the unified quiet circular surface', () => {
  assert.match(dramaDetail, /\.back-btn\s*\{[\s\S]*?border:\s*1px solid var\(--border\)/)
  assert.match(dramaDetail, /\.back-btn\s*\{[\s\S]*?background:\s*var\(--bg-1\)/)
  assert.match(dramaDetail, /\.back-btn:focus-visible\s*\{/)
  // 集工作台的返回按钮已抽到 StudioTopbar（.topbar-back），样式在 episode-studio.css
  assert.match(episodeStudioCss, /\.topbar-back\s*\{/)
  assert.match(episodeStudioCss, /\.topbar-back:focus-visible\s*\{/)
})
