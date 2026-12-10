import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const page = readFileSync(new URL('../app/pages/index.vue', import.meta.url), 'utf8')
const studioCss = readFileSync(new URL('../app/assets/studio.css', import.meta.url), 'utf8')
const zh = JSON.parse(readFileSync(new URL('../app/locales/zh.json', import.meta.url), 'utf8'))

test('project list opens project detail before choosing an episode', () => {
  // 页面标题与文案走 i18n，中文文案核对如下
  assert.equal(zh.index.hero.title, '项目启动台')
  assert.match(page, /openDrama/)
  assert.equal(zh.index.openProject, '打开项目')
  // 卡片点击直达详情页（先选项目、再选集），路径在 openDrama 内联
  assert.match(page, /function openDrama\(d\) \{\s*[\s\S]*?navigateTo\(`\/drama\/\$\{d\.id\}`\)/)
  assert.doesNotMatch(page, /openWorkbench/)
})

test('project status is manually marked, not derived from content', () => {
  // 手动状态：选项（i18n 标签）+ 下拉标记 + 持久化到 dramas.status
  assert.match(page, /const statusOptions = computed\(\(\) => \(\[/)
  assert.equal(zh.index.status.draft, '待开始')
  assert.equal(zh.index.status.active, '进行中')
  assert.equal(zh.index.status.completed, '已完成')
  assert.match(page, /value: 'draft'/)
  assert.match(page, /value: 'active'/)
  assert.match(page, /value: 'completed'/)
  assert.match(page, /function currentStatus\(d\) \{ return d\.status \|\| 'draft' \}/)
  assert.match(page, /function setDramaStatus/)
  assert.match(page, /dramaAPI\.update\(d\.id, \{ status \}\)/)
  assert.match(page, /statusMenuId/)
  // 筛选与统计基于手动状态
  assert.match(page, /currentStatus\(d\) === statusFilter\.value/)
  assert.match(page, /currentStatus\(d\) === 'active'/)
  // 自动推算已移除：无进度条、无 episodes.length 状态派生
  assert.doesNotMatch(page, /getProgress/)
  assert.doesNotMatch(page, /d\.episodes\?\.length \? '进行中' : '待开始'/)
})

test('project launcher keeps controls simple', () => {
  // 搜索与新建是启动台仅有的两个主控件（文案走 i18n）
  assert.equal(zh.index.searchPlaceholder, '搜索项目')
  assert.equal(zh.index.create, '新建项目')
  assert.match(page, /t\('index\.searchPlaceholder'\)/)
  assert.match(page, /t\('index\.create'\)/)
  assert.doesNotMatch(page, /剧集列表/)
  assert.doesNotMatch(page, /制作队列/)
  assert.doesNotMatch(page, /最近活动/)
})

test('create dialog fixes aspect ratio at project creation', () => {
  assert.equal(zh.index.createDialog.aspectRatio, '画面比例')
  assert.match(page, /form\.aspect_ratio/)
  assert.match(page, /aspectRatioOptions/)
  assert.match(page, /aspect_ratio: '16:9'/)
  assert.match(zh.index.createDialog.aspectRatioHint, /创建后固定/)
  assert.equal(zh.index.ratio.landscape, '16:9 · 横屏')
  assert.equal(zh.index.ratio.portrait, '9:16 · 竖屏')
  assert.equal(zh.index.ratio.square, '1:1 · 方形')
  assert.doesNotMatch(page, /计划集数/)
})

// 动作色令牌以现行设计系统为准（靛蓝主色 + 红危险色）
test('global buttons use the apple-inspired action palette', () => {
  assert.match(studioCss, /--action-primary:\s*#4f46e5/)
  assert.match(studioCss, /--action-danger:\s*#ef4444/)
  assert.match(studioCss, /\.btn-primary\s*\{/)
})
