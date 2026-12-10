/**
 * 阶段 4 · Agent 无头驱动 CLI（与 REST /pipeline/* 共用同一 runner 与服务层）
 *
 * 用法：
 *   npx tsx scripts/run-episode.ts --episode <id> [--max-retries 2] [--budget 100] [--dry-run]
 *   npx tsx scripts/run-episode.ts --resume <runId> [--approve] [--by user] [--dry-run]
 *   npx tsx scripts/run-episode.ts --pause <runId> [--takeover] [--by user]
 *   npx tsx scripts/run-episode.ts --status <runId>
 *
 * --dry-run 使用全程造假的干跑执行器（零外部 API）；不带则用生产执行器
 * （启动前做模型配置 preflight，缺失以结构化失败落 run）。
 * 双模式：--pause 落库暂停（--takeover 标记人工接管），人工用常规 API/服务完成某步后
 * --resume 交回，runner 重读状态、已完成步跳过不重跑。
 */
import { getPipelineRun, pausePipeline, resumePipeline, startEpisodePipeline } from '../src/services/pipeline.js'
import { productionExecutors } from '../src/services/pipeline-executors.js'
import { createDryRunExecutors, createDryRunState } from './pipeline-dryrun-executors.js'

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}
const has = (name: string) => process.argv.includes(`--${name}`)

const dryRun = has('dry-run')
const executors = dryRun ? createDryRunExecutors(createDryRunState()) : productionExecutors

async function main() {
  if (arg('episode')) {
    const run = await startEpisodePipeline(Number(arg('episode')), executors, {
      maxStoryboardRetries: arg('max-retries') ? Number(arg('max-retries')) : undefined,
      episodeBudget: arg('budget') ? Number(arg('budget')) : undefined,
      storyboardGateAllEpisodes: has('g3-all') ? true : undefined,
    })
    console.log(JSON.stringify(run, null, 2))
    return
  }
  if (arg('resume')) {
    const run = await resumePipeline(Number(arg('resume')), executors, {
      approve: has('approve'),
      by: arg('by') || 'user',
    })
    console.log(JSON.stringify(run, null, 2))
    return
  }
  if (arg('pause')) {
    const run = await pausePipeline(Number(arg('pause')), arg('by') || 'user', has('takeover'))
    console.log(JSON.stringify(run, null, 2))
    return
  }
  if (arg('status')) {
    console.log(JSON.stringify(await getPipelineRun(Number(arg('status'))), null, 2))
    return
  }
  console.error('用法见文件头注释：--episode / --resume / --pause / --status 四选一')
  process.exit(2)
}

main().then(() => process.exit(0)).catch(err => {
  console.error(err?.message || err)
  process.exit(1)
})
