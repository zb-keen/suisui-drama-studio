import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const zh = JSON.parse(read('app/locales/zh.json'))

test('episode card exposes a delete action', () => {
  const page = read('app/views/drama/detail.vue')
  const useApi = read('app/composables/useApi.ts')

  assert.match(useApi, /episodeAPI = \{[\s\S]*?del: \(id: number\) => api\.del\(`\/episodes\/\$\{id\}`\)/)
  assert.match(page, /class="btn btn-icon btn-sm ep-delete"/)
  assert.match(page, /@click="episodeToDelete = ep"/)
  assert.match(page, /<ConfirmDialog/)
  // 删除确认文案走 i18n，中文文案仍含「确定删除「」
  assert.match(zh.detail.epDelete.message, /确定删除「/)
  assert.match(page, /await episodeAPI\.del\(ep\.id\)/)
  // 不使用浏览器原生确认弹窗
  assert.doesNotMatch(page, /[^D]confirm\(/)
})

test('drama detail header links to the asset library page', () => {
  const page = read('app/views/drama/detail.vue')

  // 素材库已并入详情页 Tab（不再是独立页面）：页签按钮 + 切 Tab 逻辑
  assert.match(page, /activeTab === 'assets'/)
  assert.match(page, /@click="switchToAssets"/)
  assert.match(page, /function switchToAssets\(\) \{\s*activeTab\.value = 'assets'/)
  assert.equal(zh.detail.tabs.assets, '素材库')
})

test('episode status is manually marked, not derived from script content', () => {
  const page = read('app/views/drama/detail.vue')

  // 手动状态：选项（i18n 标签）+ 下拉标记 + 持久化到 episodes.status
  assert.match(page, /const epStatusOptions = computed\(\(\) => \(\[/)
  assert.match(page, /value: 'draft'/)
  assert.match(page, /value: 'active'/)
  assert.match(page, /value: 'completed'/)
  assert.match(page, /function epStatus\(ep\) \{ return ep\.status \|\| 'draft' \}/)
  assert.match(page, /function setEpisodeStatus/)
  assert.match(page, /episodeAPI\.update\(ep\.id, \{ status \}\)/)
  assert.match(page, /epStatusMenuId/)
  // 自动推算已移除
  assert.doesNotMatch(page, /hasScript/)
  assert.doesNotMatch(page, /已完成剧本/)
  assert.doesNotMatch(page, /待编写/)
})

test('asset library page lists character and scene images', () => {
  const page = read('app/views/drama/detail.vue')

  // 数据源：项目详情里的 characters / scenes / props 三张资产表（生图写回 imageUrl）
  assert.match(page, /const materials = computed\(\(\) =>/)
  assert.match(page, /d\.characters \|\| \[\]/)
  assert.match(page, /d\.scenes \|\| \[\]/)
  assert.match(page, /d\.props \|\| \[\]/)
  assert.match(page, /kindKey: 'character'/)
  assert.match(page, /kindKey: 'scene'/)
  // 全部 / 角色 / 场景 / 道具 筛选
  assert.match(page, /\{ label: t\('index\.status\.all'\), value: 'all' \}/)
  assert.match(page, /\{ label: t\('common\.role'\), value: 'character' \}/)
  assert.match(page, /\{ label: t\('common\.scene'\), value: 'scene' \}/)
  assert.match(page, /\{ label: t\('common\.prop'\), value: 'prop' \}/)
  assert.match(page, /visibleAssets/)
  assert.match(page, /assetGroups/)
  // 网格 + 预览
  assert.match(page, /\['card', 'asset-card'/)
  assert.match(page, /openAssetViewer\(m\)/)
  assert.match(page, /viewer-overlay/)
  // 空态引导（i18n 文案）
  assert.equal(zh.detail.assets.emptyTitle, '还没有任何素材')
  assert.match(zh.detail.assets.emptyDesc, /会自动收录到这里/)
})
