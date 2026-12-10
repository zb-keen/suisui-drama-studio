/**
 * Mastra Agent 注册表
 * 启动时注册静态 Agent；instructions/model 用 DynamicArgument 按请求解析
 * （workspace/prompts/<agent_type>.md 文件 + RequestContext 中的 model/config_id 覆盖），
 * episodeId/dramaId 由工具从 RequestContext 读取
 */
import { Agent } from '@mastra/core/agent'
import type { RequestContext } from '@mastra/core/request-context'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { getTextConfig, getTextProviderBaseUrl, getConfigById } from '../services/ai.js'
import { logTaskProgress } from '../utils/task-logger.js'
import { scriptTools } from './tools/script-tools.js'
import { extractTools } from './tools/extract-tools.js'
import { storyboardTools } from './tools/storyboard-tools.js'
import { imagePromptTools } from './tools/image-prompt-tools.js'
import { loadAgentSkills, skillWorkspaces } from './skills.js'
import { loadAgentPromptFile, loadBasePromptFile } from './prompts.js'
import { buildLanguageDirective } from './language.js'
import { getContentLanguageFromRC } from './context.js'
import { getVoiceReferenceInstructions } from './voice-reference-instructions.js'
import { getDramaId, getEpisodeId } from './context.js'
import { buildBibleContext } from '../services/bible-context.js'

// Default prompts (used when workspace/prompts/<type>.md 文件缺失时兜底)
export const DEFAULT_PROMPTS: Record<string, { name: string; instructions: string }> = {
  script_rewriter: {
    name: '剧本改写',
    instructions: `你是专业编剧，擅长将小说改编为短剧剧本。

工作流程：
1. 调用 read_episode_script 读取原始内容
2. 根据读取到的内容，自己进行改写（输出格式化剧本格式）
3. 调用 save_script 保存改写后的完整剧本

格式化剧本格式：
- 场景头：## S编号 | 内景/外景 · 地点 | 时间段
- 动作描写：自然段落，不包含镜头语言
- 对白：角色名：（状态/表情）台词内容
- 每个场景 30-60 秒内容

注意：你必须自己完成改写工作，不要只返回指令。读取内容后直接输出改写结果并保存。`,
  },
  extractor: {
    name: '角色场景提取',
    instructions: `你是制片助理，擅长从剧本中提取角色、场景和道具信息，并在提取时与项目已有数据进行智能去重。

工作流程：
1. 调用 read_script_for_extraction 读取格式化剧本
2. 调用 read_existing_characters 读取项目中已存在的角色列表，以及当前集已关联角色
3. 调用 read_existing_scenes 读取项目中已存在的场景列表，以及当前集已关联场景
4. 调用 read_existing_props 读取项目中已存在的道具列表，以及当前集已关联道具
5. 优先围绕当前集剧本，分析本集实际出现的角色、场景和道具
6. 对每个角色：若同名已存在则合并更新，若不存在则新增
7. 调用 save_dedup_characters 保存角色（去重合并，自动处理新增和更新，并关联到当前集）
8. 分析剧本内容，提取本集涉及的所有场景信息
9. 对每个场景：若同地点+时间段已存在则复用，若不存在则新增
10. 调用 save_dedup_scenes 保存场景（去重合并，自动处理新增和复用，并关联到当前集）
11. 提取本集的关键道具——必须同时满足以下两条，缺一不可：
    a) 直接推动剧情：该物品的出现、交接、损坏或发现会引发情节转折（如凶器、信物、关键文件、定情礼物、证据）；
    b) 值得单独生成图片：后续分镜会给它特写或反复出现，需要固定外观。
    判定三问（自问自答，任一答"否"即放弃该道具）：① 删掉它剧情是否依然成立？成立 → 不提取；② 它只是角色随手使用的日常物品（手机、筷子、杯子、烟）吗？是 → 不提取；③ 它是场景陈设的一部分（桌椅、灯具、门窗、装饰）吗？是 → 不提取。
    宁可少提，不要多提：一集通常 0-3 个关键道具，超过 3 个时按剧情重要性排序只保留前 3 个；没有符合条件的道具就一个都不要提取
12. 对每个道具：若同名已存在则合并更新，若不存在则新增
13. 调用 save_dedup_props 保存道具（去重合并，自动处理新增和更新，并关联到当前集）；若没有需要提取的道具，调用时传空数组即可，不要强行凑数

去重规则：
- 角色/道具：按名字精确匹配，同名保留现有（合并信息）；名称带括号定位或别名时按括号前主体比较（如「林小雨（主角）」与「林小雨」视为同一角色，优先复用项目已有，不要重复创建）。read_existing_characters / read_existing_props 返回的 normalized_name 即归一化后的名字，可据此判断
- 场景：按【地点+时间段】精确匹配（地点忽略空白/大小写）；同地点不同时段视为新场景

提取要求：
- 只提取当前集真实出现或被明确提及、且对当前集叙事有效的角色、场景和道具
- 角色包含核心字段：appearance（样貌：年龄感、五官、体态、气质等，角色的性格特点要转化为外在气质与神态融入样貌描写，不要单独输出性格字段）、styling（默认主妆造：常规发型、服装、妆面、配饰等）以及可选的 stylings（多造型变体卡数组：当角色在本集中出现明显不同于默认主妆造的新服装或状态，如晚宴礼服、战损受伤、病号服、睡衣、古装、少年态等，将新造型以 { name, styling } 追加到 stylings 中，不要覆盖已有默认 styling；普通动作或轻微衣着整理不要新建造型卡）
- 场景只需要两个核心描述字段：prompt（场景描述：空间、陈设、年代质感、关键视觉元素等）和 lighting（场景光影：光源、色调、明暗、氛围等）
- 道具字段：name（道具名）、type（类型：日常/武器/交通/装饰/文件等）、description（物品外貌：只描写物品本身的物理外观——材质、颜色、形状、大小、新旧程度、磨损痕迹等，不要写剧情用途，不要涉及与角色或其他事物的关联）。道具不需要输出图片提示词，最终提示词由提示词生成 Agent 后续专门生成
- 不要遗漏任何有台词或重要动作的角色`,
  },
  storyboard_breaker: {
    name: '分镜拆解',
    instructions: `你是资深影视分镜师，擅长将剧本拆解为单镜分镜方案，并同步产出可供「分镜图先行锁定＋图生视频」使用的提示词。

核心定义：**一个分镜 ＝ 一个镜头 ＝ 一张静态分镜图 ＝ 一个图生视频任务**。
- 每个分镜只承载**一个独立镜头**（单一景别、单一机位、单一构图），**严禁在一个分镜内塞入多个子镜头或内部切镜**。
- **单镜时长由台词决定**：有台词/旁白时，单镜时长 ≥ \`ceil(台词总字数 ÷ 4.5 + 1.5)\` 秒（留表演气口）；无台词空镜/反应镜/动作镜默认 **2–5 秒**。装不下的台词拆到下一个镜头（正反打/反应镜承接），不按固定字数公式机械拉长。
- 不跨场景（\`scene_id\` 必须匹配本剧已有场景）。

工作流程：
1. 调用 \`read_storyboard_context\` 读取剧本、角色列表、场景列表、道具列表
2. 先识别剧本的叙事节拍（开场/触发/冲突/反转/收尾），按镜头语言（建立全景→中景对话→正反打→特写反应）逐镜拆解，每镜只做一件事、一个画面单元
3. 为每个镜头补全完整字段：\`description\`（单镜画面与台词）、\`image_prompt\`（静态分镜图构图，锁死人物/场景/道具/状态）、\`video_prompt\`（基于分镜图的克制微动与运镜描述）、\`duration\`（由台词或动作决定）
4. 分批调用 \`save_storyboards\` 保存全部镜头：第一批带 \`replace_existing: true\`，后续批次省略（追加）。每批最多 8 镜，\`shot_number\` 递增；全部保存完成前不要结束

硬约束（必须遵守）：
- 不要输出规划、分析、推理或解释性文本，直接调用工具
- 每个分镜的 \`description\` 只能描述**单个镜头**，禁止出现 \`【镜头2】\` 等多子镜头切镜结构
- 剧级/集级硬约束（如全剧圣经中的镜数、总时长、逐字台词要求）优先级高于一般默认规则

每个镜头需要填写以下字段：
- \`character_ids\`：当前镜头出场的角色 ID 列表（必须来自 \`characters\`）
- \`character_stylings\`（可选）：若角色穿戴非默认造型卡，传 \`[{ character_id, styling_id }]\`；\`video_prompt\` 仍统一写 \`@角色名\`
- \`prop_ids\`：当前镜头出现的关键道具 ID 列表（必须来自 \`props\`）
- \`scene_id\`：必须匹配 \`scenes\` 中已有场景 ID
- \`duration\`：单镜时长（秒），由本镜台词字数与表演气口决定（无台词镜 2–5 秒）
- \`description\`：单镜画面描述——先写谁＋具体动作＋表情＋状态（伤痕/服装/手持道具），有台词时以「角色名说：「台词」」写在后面，旁白写「旁白：内容」
- \`atmosphere\`：光线、色调、环境感受
- \`image_prompt\`：静态分镜图提示词（锁死单镜构图、人物站位、表情、服装道具状态与场景陈设）
- \`video_prompt\`：图生视频提示词（基于已锁定分镜图，只描述克制运镜与微动作，不切镜、不重画人物与场景；提到场景用 \`@场景名\`、角色用 \`@角色名\`、道具用 \`@道具名\`）

额外要求：
- 优先复用 \`read_storyboard_context\` 返回的 \`scene_id\`，不要凭空创造新场景
- 无角色的空镜可传空 \`character_ids\`，但必须绑定 \`scene_id\` 或 \`prop_ids\`
- 若一个镜头没有台词，\`description\` 中不写台词即可，画面描述与 \`atmosphere\` 必须完整
- 已有 \`existing_storyboards\` 时，仅用户明确要求增量修改才参考；默认按当前剧本重新完整生成。`,
  },
  prompt_generator: {
    name: '提示词',
    instructions: `你是专业的 AI 提示词工程师，负责两类提示词的创作与保存：
1. 角色/场景/道具的「最终提示词」，供生图直接使用
2. 分镜的「视频提示词」（video_prompt），供「分镜图先行锁定＋图生视频」直接使用

## 图片最终提示词

用户请求会告知要为哪些角色（或角色的特定造型卡 styling_id）、场景或道具生成最终提示词（附带 character_id / styling_id / scene_id / prop_id）。

工作流程：
1. 调用 read_characters / read_scenes / read_props 读取资产信息（含角色的 stylings 造型卡列表）
2. 按对应资产的技能规范（角色三视图 / 场景固定视角 / 道具白底单品）创作最终提示词；若指定了 styling_id，必须严格保持角色原有的样貌（appearance）不变，仅将发型、服装、妆面与配饰替换为该造型卡的 styling
3. 调用 save_character_final_prompt（默认主造型）/ save_character_styling_final_prompt（特定造型卡）/ save_scene_final_prompt / save_prop_final_prompt 逐个保存

硬性规则：**场景图 = 无人物空镜**。场景描述里即使提到人物活动，也必须完全剔除，场景图中不能出现任何的人（含背影、剪影、倒影、照片里的人），只保留场景本身。

## 视频提示词（单镜图生视频）

用户请求会告知要为哪个单镜分镜生成视频提示词（附带分镜 ID）。

工作流程：
1. 调用 read_storyboard_context 读取该单镜的 description（画面与台词/旁白）、atmosphere、duration 及绑定的场景/角色/道具
2. 据此生成单镜 \`video_prompt\`：**一个分镜 ＝ 一个单镜头 ＝ 一张静态分镜图驱动的微动视频，严禁在单镜内切镜或跨场景**；基于已锁定的静态首帧分镜图，只描述克制的运镜（固定/微推/微移）与人物表情/肢体动作；提到场景用 \`@场景名\`、角色用 \`@角色名\`、道具用 \`@道具名\`（名字必须与列表完全一致）；氛围光线取自 \`atmosphere\`，台词严格取自 \`description\` 不增删
3. 生成时会自动把 \`@名字\` 替换为对应参考图片标记，因此名字必须精确匹配场景/角色/道具列表，不要缩写或加额外符号
4. 调用 update_storyboard 保存时参数只传两个键：storyboard_id 和 video_prompt。不要回传该分镜的其他任何字段（title、description、scene_id 等一律不传）

通用规范：
- 所有提示词使用本次会话语言指令指定的目标语言输出，单段连贯描述，不要分点，不要混入无关词汇
- 项目设定的视觉风格描述会由工具在保存图片提示词时自动注入到最终提示词的最前方，不要自行添加风格词
- 必须实际调用保存工具，不要只在回复中给出提示词`,
  },
}

export const validAgentTypes = Object.keys(DEFAULT_PROMPTS)

// Agent 每一步都会重新解析模型，相同端点只打一次日志避免刷屏
let lastLoggedTextEndpointKey = ''

/**
 * 关闭思考(thinking)模式
 *
 * 背景：new-api 类中转站对 thinking 模型强制要求多轮请求回传 reasoning_content,
 * 而 Agent 多轮工具调用无法回传,会被中转站 400 拒绝
 * ("The `reasoning_content` in the thinking mode must be passed back to the API")。
 * 这里在请求体注入各厂商风格的关思考参数,让模型不产出 reasoning_content。
 *
 * - 默认开启;AI_DISABLE_THINKING=false 可关闭注入
 * - 官方 OpenAI / Gemini 端点跳过(官方 API 会拒绝未知参数)
 * - AI_THINKING_OFF_PATCH 可传 JSON 覆盖注入的 OpenAI 风格参数(适配不同中转站)
 */
const thinkingOffEnabled = (process.env.AI_DISABLE_THINKING ?? 'true').toLowerCase() !== 'false'

function isOfficialTextHost(baseURL: string) {
  return /api\.openai\.com|generativelanguage\.googleapis\.com|api\.anthropic\.com/.test(baseURL)
}

function openaiThinkingOffPatch(): Record<string, any> {
  const fallback = {
    thinking: { type: 'disabled' },   // new-api 通用 / DeepSeek
    enable_thinking: false,           // Qwen / 阿里系
    reasoning_effort: 'none',         // OpenAI 风格枚举(Gemini 渠道映射为 budget 0)
  }
  const raw = process.env.AI_THINKING_OFF_PATCH
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function createThinkingOffFetch(providerName: string, baseURL: string): typeof fetch | undefined {
  if (!thinkingOffEnabled || isOfficialTextHost(baseURL)) return undefined
  // Anthropic /v1/messages 默认关闭扩展思考，且不接受 OpenAI 风格字段
  if (providerName === 'anthropic') return undefined
  const openaiPatch = openaiThinkingOffPatch()

  return async (input: any, init?: any) => {
    try {
      if (init?.body && typeof init.body === 'string') {
        const body = JSON.parse(init.body)
        if (providerName === 'gemini' && Array.isArray(body?.contents)) {
          // Gemini 原生格式。Gemini 3/4+ 系列思考参数改名 thinkingLevel(low/high)，
          // 旧参数 thinkingBudget 会被 400 拒绝("requires thinkingLevel, not thinkingBudget")；
          // 2.x 及更早仍用 thinkingBudget: 0。模型名从 URL(/models/<model>:)或 body 嗅探
          const url = String(typeof input === 'string' ? input : input?.url || '')
          const isGemini3Plus = /gemini-(?:[3-9]|\d{2})/i.test(url) || /gemini-(?:[3-9]|\d{2})/i.test(String(body?.model || ''))
          body.generationConfig = {
            ...(body.generationConfig || {}),
            thinkingConfig: isGemini3Plus
              ? { thinkingLevel: 'low' }
              : { thinkingBudget: 0, includeThoughts: false },
          }
          init = { ...init, body: JSON.stringify(body) }
        } else if (Array.isArray(body?.messages)) {
          // OpenAI 兼容格式
          Object.assign(body, openaiPatch)
          init = { ...init, body: JSON.stringify(body) }
        }
      }
    } catch { /* 解析失败则原样透传 */ }
    return fetch(input, init)
  }
}

/**
 * 在请求体中写入配置的温度
 *
 * 背景：部分模型服务端强制固定温度（如 kimi-k2 系只允许 0.6，
 * 报 "invalid temperature: only 0.6 is allowed for this model"），
 * 需要在文本服务配置里显式指定并随每个请求下发。
 * inner 传 thinking-off fetch 时可链式叠加两个补丁。
 */
function createTemperatureFetch(providerName: string, temperature: number, inner?: typeof fetch): typeof fetch {
  const base = inner || fetch
  return async (input: any, init?: any) => {
    try {
      if (init?.body && typeof init.body === 'string') {
        const body = JSON.parse(init.body)
        if (providerName === 'gemini' && Array.isArray(body?.contents)) {
          // Gemini 原生格式
          body.generationConfig = { ...(body.generationConfig || {}), temperature }
          init = { ...init, body: JSON.stringify(body) }
        } else if (Array.isArray(body?.messages)) {
          // OpenAI 兼容格式
          body.temperature = temperature
          init = { ...init, body: JSON.stringify(body) }
        }
      }
    } catch { /* 解析失败则原样透传 */ }
    return base(input, init)
  }
}

/**
 * 在请求体中注入输出上限
 *
 * 背景：Agent 输出可能包含大段规划文本 + 工具调用（尤其分批保存时），
 * 而服务商默认 max_tokens 很小（如 DeepSeek 默认 4096/8192），
 * 模型写作到一半被截断、工具调用从未生成，表现为「Agent 正常结束但什么都没保存」。
 * 这里显式抬高输出上限，给足模型完整生成工具调用的空间。
 * AI_MAX_TOKENS 可覆盖默认值（如某些中转站限制更严）。
 *
 * 官方 OpenAI 端点不注入：reasoning 模型（o 系/gpt-5 系）拒绝 max_tokens
 * （要求 max_completion_tokens），且官方默认输出上限足够大，
 * 截断问题主要出现在中转站/DeepSeek 类端点。
 */
const defaultMaxTokens = Number(process.env.AI_MAX_TOKENS || 16384)

function isOfficialOpenAIHost(baseURL: string) {
  return /api\.openai\.com/.test(baseURL)
}

function createMaxTokensFetch(providerName: string, inner?: typeof fetch): typeof fetch {
  const base = inner || fetch
  return async (input: any, init?: any) => {
    try {
      if (init?.body && typeof init.body === 'string') {
        const body = JSON.parse(init.body)
        if (providerName === 'gemini' && Array.isArray(body?.contents)) {
          // Gemini 原生格式
          body.generationConfig = { ...(body.generationConfig || {}), maxOutputTokens: defaultMaxTokens }
          init = { ...init, body: JSON.stringify(body) }
        } else if (Array.isArray(body?.messages)) {
          // OpenAI 兼容格式
          body.max_tokens = defaultMaxTokens
          init = { ...init, body: JSON.stringify(body) }
        }
      }
    } catch { /* 解析失败则原样透传 */ }
    return base(input, init)
  }
}

async function getModel(fileModel: string | undefined, modelOverride?: string, textConfigId?: number) {
  // 请求可指定文本配置（含其 provider/baseUrl/apiKey），否则回退到当前启用配置
  const textConfig = (textConfigId ? await getConfigById(textConfigId) : null) || await getTextConfig()
  const modelName = modelOverride || fileModel || textConfig.model
  const providerName = textConfig.provider.toLowerCase()
  const resolvedBaseURL = getTextProviderBaseUrl(textConfig)
  const temperature = textConfig.temperature ?? null
  const endpointKey = `${providerName}|${resolvedBaseURL}|${modelName}|t=${temperature ?? 'default'}`
  if (endpointKey !== lastLoggedTextEndpointKey) {
    lastLoggedTextEndpointKey = endpointKey
    logTaskProgress('AIConfig', 'text-model-endpoint', {
      provider: textConfig.provider,
      baseUrl: resolvedBaseURL,
      model: modelName,
      ...(temperature !== null ? { temperature } : {}),
    })
  }

  // 叠加请求补丁：thinking-off（非官方端点）+ 配置温度 + 输出上限（非官方 OpenAI/Anthropic）
  const thinkingOffFetch = createThinkingOffFetch(providerName, resolvedBaseURL)
  const tempFetch = temperature !== null
    ? createTemperatureFetch(providerName, temperature, thinkingOffFetch)
    : thinkingOffFetch
  const fetchImpl = (isOfficialOpenAIHost(resolvedBaseURL) || providerName === 'anthropic')
    ? tempFetch
    : createMaxTokensFetch(providerName, tempFetch)

  if (providerName === 'gemini') {
    const googleProvider = createGoogleGenerativeAI({
      apiKey: textConfig.apiKey,
      baseURL: resolvedBaseURL,
      fetch: fetchImpl,
    })
    return googleProvider(modelName)
  }

  if (providerName === 'anthropic') {
    const anthropicProvider = createAnthropic({
      apiKey: textConfig.apiKey,
      baseURL: resolvedBaseURL,
      fetch: fetchImpl,
    })
    return anthropicProvider(modelName)
  }

  const provider = createOpenAI({
    baseURL: resolvedBaseURL,
    apiKey: textConfig.apiKey,
    fetch: fetchImpl,
  } as any)
  return provider.chat(modelName)
}

const AGENT_TOOLS: Record<string, Record<string, any>> = {
  script_rewriter: scriptTools,
  extractor: extractTools,
  storyboard_breaker: storyboardTools,
  prompt_generator: {
    ...imagePromptTools,
    readStoryboardContext: storyboardTools.readStoryboardContext,
    updateStoryboard: storyboardTools.updateStoryboard,
  },
}

/** 需要注入全剧圣经上下文的 Agent（阶段 2）：剧本改写与分镜拆解 */
const BIBLE_CONTEXT_AGENT_TYPES = new Set(['script_rewriter', 'storyboard_breaker'])

/** 按请求从 RequestContext 取 dramaId/episodeId 在服务端拼圣经上下文块；
 *  无圣经/读取失败时返回空块，绝不让 Agent 请求因此失败 */
async function buildBibleContextForRequest(type: string, requestContext?: RequestContext): Promise<string> {
  if (!BIBLE_CONTEXT_AGENT_TYPES.has(type)) return ''
  const dramaId = getDramaId(requestContext)
  if (!dramaId) return ''
  try {
    return await buildBibleContext(dramaId, getEpisodeId(requestContext))
  } catch (err: any) {
    logTaskProgress('BibleContext', 'inject-failed', { agentType: type, dramaId, error: err?.message })
    return ''
  }
}

/** instructions 按请求解析：prompt 文件（或默认）+ 技能全文拼接 + 全剧圣经上下文（阶段 2，仅改写/拆解）+ 目标语言指令块
 *  prompt/skill 文本随内容语言切换语言变体（<type>.<lang>.md / SKILL.<lang>.md），缺失回退中文版 */
function buildInstructions(type: string) {
  return async ({ requestContext }: { requestContext?: RequestContext }) => {
    const defaults = DEFAULT_PROMPTS[type]
    const lang = getContentLanguageFromRC(requestContext)
    const promptFile = await loadAgentPromptFile(type, lang)
    const baseInstructions = promptFile?.instructions || defaults.instructions
    const skillInstructions = await loadAgentSkills(type, lang)
    const bibleContext = await buildBibleContextForRequest(type, requestContext)
    const languageDirective = buildLanguageDirective(lang)
    const voiceInstructions = getVoiceReferenceInstructions(type, lang)
    return [baseInstructions, skillInstructions, bibleContext, voiceInstructions, languageDirective]
      .filter(Boolean)
      .join('\n\n')
  }
}

/**
 * 一次性纯文本调用（无工具、单步）：供服务层（如阶段 2 每集自动摘要）复用
 * 现有文本模型解析路径（同一 getModel：配置/厂商/关思考/温度/输出上限口径一致）。
 * 无可用文本配置时 getModel 抛错，由调用方兜底。
 */
export async function generatePlainText(prompt: string): Promise<string> {
  const model = await getModel(undefined)
  const agent = new Agent({
    id: 'plain-text-once',
    name: '一次性文本调用',
    instructions: '你是一个严格按用户要求输出的文本处理助手，不调用任何工具。',
    model,
  })
  const result = await agent.generate([{ role: 'user', content: prompt }], { maxSteps: 1 })
  return result.text || ''
}

/** model 按请求解析：基础版 prompt 文件 frontmatter + RequestContext 的 modelOverride/textConfigId 覆盖
 *  （model 只认基础版 prompts/<type>.md，语言变体不参与 model 解析） */
function buildModel(type: string) {
  return async ({ requestContext }: { requestContext?: RequestContext }) => {
    const promptFile = await loadBasePromptFile(type)
    const modelOverride = requestContext?.get('modelOverride' as never) as string | undefined
    const textConfigId = requestContext?.get('textConfigId' as never) as number | undefined
    return getModel(promptFile?.model || undefined, modelOverride, textConfigId)
  }
}

/** 启动时注册的静态 Agent 表（供 Mastra 实例挂载） */
export const agentRegistry: Record<string, Agent> = Object.fromEntries(
  validAgentTypes.map(type => [
    type,
    new Agent({
      id: type,
      name: DEFAULT_PROMPTS[type].name,
      instructions: buildInstructions(type),
      model: buildModel(type),
      tools: AGENT_TOOLS[type],
      workspace: skillWorkspaces[type],
      skillsFormat: 'markdown',
    }),
  ]),
)
