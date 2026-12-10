import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('volcengine video adapter supports Seedance 2.0/2.5 models and reference mode', () => {
  const adapter = read('src/services/adapters/volcengine-video.ts')

  assert.match(adapter, /SEEDANCE2_MODEL_PREFIXES = \['doubao-seedance-2-0', 'doubao-seedance-2-5'\]/)
  assert.match(adapter, /role: 'reference_image'/)
  assert.match(adapter, /role: 'reference_video'/)
  assert.match(adapter, /role: 'reference_audio'/)
  assert.match(adapter, /REF_LIMITS = \{ images: 9, videos: 3, audios: 3 \}/)
  assert.match(adapter, /generate_audio:\s*record\.generateAudio/)
  assert.match(adapter, /normalizeResolution/)
})

test('video generation service resolves reference media and defaults generateAudio off (WO-05)', () => {
  const service = read('src/services/generation.ts')

  assert.match(service, /PUBLIC_BASE_URL/)
  assert.match(service, /resolvePublicMediaUrl/)
  assert.match(service, /referenceVideoUrls: params\.referenceVideoUrls/)
  assert.match(service, /referenceAudioUrls: params\.referenceAudioUrls/)
  assert.match(service, /generateAudio: params\.generateAudio === true \? 1 : 0/)
  assert.match(service, /referenceMode: params\.referenceMode \|\| 'reference'/)
})

test('video resolution is fixed per episode, editable, and locked into video tasks', () => {
  const episodes = read('src/routes/episodes.ts')
  const tasks = read('src/routes/tasks.ts')
  const service = read('src/services/generation.ts')

  assert.match(episodes, /\['480p', '720p', '1080p'\]\.includes\(body\.resolution\)/)
  assert.match(episodes, /'status', 'resolution'\]/)
  assert.match(tasks, /episodeResolution = ep\.resolution/)
  assert.match(service, /normalizeStoredVideoResolution/)
})

test('upload route exposes validated video and audio endpoints', () => {
  const route = read('src/routes/upload.ts')
  const audioUpload = read('src/utils/audio-upload.ts')

  assert.match(route, /app\.post\([\s\S]*?'\/video'/)
  assert.match(route, /app\.post\('\/audio'/)
  assert.match(route, /VIDEO_EXT = new Set\(\[ '\.mp4'|VIDEO_EXT = new Set\(\['\.mp4', '\.mov', '\.webm', '\.m4v'\]\)/)
  assert.match(route, /saveAudioUpload/)
  assert.match(audioUpload, /AUDIO_EXT = new Set\(\['\.mp3', '\.wav', '\.m4a', '\.aac'\]\)/)
  assert.match(audioUpload, /20 \* 1024 \* 1024/)
})

test('image/video generation tasks are unified into a single sys_task table (SQLite)', () => {
  const schema = read('src/db/schema.ts')
  const sqliteSchema = read('src/db/sqlite-schema.ts')
  const envExample = read('.env.example')

  assert.match(schema, /export const sysTask = sqliteTable\('sys_task'/)
  assert.match(schema, /type: text\('type'\)\.notNull\(\)/)
  assert.match(schema, /params: text\('params'\)/)
  assert.match(schema, /resultUrl: text\('result_url'\)/)
  assert.match(schema, /localPath: text\('local_path'\)/)

  assert.doesNotMatch(schema, /imageGenerations/)
  assert.doesNotMatch(schema, /videoGenerations/)
  assert.match(sqliteSchema, /CREATE TABLE IF NOT EXISTS sys_task \(/)

  const tasksRoute = read('src/routes/tasks.ts')
  const service = read('src/services/generation.ts')
  assert.match(tasksRoute, /schema\.sysTask/)
  assert.match(service, /db\.insert\(schema\.sysTask\)/)
  assert.match(envExample, /PUBLIC_BASE_URL/)
})
