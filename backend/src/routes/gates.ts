/**
 * 阶段 5 · 人工审美门 REST 入口（自动与半自动共用同一决断接口）：
 * - GET  /gates?drama_id=&episode_id=&status=&gate_type=   门列表（界面待决断清单）
 * - GET  /gates/:id                                        待决断包详情
 * - POST /gates/open {gate_type, drama_id, episode_id?}    手动开门（半自动立项时呈报 G0 等）
 * - POST /gates/:id/decide {decision, by, notes, selections}
 *        决断：approved / approved_with_notes / rejected（后两者必须带意见）；
 *        与 pipeline resume approve 走同一 decideGate 服务、同一份决断记录。
 */
import { Hono } from 'hono'
import { success, created, badRequest, notFound } from '../utils/response.js'
import {
  GATE_TYPES, decideGate, getGate, listGates, openGate, type GateType,
} from '../services/aesthetic-gates.js'

export const gatesApp = new Hono()

gatesApp.get('/gates', async c => {
  const q = c.req.query()
  const gates = await listGates({
    dramaId: q.drama_id != null ? Number(q.drama_id) : undefined,
    episodeId: q.episode_id != null ? Number(q.episode_id) : undefined,
    status: q.status || undefined,
    gateType: q.gate_type as GateType | undefined,
  })
  return success(c, gates)
})

gatesApp.get('/gates/:id', async c => {
  const gate = await getGate(Number(c.req.param('id')))
  if (!gate) return notFound(c, '审美门不存在')
  return success(c, gate)
})

gatesApp.post('/gates/open', async c => {
  const body = await c.req.json().catch(() => ({} as any))
  if (!GATE_TYPES.includes(body?.gate_type)) return badRequest(c, `gate_type 必须为 ${GATE_TYPES.join(' / ')}`)
  if (body?.drama_id == null) return badRequest(c, '需要 drama_id')
  try {
    const gate = await openGate({
      gateType: body.gate_type,
      dramaId: Number(body.drama_id),
      episodeId: body?.episode_id != null ? Number(body.episode_id) : null,
      runId: body?.run_id != null ? Number(body.run_id) : null,
    })
    return created(c, gate)
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

gatesApp.post('/gates/:id/decide', async c => {
  const body = await c.req.json().catch(() => ({} as any))
  try {
    const gate = await decideGate(Number(c.req.param('id')), {
      decision: body?.decision,
      by: body?.by || 'user',
      notes: body?.notes ?? null,
      selections: body?.selections ?? null,
    })
    return success(c, gate)
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

export default gatesApp
