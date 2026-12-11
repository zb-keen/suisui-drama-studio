// run2 视频段前置：TTS 合成 + 逐镜 video preflight（一次性脚本，用后删）
import { synthesizeEpisodeAudio, listEpisodeLines } from '../src/services/episode-tts.js'
import { preflightStoryboard } from '../src/services/preflight.js'

const mode = process.argv[2]
if (mode === 'tts') {
  await synthesizeEpisodeAudio(2)
  const lines = await listEpisodeLines(2)
  for (const l of lines) console.log('LINE', l.storyboard_id, l.speaker, l.status, l.audio_asset_id, JSON.stringify(l.text))
  console.log('TTS-DONE')
} else if (mode === 'preflight') {
  for (const sb of [19, 20, 21, 22, 23]) {
    const pre = await preflightStoryboard(sb, 'video')
    console.log('PREFLIGHT', sb, 'passed=', pre.passed, JSON.stringify(pre).slice(0, 600))
  }
  console.log('PREFLIGHT-DONE')
}
process.exit(0)
