/**
* 回归：台词说话人归属（2026-12-10 试点实证）。
* 分镜描述写成「@角色名＋动作/状语＋地说：「…」」时，旧提取器紧贴「说」的捕获组
* 只拿到状语碎片（语气居高临下地/接着/淡淡地…）作 speaker → 按名匹配不到角色 →
* 声音档案未命中 → TTS 落 dryrun 静音兜底且 QC 照样放行（定嗓决断形同虚设）。
* 新行为两层：①提取器捕获不像人名时回退本镜头段第一个 @提及串；
* ②episode-tts 按本剧角色名册对 @提及串做前缀消歧，落库 speaker 为真名。
*/
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test} from 'node:test'
import { buildAlignedSubtitleCues, extractDialogueFromDescription} from '../src/services/subtitle.js'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'suisui-speaker-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
const { resolveSpeakerCharacter} = await import('../src/services/episode-tts.js')

test('状语式描述：提取器回退本镜头段第一个 @提及串（不再是状语碎片）', () => {
const d15 = '近景：@陈恺靠向椅背，转了转腕上的名牌表，语气居高临下地说：「我自己创业，公司三十多号人，年薪这个数。」他比了个手势，笑意自负。过肩近景：@林晚不接话，只端起咖啡淡淡喝了一口。'
const s15 = extractDialogueFromDescription(d15)
assert.equal(s15.length, 1)
assert.equal(s15[0].text, '我自己创业，公司三十多号人，年薪这个数。')
assert.ok(s15[0].speaker?.startsWith('陈恺'), `speaker 应以陈恺起头，实际 ${s15[0].speaker}`)

const d16 = '近景缓推：@林晚语速很慢地说：「这家店的拿铁，豆子是我上个月换的。」停顿一拍，接着说：「你坐的这片商场，去年是我签的收购。」'
const s16 = extractDialogueFromDescription(d16)
assert.equal(s16.length, 2)
assert.ok(s16.every(s => s.speaker?.startsWith('林晚')))

// 段内有第二个 @（对视对象）时仍取主语位的第一个 @提及
const d17 = '近景：@林晚看着@陈恺，尾音收得干净地说：「介绍人没告诉你吗？今天这局，是我借自家店随手赴的。」'
const s17 = extractDialogueFromDescription(d17)
assert.equal(s17.length, 1)
assert.ok(s17[0].speaker?.startsWith('林晚'), `speaker 应以林晚起头，实际 ${s17[0].speaker}`)

const d18 = '中景：@林晚起身把帆布包挎上肩，淡淡地说：「这杯我请，下一杯就不必了。」'
const s18 = extractDialogueFromDescription(d18)
assert.equal(s18.length, 1)
assert.ok(s18[0].speaker?.startsWith('林晚'))
})

test('干净格式行为不变：角色名说：「…」与旁白', () => {
assert.deepEqual(extractDialogueFromDescription('林晚说：「你好。」'), [
{ speaker: '林晚', text: '你好。'},
])
const withNarration = extractDialogueFromDescription('旁白：夜幕降临。')
assert.equal(withNarration.length, 1)
assert.equal(withNarration[0].speaker, undefined)
})

test('按句字幕对齐：每句落在所属分镜的时间窗内，不被无台词镜头吞掉偏移', () => {
  // 试点第 1 集实测形状：镜1(5s)无台词、镜2(7s)陈恺1句、镜3(8s)林晚2句、镜4(6s)1句、镜5(4s)1句
  const cues = buildAlignedSubtitleCues([
    { speaker: '陈恺', text: '我自己创业，公司三十多号人，年薪这个数。', durationSec: 4.676, startSec: 5 },
    { speaker: '林晚', text: '这家店的拿铁，豆子是我上个月换的。', durationSec: 3.056, startSec: 12 },
    { speaker: '林晚', text: '你坐的这片商场，去年是我签的收购。', durationSec: 3.239, startSec: 12 + 3.056 },
    { speaker: '林晚', text: '介绍人没告诉你吗？今天这局，是我借自家店随手赴的。', durationSec: 4.833, startSec: 20 },
    { speaker: '林晚', text: '这杯我请，下一杯就不必了。', durationSec: 2.56, startSec: 26 },
  ])
  assert.deepEqual(cues.map(c => [c.startSec, c.endSec]), [
    [5, 9.676], [12, 15.056], [15.056, 18.295], [20, 24.833], [26, 28.56],
  ])
  // 偏移缺省时保持旧累加口径（兜底兼容）
  const legacy = buildAlignedSubtitleCues([
    { text: '甲', durationSec: 2 }, { text: '乙', durationSec: 3 },
  ])
  assert.deepEqual(legacy.map(c => [c.startSec, c.endSec]), [[0, 2], [2, 5]])
})

test('消歧：@提及串按角色名册前缀命中真名，精确匹配优先', () => {
const chars = [{ id: 1, name: '林晚'}, { id: 2, name: '陈恺'}]
assert.equal(resolveSpeakerCharacter('陈恺靠向椅背', chars)?.name, '陈恺')
assert.equal(resolveSpeakerCharacter('林晚语速很慢地', chars)?.name, '林晚')
assert.equal(resolveSpeakerCharacter('林晚', chars)?.id, 1)
assert.equal(resolveSpeakerCharacter('路人甲', chars), null)
assert.equal(resolveSpeakerCharacter(undefined, chars), null)
// 最长前缀优先（同前缀多角色时不误命中短名）
const chars2 = [{ id: 1, name: '林晚'}, { id: 3, name: '林晚晴'}]
assert.equal(resolveSpeakerCharacter('林晚晴抬起头', chars2)?.name, '林晚晴')
})
