import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const zh = JSON.parse(read('app/locales/zh.json'))

test('project creation dialog only asks for title and visual style', () => {
  const page = read('app/pages/index.vue')

  // 对话框文案走 i18n，中文文案核对如下
  assert.equal(zh.index.createDialog.title, '新建项目')
  assert.match(zh.index.createDialog.styleLabel ?? zh.index.createDialog.style ?? '', /视觉风格/)
  assert.doesNotMatch(page, /total_episodes/)
  assert.doesNotMatch(page, /计划集数/)
  // 硬编码风格列表已移除，预设来自 API
  assert.doesNotMatch(page, /\['realistic', 'anime'/)
  assert.match(page, /stylePresetAPI/)
  assert.match(page, /stylePresetAPI\.list\(\)/)
  assert.match(page, /styleLabel\(d\.style\)/)
  // 风格下拉的选项由 API 预设映射而来（原「{n} 种视觉风格」计数文案已随启动台改版下线）
  assert.match(page, /const styleSelectOptions = computed\(\(\) => stylePresets\.value\.map\(p => \(\{ label: p\.name, value: p\.value \}\)\)\)/)
  assert.match(page, /<BaseSelect v-model="form\.style" :options="styleSelectOptions"/)
})

test('useApi exposes style preset endpoints', () => {
  const useApi = read('app/composables/useApi.ts')

  assert.match(useApi, /stylePresetAPI/)
  assert.match(useApi, /\/style-presets/)
  assert.match(useApi, /\?all=1/)
})

test('settings page manages style presets in a base tab', () => {
  const settings = read('app/pages/settings.vue')

  // 风格预设是基础页签之一（文案走 i18n）
  assert.equal(zh.settings.tabs.styles, '风格预设')
  assert.match(settings, /Palette/)
  assert.match(settings, /stylePresetAPI/)
  assert.match(settings, /\{ id: 'styles', label: t\('settings\.tabs\.styles'\), icon: Palette \}/)
  assert.match(settings, /startAddStyle/)
  assert.match(settings, /startEditStyle/)
  assert.match(settings, /toggleStyle/)
  assert.match(settings, /confirmDelStyle/)
  assert.match(settings, /styleToDelete/)
  assert.match(settings, /<ConfirmDialog/)
  assert.match(settings, /loadStylePresets/)
  // 页签已扁平化为 baseTabs（无高级开关），styles 恒在基础页签内
  assert.match(settings, /const baseTabs = computed/)
  assert.doesNotMatch(settings, /advancedTabs/)
  // 风格 key 编辑时不可修改
  assert.match(settings, /:disabled="!!styleEditId"/)
  // image_prompt_generator 默认提示词副本同步更新
  assert.doesNotMatch(settings, /必须包含 "consistent art style"/)
})
