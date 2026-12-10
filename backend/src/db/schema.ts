/**
 * Drizzle schema - SQLite column mappings.
 * 自 MySQL 迁移：varchar(x)→text（SQLite 不校验长度）、int→integer、
 * boolean→integer boolean mode、时间戳仍为 text 存 ISO 字符串，表/列名不变。
 */
import { sqliteTable, text, integer, real, primaryKey } from 'drizzle-orm/sqlite-core'

export const dramas = sqliteTable('dramas', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  description: text('description'),
  genre: text('genre'),
  style: text('style').default('3d'),
  aspectRatio: text('aspect_ratio').default('16:9'),
  totalEpisodes: integer('total_episodes').default(1),
  totalDuration: integer('total_duration').default(0),
  status: text('status').notNull().default('draft'),
  thumbnail: text('thumbnail'),
  tags: text('tags'),
  metadata: text('metadata'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const episodes = sqliteTable('episodes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeNumber: integer('episode_number').notNull(),
  title: text('title').notNull(),
  content: text('content'),
  scriptContent: text('script_content'),
  description: text('description'),
  duration: integer('duration').default(0),
  status: text('status').default('draft'),
  videoUrl: text('video_url'),
  thumbnail: text('thumbnail'),
  imageConfigId: integer('image_config_id'),
  videoConfigId: integer('video_config_id'),
  resolution: text('resolution').default('720p'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const characters = sqliteTable('characters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  name: text('name').notNull(),
  role: text('role'),
  description: text('description'),
  appearance: text('appearance'),
  styling: text('styling'),
  finalPrompt: text('final_prompt'),
  personality: text('personality'),
  imageUrl: text('image_url'),
  voiceAudioUrl: text('voice_audio_url'),
  voiceAudioName: text('voice_audio_name'),
  referenceImages: text('reference_images'),
  seedValue: text('seed_value'),
  sortOrder: integer('sort_order'),
  localPath: text('local_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const characterStylings = sqliteTable('character_stylings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  characterId: integer('character_id').notNull(),
  name: text('name').notNull(),
  styling: text('styling'),
  finalPrompt: text('final_prompt'),
  imageUrl: text('image_url'),
  localPath: text('local_path'),
  sortOrder: integer('sort_order').default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

// Episode-Character many-to-many
export const episodeCharacters = sqliteTable('episode_characters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  characterId: integer('character_id').notNull(),
  createdAt: text('created_at').notNull(),
})

// Episode-Scene many-to-many
export const episodeScenes = sqliteTable('episode_scenes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  sceneId: integer('scene_id').notNull(),
  createdAt: text('created_at').notNull(),
})

// Episode-Prop many-to-many
export const episodeProps = sqliteTable('episode_props', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  propId: integer('prop_id').notNull(),
  createdAt: text('created_at').notNull(),
})

export const scenes = sqliteTable('scenes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeId: integer('episode_id'),
  location: text('location').notNull(),
  time: text('time').notNull(),
  prompt: text('prompt').notNull(),
  lighting: text('lighting'),
  finalPrompt: text('final_prompt'),
  // 场景圣经（JSON 文本）：空间几何/材质/光线/固定-可变边界/状态说明五层，允许为空
  bible: text('bible'),
  // 场景圣经/场景图版本计数：bible 更新或场景图新版本登记时 +1
  version: integer('version').notNull().default(1),
  storyboardCount: integer('storyboard_count').default(1),
  imageUrl: text('image_url'),
  status: text('status').default('pending'),
  localPath: text('local_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const storyboards = sqliteTable('storyboards', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  sceneId: integer('scene_id'),
  storyboardNumber: integer('storyboard_number').notNull(),
  title: text('title'),
  location: text('location'),
  time: text('time'),
  shotType: text('shot_type'),
  angle: text('angle'),
  movement: text('movement'),
  result: text('result'),
  atmosphere: text('atmosphere'),
  imagePrompt: text('image_prompt'),
  videoPrompt: text('video_prompt'),
  bgmPrompt: text('bgm_prompt'),
  soundEffect: text('sound_effect'),
  description: text('description'),
  duration: integer('duration').default(0),
  composedImage: text('composed_image'),
  firstFrameImage: text('first_frame_image'),
  lastFrameImage: text('last_frame_image'),
  referenceImages: text('reference_images'),
  videoUrl: text('video_url'),
  subtitleUrl: text('subtitle_url'),
  composedVideoUrl: text('composed_video_url'),
  status: text('status').default('pending'),
  // 阶段 4 · 质检状态流：pending（未检）/ passed（过审）/ rejected（驳回）；
  // qc_source=auto 为确定性自动质检、manual 为人工审美检查点判定
  qcStatus: text('qc_status').notNull().default('pending'),
  qcReason: text('qc_reason'),
  qcSource: text('qc_source'), // auto | manual
  qcAt: text('qc_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const storyboardCharacters = sqliteTable('storyboard_characters', {
  storyboardId: integer('storyboard_id').notNull(),
  characterId: integer('character_id').notNull(),
  stylingId: integer('styling_id'),
}, (table) => [
  primaryKey({ columns: [table.storyboardId, table.characterId] }),
])

export const storyboardProps = sqliteTable('storyboard_props', {
  storyboardId: integer('storyboard_id').notNull(),
  propId: integer('prop_id').notNull(),
}, (table) => [
  primaryKey({ columns: [table.storyboardId, table.propId] }),
])

export const aiServiceConfigs = sqliteTable('ai_service_configs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  serviceType: text('service_type').notNull(),
  provider: text('provider'),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKey: text('api_key').notNull(),
  model: text('model'),
  endpoint: text('endpoint'),
  queryEndpoint: text('query_endpoint'),
  priority: integer('priority').default(0),
  isDefault: integer('is_default', { mode: 'boolean' }).default(false),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  settings: text('settings'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  // 注意: 此表无 deleted_at
})

export const aiServiceProviders = sqliteTable('ai_service_providers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  displayName: text('display_name'),
  serviceType: text('service_type').notNull(),
  provider: text('provider').notNull(),
  defaultUrl: text('default_url'),
  presetModels: text('preset_models'),
  description: text('description'),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const stylePresets = sqliteTable('style_presets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  value: text('value').notNull(),
  prompt: text('prompt').notNull(),
  description: text('description'),
  sortOrder: integer('sort_order').default(0),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  // 注意: 此表无 deleted_at（硬删除），value 列有唯一索引（见 sqlite-schema.ts DDL）
})

// 统一生成任务表：图片/视频生成共用，type 区分，生成参数存 params(JSON)
export const sysTask = sqliteTable('sys_task', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  configId: integer('config_id'),
  configBaseUrl: text('config_base_url'),
  stage: text('stage'),
  errorCode: text('error_code'),
  type: text('type').notNull(), // image | video
  storyboardId: integer('storyboard_id'),
  dramaId: integer('drama_id'),
  sceneId: integer('scene_id'),
  characterId: integer('character_id'),
  stylingId: integer('styling_id'),
  propId: integer('prop_id'),
  provider: text('provider'),
  prompt: text('prompt'),
  model: text('model'),
  // image: {size, frameType, referenceImages[]}
  // video: {referenceMode, firstFrameUrl, lastFrameUrl, referenceImageUrls[], referenceVideoUrls[], referenceAudioUrls[], referenceFileUrl, referenceLinkUrl, generateAudio, duration, aspectRatio, resolution, seed, promptExtend, watermark}
  params: text('params'),
  taskId: text('task_id'),
  resultUrl: text('result_url'),
  localPath: text('local_path'),
  costInfo: text('cost_info'),
  status: text('status').default('processing'),
  errorMsg: text('error_msg'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
})

export const videoMerges = sqliteTable('video_merges', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id'),
  dramaId: integer('drama_id'),
  title: text('title'),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  status: text('status').default('pending'),
  scenes: text('scenes'), // JSON
  mergedUrl: text('merged_url'),
  duration: integer('duration'),
  taskId: text('task_id'),
  errorMsg: text('error_msg'),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
  deletedAt: text('deleted_at'),
})

export const props = sqliteTable('props', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  name: text('name').notNull(),
  type: text('type'),
  description: text('description'),
  prompt: text('prompt'),
  finalPrompt: text('final_prompt'),
  imageUrl: text('image_url'),
  referenceImages: text('reference_images'),
  localPath: text('local_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const assets = sqliteTable('assets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id'),
  episodeId: integer('episode_id'),
  storyboardId: integer('storyboard_id'),
  storyboardNum: integer('storyboard_num'),
  name: text('name'),
  description: text('description'),
  type: text('type'),
  category: text('category'),
  url: text('url'),
  thumbnailUrl: text('thumbnail_url'),
  localPath: text('local_path'),
  fileSize: integer('file_size'),
  mimeType: text('mime_type'),
  width: integer('width'),
  height: integer('height'),
  duration: integer('duration'),
  format: text('format'),
  imageGenId: integer('image_gen_id'),
  videoGenId: integer('video_gen_id'),
  isFavorite: integer('is_favorite', { mode: 'boolean' }).default(false),
  viewCount: integer('view_count').default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 资产版本表（阶段 1 · 资产锁定层）：角色/造型/场景的图片按 slot 分工逐版登记，
 * 同一 (owner_type, owner_id, slot) 每次新增图 version+1，旧版本保留不删。
 * slot 约定：character=main_portrait（定妆主图）/expression（表情件）等；
 * styling=styling_portrait（造型件）；scene=scene_main（场景主图）。
 */
export const assetVersions = sqliteTable('asset_versions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  ownerType: text('owner_type').notNull(), // character | styling | scene
  ownerId: integer('owner_id').notNull(),
  slot: text('slot').notNull(),
  version: integer('version').notNull(),
  localPath: text('local_path').notNull(),
  finalPrompt: text('final_prompt'),
  provider: text('provider'),
  model: text('model'),
  sourceTaskId: integer('source_task_id'),
  createdAt: text('created_at').notNull(),
})

/**
 * 分镜资产钉版表：分镜首次生成时把当时各引用资产的当前版本钉死，
 * 后续生成一律按 pins 解析参考图，不再取最新版；改钉必须显式调用改钉 API。
 */
export const storyboardAssetPins = sqliteTable('storyboard_asset_pins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  storyboardId: integer('storyboard_id').notNull(),
  assetVersionId: integer('asset_version_id').notNull(),
  role: text('role').notNull(), // scene | character | styling
  ownerType: text('owner_type').notNull(),
  ownerId: integer('owner_id').notNull(),
  slot: text('slot').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 全剧圣经（阶段 2 · 全剧圣经层）：每剧一行（drama_id 唯一），承载世界观、
 * 人物弧光（JSON 对象）、人物关系（JSON 对象）与已发生事实（JSON 字符串数组），
 * 供剧本改写/分镜拆解时注入上下文，保证跨集连续性。
 */
export const seriesBibles = sqliteTable('series_bibles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  worldview: text('worldview'),
  characterArcs: text('character_arcs'), // JSON 对象
  relationships: text('relationships'), // JSON 对象
  facts: text('facts'), // JSON 字符串数组（已发生事实，只追加）
  decisionLog: text('decision_log'), // JSON 数组（审美门决断日志，只追加；阶段 5）
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 伏笔台账（阶段 2）：每条伏笔一行，status=planted（已埋未回收）/paid_off（已回收），
 * planted_episode_id / payoff_episode_id 记录埋设与回收的集。
 */
export const foreshadowings = sqliteTable('foreshadowings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  description: text('description').notNull(),
  plantedEpisodeId: integer('planted_episode_id'),
  status: text('status').notNull().default('planted'), // planted | paid_off
  payoffEpisodeId: integer('payoff_episode_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 每集摘要（阶段 2）：每集一行（episode_id 唯一），成片拼接成功后自动生成回写；
 * source=auto 为模型生成，manual 为无可用文本配置时的兜底空摘要（或人工填写）。
 */
export const episodeSummaries = sqliteTable('episode_summaries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  summary: text('summary'),
  keyFacts: text('key_facts'), // JSON 字符串数组
  source: text('source').notNull().default('auto'), // auto | manual
  createdAt: text('created_at').notNull(),
})

/**
 * 角色声音档案（阶段 3 · 配音体系层）：每角色一行（character_id 唯一）——定嗓绑定
 * （provider + voice_id）、参数 JSON（语速/音高/情绪等）与 locked 锁定标志。
 * 锁定后改绑（provider/voice_id/params 任一变更）必须先显式解锁，变更留 updated_at。
 * audition_records 为试镜记录 JSON（本阶段可空占位）。
 * 注意：characters.voice_audio_url 是原项目「参考音频」声路，与本表定嗓绑定相互独立。
 */
export const characterVoices = sqliteTable('character_voices', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  characterId: integer('character_id').notNull(),
  provider: text('provider').notNull(),
  voiceId: text('voice_id').notNull(),
  params: text('params'), // JSON：{speed, pitch, emotion, ...}
  locked: integer('locked').notNull().default(0), // 0/1
  auditionRecords: text('audition_records'), // JSON 数组（试镜记录，占位可空）
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 分镜逐句台词（阶段 3）：从分镜 description 按现有台词解析口径提取的逐句台词，
 * 每句一行（storyboard_id + line_index 唯一），合成后挂音频资产（assets 表）。
 * idempotency_key = 文本+voice 绑定+参数 的哈希：同句未改动重复合成不重复生成。
 */
export const storyboardLines = sqliteTable('storyboard_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  storyboardId: integer('storyboard_id').notNull(),
  episodeId: integer('episode_id').notNull(),
  lineIndex: integer('line_index').notNull(),
  speaker: text('speaker'), // 说话角色名（旁白为空）
  characterId: integer('character_id'), // 按名匹配到的角色 id（旁白/未匹配为空）
  text: text('text').notNull(),
  voiceProvider: text('voice_provider'),
  voiceId: text('voice_id'),
  voiceParams: text('voice_params'), // 合成时参数快照 JSON
  idempotencyKey: text('idempotency_key'),
  audioAssetId: integer('audio_asset_id'), // assets.id
  durationSec: real('duration_sec'), // TTS 返回时长（秒）
  status: text('status').notNull().default('pending'), // pending | done | failed
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 价格表（阶段 4 · 成本账本）：按 (service_type, provider, model) 定价，
 * model 可为 null 表示该 provider 的通配价；unit=per_task（按次）/per_second（按秒，视频按时长计）。
 * 价格未知时账本 cost=null 且 priced=0，绝不假装 0 元。
 */
export const priceBook = sqliteTable('price_book', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  serviceType: text('service_type').notNull(), // image | video | tts
  provider: text('provider').notNull(),
  model: text('model'), // null = 通配该 provider
  unitPrice: real('unit_price').notNull(),
  unit: text('unit').notNull().default('per_task'), // per_task | per_second
  currency: text('currency').notNull().default('CNY'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 成本账本（阶段 4）：每个 sys_task 终态（成功/失败）各记一行——失败抽卡照样入账。
 * priced=0 表示价格未知（cost=null）；status=success/failed 与任务终态一致。
 */
export const costLedger = sqliteTable('cost_ledger', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sysTaskId: integer('sys_task_id').notNull(),
  storyboardId: integer('storyboard_id'),
  episodeId: integer('episode_id'),
  dramaId: integer('drama_id'),
  provider: text('provider'),
  model: text('model'),
  unitPrice: real('unit_price'),
  quantity: real('quantity'),
  cost: real('cost'), // null = 价格未知
  priced: integer('priced').notNull().default(0), // 0/1
  status: text('status').notNull(), // success | failed
  createdAt: text('created_at').notNull(),
})

/**
 * 跨集批量队列（阶段 4）：batch_jobs 为一批多集分镜生成，batch_items 逐镜一行。
 * item 状态：pending → processing → generated（已生成待质检）→ qc_passed / qc_rejected / failed。
 * 恢复只续不重生：processing 且已有 task_id 的 item 只续轮询，不重新提交。
 */
export const batchJobs = sqliteTable('batch_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id'),
  title: text('title'),
  status: text('status').notNull().default('pending'), // pending | running | completed | partial | failed
  total: integer('total').notNull().default(0),
  generated: integer('generated').notNull().default(0),
  qcPassed: integer('qc_passed').notNull().default(0),
  qcRejected: integer('qc_rejected').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const batchItems = sqliteTable('batch_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  batchId: integer('batch_id').notNull(),
  episodeId: integer('episode_id').notNull(),
  storyboardId: integer('storyboard_id').notNull(),
  taskId: integer('task_id'),
  status: text('status').notNull().default('pending'), // pending | processing | generated | qc_passed | qc_rejected | failed
  error: text('error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 无头编排运行记录（阶段 4 · Agent 无头驱动）：每集一条 pipeline 运行，
 * stage/status 持久化，两个审美检查点以 awaiting_* 状态暂停、resume(approve) 续跑；
 * checkpoints JSON 记检查点批准与自动重抽计数，log JSON 为逐step结构化日志。
 */
export const pipelineRuns = sqliteTable('pipeline_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id'),
  stage: text('stage').notNull().default('init'),
  status: text('status').notNull().default('running'), // running | paused | awaiting_asset_approval | awaiting_final_review | needs_attention | completed | failed
  // 双驱动模式：mode=auto 为 Agent 无头驾驶；人中途接管某步后该 run 记 mode=manual_takeover，
  // resume 交回自动时恢复 auto。paused/paused_by 为人工暂停控制（状态落库，runner 每步前检查）。
  mode: text('mode').notNull().default('auto'), // auto | manual_takeover
  paused: integer('paused').notNull().default(0), // 0/1
  pausedBy: text('paused_by'), // user | agent | system
  checkpoints: text('checkpoints'), // JSON
  options: text('options'), // JSON：{maxStoryboardRetries, episodeBudget}
  log: text('log'), // JSON 数组
  error: text('error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 人工审美门（阶段 5 · 审美门体系）：五道门一等状态落库——自动与半自动两种模式
 * 跑到门前都必须停车等人决断，不许自动放行。gate_type 为固定枚举：
 *   G0_outline（选题大纲门，剧级）/ G1_visual_lock（视觉定版门，集级 run 触发）/
 *   G2_voice_lock（定嗓门，剧级）/ G3_first_storyboards（分镜首验门，集级）/
 *   G4_final_review（成片终审门，集级）。
 * status：awaiting（待决断）→ approved / approved_with_notes / rejected（终态决断）。
 * packet 为待决断包 JSON（{summary, materials[], warnings[]}）；selections 为决断附带
 * 的选择 JSON（G2 逐角色所选 voice 等）。驳回后重做再呈报开新一轮（round+1），旧门保留不删。
 * 每次决断同时回写 series_bibles.decision_log（全剧圣经决断日志）。
 */
export const aestheticGates = sqliteTable('aesthetic_gates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeId: integer('episode_id'), // G0/G2 为剧级门时可空；G2 记触发集
  runId: integer('run_id'), // 触发该门的 pipeline run（手动开门时可空）
  gateType: text('gate_type').notNull(), // G0_outline | G1_visual_lock | G2_voice_lock | G3_first_storyboards | G4_final_review
  round: integer('round').notNull().default(1),
  status: text('status').notNull().default('awaiting'), // awaiting | approved | approved_with_notes | rejected
  packet: text('packet'), // JSON：待决断包
  decisionBy: text('decision_by'),
  decisionNotes: text('decision_notes'),
  selections: text('selections'), // JSON
  decidedAt: text('decided_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const episodeSnapshots = sqliteTable('episode_snapshots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeId: integer('episode_id').notNull(),
  snapshotType: text('snapshot_type').notNull(), // 'script' | 'storyboards'
  label: text('label'),
  payload: text('payload').notNull(),
  createdAt: text('created_at').notNull(),
})
