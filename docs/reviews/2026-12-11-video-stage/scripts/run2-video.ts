// run2 首帧模式视频生成（绕开 submitStoryboardVideo 的钉版参考图混用缺陷）：逐镜 generateVideo + 轮询 sys_task
import { generateVideo } from '../src/services/generation.js'
import { db, schema } from '../src/db/index.js'
import { eq } from 'drizzle-orm'

const sbId = Number(process.argv[2])
const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sbId))
if (!sb) throw new Error('storyboard not found')
console.log('SB', sbId, 'dur', sb.duration, 'frame', sb.firstFrameImage)
const taskId = await generateVideo({
  storyboardId: sbId,
  dramaId: 2,
  prompt: sb.videoPrompt || '',
  duration: sb.duration || undefined,
  firstFrameUrl: sb.firstFrameImage || undefined,
  forceNew: true,
})
console.log('TASK', taskId)
const deadline = Date.now() + 15 * 60_000
for (;;) {
  const [t] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId))
  console.log('POLL', t?.status, t?.resultUrl || t?.localPath || '', t?.errorMsg || '')
  if (t?.status === 'completed' || t?.status === 'failed') break
  if (Date.now() > deadline) { console.log('TIMEOUT'); break }
  await new Promise(r => setTimeout(r, 15000))
}
const [after] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sbId))
console.log('SB-VIDEO-URL', after.videoUrl)
process.exit(0)
