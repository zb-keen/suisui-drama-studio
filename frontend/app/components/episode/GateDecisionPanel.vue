<template>
  <!-- 阶段 5 · 人工审美门决断面板（半自动模式入口）：
       呈现与自动模式同一份待决断包（aesthetic_gates），决断走同一 REST 决断接口；
       决断后若关联 pipeline run，自动交回自动驾驶续跑。 -->
  <section v-if="gates.length" class="gate-panel">
    <header class="gate-panel-head">
      <h3>待决断 · 审美门（{{ gates.length }}）</h3>
      <span class="gate-panel-sub">自动与半自动模式跑到审美环节都会停在这里，等你决断后才继续。</span>
    </header>

    <article v-for="gate in gates" :key="gate.id" class="gate-card">
      <div class="gate-card-head">
        <strong>{{ gate.gate_title }}</strong>
        <span class="gate-round">第 {{ gate.round }} 轮</span>
        <span v-if="gate.episode_id" class="gate-scope">集 #{{ gate.episode_id }}</span>
      </div>
      <p class="gate-summary">{{ gate.packet?.summary }}</p>
      <p v-for="(w, i) in gate.packet?.warnings || []" :key="i" class="gate-warning">⚠ {{ w }}</p>

      <!-- G2 定嗓：逐角色候选试听 + 单选 -->
      <div v-if="gate.gate_type === 'G2_voice_lock'" class="gate-voices">
        <div v-for="ch in gate.packet?.characters || []" :key="ch.character_id" class="gate-voice-char">
          <div class="gate-voice-name">{{ ch.name }}<span v-if="ch.role">（{{ ch.role }}）</span></div>
          <label v-for="cand in ch.candidates" :key="cand.voice_id" class="gate-voice-cand">
            <input
              type="radio"
              :name="`gate-${gate.id}-char-${ch.character_id}`"
              :checked="picks[gate.id]?.[ch.character_id] === cand.voice_id"
              @change="pickVoice(gate.id, ch.character_id, cand.voice_id)"
            />
            <span>{{ cand.label || cand.voice_id }}</span>
            <audio v-if="cand.sample_url" :src="mediaUrl(cand.sample_url)" controls preload="none" />
          </label>
        </div>
      </div>

      <!-- 通用材料清单（图/音频/视频/文本） -->
      <div v-else class="gate-materials">
        <figure v-for="(m, i) in gate.packet?.materials || []" :key="i" class="gate-material">
          <img v-if="m.kind === 'image' && m.path" :src="mediaUrl(m.path)" :alt="m.label" />
          <audio v-else-if="m.kind === 'audio' && m.path" :src="mediaUrl(m.path)" controls preload="none" />
          <video v-else-if="m.kind === 'video' && m.path" :src="mediaUrl(m.path)" controls preload="metadata" />
          <figcaption>
            <span>{{ m.label }}</span>
            <pre v-if="m.kind === 'text' && m.text" class="gate-text">{{ m.text }}</pre>
            <span v-else-if="m.kind !== 'text' && m.text" class="gate-desc">{{ m.text }}</span>
            <span v-if="(m.kind === 'text' && !m.text) || (m.kind !== 'text' && !m.path)" class="gate-missing">（材料缺失）</span>
          </figcaption>
        </figure>
      </div>

      <textarea
        v-model="notes[gate.id]"
        class="gate-notes"
        rows="2"
        placeholder="决断意见（带意见通过 / 驳回重做 时必填，驳回意见即返工要求）"
      />
      <div class="gate-actions">
        <button class="btn btn-primary" :disabled="busy === gate.id" @click="decide(gate, 'approved')">通过</button>
        <button class="btn" :disabled="busy === gate.id" @click="decide(gate, 'approved_with_notes')">带意见通过</button>
        <button class="btn btn-danger" :disabled="busy === gate.id" @click="decide(gate, 'rejected')">驳回重做</button>
        <span v-if="errors[gate.id]" class="gate-error">{{ errors[gate.id] }}</span>
      </div>
    </article>
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { gateAPI, pipelineAPI } from '~/composables/useApi'

const props = defineProps<{ dramaId: number; episodeId?: number }>()

const gates = ref<any[]>([])
const notes = reactive<Record<number, string>>({})
const picks = reactive<Record<number, Record<number, string>>>({})
const errors = reactive<Record<number, string>>({})
const busy = ref<number | null>(null)
let timer: ReturnType<typeof setInterval> | null = null

function mediaUrl(path?: string | null): string {
  if (!path) return ''
  if (/^(https?:)?\/\//.test(path) || path.startsWith('/')) return path
  return `/${path}`
}

function pickVoice(gateId: number, characterId: number, voiceId: string) {
  if (!picks[gateId]) picks[gateId] = {}
  picks[gateId][characterId] = voiceId
}

async function load() {
  if (!props.dramaId) return
  try {
    const all = await gateAPI.list({ drama_id: props.dramaId, status: 'awaiting' })
    // 本集相关：集级门（episode_id 命中本集）＋剧级门（episode_id 为空，如 G0/G2）
    gates.value = (all || []).filter((g: any) => !g.episode_id || !props.episodeId || g.episode_id === props.episodeId)
    for (const gate of gates.value) {
      if (gate.gate_type === 'G2_voice_lock' && !picks[gate.id]) {
        picks[gate.id] = {}
        for (const ch of gate.packet?.characters || []) {
          if (ch.current?.voice_id) picks[gate.id][ch.character_id] = ch.current.voice_id
        }
      }
    }
  } catch {
    // 待决断清单拉取失败不阻塞主工作台，下个轮询周期重试
  }
}

async function decide(gate: any, decision: 'approved' | 'approved_with_notes' | 'rejected') {
  errors[gate.id] = ''
  const note = (notes[gate.id] || '').trim()
  if (decision !== 'approved' && !note) {
    errors[gate.id] = decision === 'rejected' ? '驳回重做必须填写意见（返工要求）' : '带意见通过必须填写意见'
    return
  }
  let selections: any = undefined
  if (gate.gate_type === 'G2_voice_lock' && decision !== 'rejected') {
    selections = { characters: {} }
    for (const ch of gate.packet?.characters || []) {
      const voiceId = picks[gate.id]?.[ch.character_id]
      if (!voiceId) {
        errors[gate.id] = `角色「${ch.name}」尚未选定声音`
        return
      }
      const cand = ch.candidates.find((c: any) => c.voice_id === voiceId)
      selections.characters[ch.character_id] = { voice_id: voiceId, provider: cand?.provider }
    }
  }
  busy.value = gate.id
  try {
    await gateAPI.decide(gate.id, { decision, by: 'user', notes: note || undefined, selections })
    // 决断已落库：若这道门是 pipeline 停出来的，交回自动驾驶续跑（门已决断，resume 不需 approve）
    if (gate.run_id && decision !== 'rejected') {
      await pipelineAPI.resume(gate.run_id, { by: 'user' }).catch(() => {})
    }
    await load()
  } catch (err: any) {
    errors[gate.id] = err?.message || '决断提交失败'
  } finally {
    busy.value = null
  }
}

onMounted(() => {
  load()
  timer = setInterval(load, 5000)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})
watch(() => [props.dramaId, props.episodeId], load)
</script>

<style scoped>
.gate-panel { margin: 12px 16px; padding: 12px 14px; border: 1px solid var(--border, #e3d9c8); border-radius: 12px; background: var(--surface, #fffaf0); }
.gate-panel-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.gate-panel-head h3 { margin: 0; font-size: 15px; }
.gate-panel-sub { font-size: 12px; opacity: .7; }
.gate-card { margin-top: 12px; padding: 12px; border: 1px solid var(--border, #e3d9c8); border-radius: 10px; background: var(--bg, #fff); }
.gate-card-head { display: flex; gap: 8px; align-items: baseline; }
.gate-round, .gate-scope { font-size: 12px; opacity: .65; }
.gate-summary { margin: 6px 0; font-size: 13px; }
.gate-warning { margin: 4px 0; font-size: 12px; color: #b3261e; }
.gate-materials { display: flex; flex-wrap: wrap; gap: 10px; margin: 8px 0; }
.gate-material { margin: 0; width: 180px; }
.gate-material img, .gate-material video { width: 100%; border-radius: 8px; display: block; }
.gate-material figcaption { font-size: 12px; margin-top: 4px; display: flex; flex-direction: column; gap: 2px; }
.gate-text { white-space: pre-wrap; font-size: 12px; margin: 2px 0; }
.gate-desc { opacity: .75; }
.gate-missing { color: #b3261e; }
.gate-voices { display: flex; flex-direction: column; gap: 10px; margin: 8px 0; }
.gate-voice-name { font-weight: 600; font-size: 13px; }
.gate-voice-cand { display: flex; align-items: center; gap: 8px; font-size: 13px; margin-top: 4px; }
.gate-voice-cand audio { height: 28px; }
.gate-notes { width: 100%; box-sizing: border-box; margin-top: 8px; padding: 8px; border-radius: 8px; border: 1px solid var(--border, #e3d9c8); font: inherit; font-size: 13px; }
.gate-actions { display: flex; gap: 8px; align-items: center; margin-top: 8px; flex-wrap: wrap; }
.gate-error { color: #b3261e; font-size: 12px; }
</style>
