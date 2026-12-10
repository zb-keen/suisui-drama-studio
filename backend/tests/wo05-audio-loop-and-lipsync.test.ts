import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-wo05-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { eq } = await import('drizzle-orm')
const { now } = await import('../src/utils/response.ts')
const { PIPELINE_STAGES } = await import('../src/services/pipeline.ts')
const { synthesizeEpisodeAudio, deriveDurationFromTts } = await import('../src/services/episode-tts.ts')
const { buildAudioMixFilterGraph, LOUDNORM_FILTER } = await import('../src/services/ffmpeg-merge.ts')
const { evaluateLipsyncPolicy } = await import('../src/services/preflight.ts')

test('WO-05: generateAudio defaults to 0 (off) and tts stage runs before video stage', () => {
  const genSrc = fs.readFileSync(
    path.join(path.dirname(new URL(import.meta.url).pathname), '../src/services/generation.ts'),
    'utf8',
  )
  assert.match(genSrc, /generateAudio:\s*params\.generateAudio === true \? 1 : 0/)

  const ttsIdx = PIPELINE_STAGES.indexOf('tts')
  const videoIdx = PIPELINE_STAGES.indexOf('video')
  assert.ok(ttsIdx >= 0 && videoIdx >= 0 && ttsIdx < videoIdx, 'tts must execute before video')
})

test('WO-05: TTS synthesis updates storyboard duration from actual speech duration', async () => {
  assert.equal(deriveDurationFromTts(3.2), 4)
  assert.equal(deriveDurationFromTts(0.4), 2)

  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '声音闭环剧', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts,
  }).returning()
  const [sb] = await db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 1,
    description: '林晚说：「这份合同你从头到尾都没仔细看过吧，第三页的违约条款写得清清楚楚。」',
    duration: 1, createdAt: ts, updatedAt: ts,
  }).returning()

  await synthesizeEpisodeAudio(ep.id, 'dryrun')
  const [updated] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id))
  assert.ok((updated.duration ?? 0) >= 2, `duration should be updated from TTS, got ${updated.duration}`)
})

test('WO-05: buildAudioMixFilterGraph strips native video audio, mixes TTS tracks with adelay, and applies loudnorm', () => {
  const probes = [
    { filePath: '/tmp/a.mp4', width: 720, height: 1280, pixFmt: 'yuv420p', hasAudio: true, durationSec: 4 },
    { filePath: '/tmp/b.mp4', width: 720, height: 1280, pixFmt: 'yuv420p', hasAudio: true, durationSec: 5 },
  ]
  const tracks = [
    { storyboardId: 1, lineIndex: 0, audioPath: 'static/audio/l1.wav', startSec: 0, durationSec: 2.5 },
    { storyboardId: 2, lineIndex: 0, audioPath: 'static/audio/l2.wav', startSec: 4.0, durationSec: 3.1 },
  ]
  const plan = buildAudioMixFilterGraph(probes, tracks, probes.length)
  assert.equal(plan.strippedNativeAudio, true)
  assert.equal(plan.audioInputPaths.length, 2)
  const joined = plan.filterParts.join(';')
  assert.match(joined, /\[2:a\].*adelay=0\|0/)
  assert.match(joined, /\[3:a\].*adelay=4000\|4000/)
  assert.match(joined, /amix=inputs=3/)
  assert.ok(joined.includes(LOUDNORM_FILTER))
  // Must NOT reference native video clip audio streams [0:a] or [1:a]
  assert.doesNotMatch(joined, /\[0:a\]|\[1:a\]/)
})

test('WO-05: realistic frontal close-up speaking shot is blocked unless shot_type_avoidance or lipsync_driven', () => {
  // Blocked: realistic + frontal close-up + dialogue
  const blocked = evaluateLipsyncPolicy({
    style: '电影写实',
    shotType: '特写',
    description: '正面特写，林晚说：「你到底是谁？」',
    videoPrompt: '林晚正面特写开口说话',
  })
  assert.equal(blocked.passed, false)

  // Allowed via shot_type_avoidance (over-the-shoulder / back view)
  const avoided = evaluateLipsyncPolicy({
    style: '电影写实',
    shotType: '近景',
    description: '过肩镜头，林晚背影开口说：「你到底是谁？」',
    videoPrompt: '过肩镜头看对方反应',
  })
  assert.equal(avoided.passed, true)
  assert.equal(avoided.strategy, 'shot_type_avoidance')

  // Allowed via explicit lipsync_driven
  const driven = evaluateLipsyncPolicy({
    style: '电影写实',
    shotType: '特写',
    description: '正面特写，林晚说：「你到底是谁？」',
    videoPrompt: 'lipsync_driven 正面口型驱动特写',
  })
  assert.equal(driven.passed, true)
  assert.equal(driven.strategy, 'lipsync_driven')

  // Non-realistic stylized anime not blocked
  const anime = evaluateLipsyncPolicy({
    style: '2D国漫',
    shotType: '特写',
    description: '正面特写，林晚说：「你到底是谁？」',
  })
  assert.equal(anime.passed, true)
})
