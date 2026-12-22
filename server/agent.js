/**
 * Agent 分析：从"总结文本"升级为"可验证分析"。
 *
 * 设计原则：
 * 1. 五个工具让 Agent 按需取数，只能查当前问卷；
 * 2. 每个主题必须带 evidence_ids，后端四道校验拦截伪造引用；
 * 3. 数量/比例由后端重算，不让模型算；
 * 4. 没配 API Key 时用本地分析器，功能与证据链照常可用。
 */
import * as store from './store.js'
import { collectTextAnswers, TOOL_DEFINITIONS, callTool } from './tools.js'
import { SENTIMENTS } from '../shared/analysis-schema.js'
import { validateEvidenceReport, buildAnswerMap } from './evidence.js'

const LLM_BASE_URL = (process.env.LLM_BASE_URL || 'https://tokenhub.tencentmaas.com/v1').replace(/\/$/, '')
const LLM_MODEL = process.env.LLM_MODEL || 'hy4'
const LLM_API_KEY = process.env.LLM_API_KEY || ''
const LLM_TIMEOUT = Number(process.env.LLM_TIMEOUT) || 60000
const MINORITY_THRESHOLD = 0.1 // 占比 < 10% 视为少数意见

/** Prompt：强制每条答案归属主题并报出 answerId，代表原文逐字引用 */
function buildPrompt(surveyId, textAnswers) {
  const lines = textAnswers
    .map((item) => `- ID=${item.answerId} | ${item.text}`)
    .join('\n')
  return `你是问卷开放题分析助手。你可以调用工具查询数据，但原始答案已附在下方，请直接分析。

规则：
1. 归纳 3-6 个主题，主题名不超过 10 个字；
2. 每条答案只能属于一个主题，在 assignments 中写清 answerId 与 themeName；
3. 每个主题必须列出 evidence_ids：该主题下所有 answerId 的数组（与 assignments 一致）；
4. representative_answers 必须逐字复制原始文本，禁止改写、编造；
5. sentiment 只能是 positive / negative / neutral；
6. summary 用 1-2 句话概括，不要出现原文没有的信息；
7. 给出 2-4 条可执行建议，每条绑定一个主题并引用该主题的 answerId；
8. 只输出 JSON，不要 markdown 代码块，不要解释。

输出格式：
{
  "summary": "...",
  "themes": [
    {
      "name": "主题名",
      "sentiment": "neutral",
      "evidence_ids": ["a_xxx", "a_yyy"],
      "representative_answers": ["逐字复制的原文"]
    }
  ],
  "assignments": [
    { "answerId": "a_xxx", "themeName": "主题名" }
  ],
  "recommendations": [
    { "text": "建议内容", "themeName": "关联主题", "evidence_ids": ["a_xxx"] }
  ]
}

问卷ID：${surveyId}
原始答案：
${lines}`
}

/** 调用模型，带 tools 定义；返回 message（可能是 tool_calls 或 content） */
async function callLLM(messages, useTools = true) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT)
  try {
    const body = {
      model: LLM_MODEL,
      temperature: 0,
      max_tokens: 8192,
      reasoning_effort: 'no_think',
      messages
    }
    if (useTools) body.tools = TOOL_DEFINITIONS
    const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LLM_API_KEY}` },
      body: JSON.stringify(body),
      signal: controller.signal
    })
    if (!res.ok) throw new Error(`模型接口返回 ${res.status}`)
    const data = await res.json()
    return data?.choices?.[0]?.message || {}
  } finally {
    clearTimeout(timer)
  }
}

function parseJson(content) {
  const cleaned = String(content || '').replace(/^```json\s*|\s*```$/g, '').trim()
  try { return JSON.parse(cleaned) } catch { /* 继续尝试 */ }
  const match = cleaned.match(/\{[\s\S]*\}/)
  if (match) return JSON.parse(match[0])
  throw new Error('模型输出不是合法 JSON')
}

/** 工具调用循环：模型要查数据时执行工具，回填结果，直到它给出最终 JSON */
async function analyzeWithTools(surveyId, textAnswers) {
  const messages = [
    { role: 'system', content: '你是问卷分析助手，只能分析当前问卷的数据，禁止编造回答 ID 与原文。' },
    { role: 'user', content: buildPrompt(surveyId, textAnswers) }
  ]

  for (let step = 0; step < 6; step += 1) {
    const message = await callLLM(messages, true)

    // 模型请求调用工具
    if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
      messages.push(message)
      for (const call of message.tool_calls) {
        let args = {}
        try { args = JSON.parse(call.function.arguments || '{}') } catch { /* 忽略 */ }
        const result = callTool(call.function.name, args)
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result)
        })
      }
      continue
    }

    // 模型给出最终结果
    const content = String(message.content || '').trim()
    if (!content) throw new Error('模型未返回分析结果')
    return parseJson(content)
  }
  throw new Error('工具调用超过最大轮次')
}

/** 本地分析器（无 API Key 或模型失败时兜底），同样输出 evidence_ids */
function localAnalyze(surveyId, textAnswers) {
  const groups = [
    { name: '正面评价', sentiment: 'positive', keywords: ['好', '满意', '喜欢', '快', '耐心', '方便', '认真', '棒', '赞', '充实', '惊喜', '井井有条'] },
    { name: '改进建议', sentiment: 'neutral', keywords: ['建议', '希望', '增加', '改进', '优化', '可以', '应该', '多安排'] },
    { name: '负面反馈', sentiment: 'negative', keywords: ['差', '慢', '等', '问题', '不满意', '难', '乱', '贵', '失望', '太紧', '不够', '复杂', '太长'] }
  ]

  const themesMap = new Map()
  const assignments = []
  textAnswers.forEach((item) => {
    const group = groups.find((g) => g.keywords.some((word) => item.text.includes(word))) || {
      name: '其他反馈', sentiment: 'neutral'
    }
    if (!themesMap.has(group.name)) themesMap.set(group.name, { sentiment: group.sentiment, ids: [], texts: [] })
    const entry = themesMap.get(group.name)
    entry.ids.push(item.answerId)
    if (entry.texts.length < 3) entry.texts.push(item.text)
    assignments.push({ answerId: item.answerId, themeName: group.name })
  })

  const themes = [...themesMap.entries()].map(([name, value]) => ({
    name,
    sentiment: value.sentiment,
    evidence_ids: value.ids,
    representative_answers: value.texts
  }))

  const recommendations = [...themesMap.entries()].slice(0, 3).map(([name, value]) => ({
    text: `针对「${name}」：结合用户反馈进一步优化相关安排。`,
    themeName: name,
    evidence_ids: value.ids.slice(0, 2)
  }))

  return {
    summary: `共分析 ${textAnswers.length} 条开放题回答，归纳为 ${themes.length} 个主题。`,
    themes,
    assignments,
    recommendations,
    source: 'local'
  }
}

/** 重算数量比例、少数意见、异常、限制说明 */
function buildFinalResult(raw, textAnswers) {
  const answerMap = new Map(textAnswers.map((item) => [item.answerId, item.text]))
  const total = textAnswers.length || 1

  const themes = (raw.themes || [])
    .map((theme) => {
      const count = Array.isArray(theme.evidence_ids) ? new Set(theme.evidence_ids).size : 0
      return {
        name: theme.name,
        sentiment: SENTIMENTS.includes(theme.sentiment) ? theme.sentiment : 'neutral',
        evidence_ids: theme.evidence_ids || [],
        count,
        percentage: Number(((count / total) * 100).toFixed(1)),
        representative_answers: theme.representative_answers || [],
        answers: (theme.evidence_ids || []).map((id) => ({ answerId: id, text: answerMap.get(id) })).filter((a) => a.text)
      }
    })
    .filter((theme) => theme.count > 0)
    .sort((a, b) => b.count - a.count)

  // 建议：只保留引用了真实 answerId 的（证据校验同样生效）
  const validIds = new Set(textAnswers.map((x) => x.answerId))
  const recommendations = (raw.recommendations || [])
    .map((r) => ({
      text: String(r.text || '').trim(),
      themeName: String(r.themeName || '').trim(),
      evidence_ids: (r.evidence_ids || []).filter((id) => validIds.has(id))
    }))
    .filter((r) => r.text && r.evidence_ids.length)

  const minorityOpinions = themes.filter((t) => t.percentage / 100 < MINORITY_THRESHOLD)
  const outliers = themes.filter((t) => t.count === 1)
  const limitations = [
    '仅分析开放题文本，不涉及图片、语音、视频。',
    '主题由 AI 归纳，属于分析观点，不同模型可能给出不同划分。',
    `样本量 ${textAnswers.length} 条，样本较小时比例波动较大。`,
    '情绪判断基于文本语义，可能存在误判。',
    '所有引用均经后端校验，观点可保留但证据不可伪造。'
  ]

  return {
    summary: String(raw.summary || '').trim(),
    dimension: String(raw.dimension || '').trim(),
    themes,
    recommendations,
    minority_opinions: minorityOpinions.map((t) => ({ name: t.name, count: t.count, percentage: t.percentage })),
    outliers: outliers.map((t) => ({ name: t.name, count: t.count, evidence_ids: t.evidence_ids })),
    limitations,
    meta: { totalAnswers: textAnswers.length, source: raw.source || 'ai' }
  }
}

/** 主入口：可按选择题筛选 filter = { questionId, value } */
export async function analyzeSurvey(surveyId, filter) {
  const survey = store.getSurvey(surveyId)
  if (!survey) throw Object.assign(new Error('问卷不存在'), { status: 404 })

  const textAnswers = collectTextAnswers(surveyId, filter)
  if (!textAnswers.length) throw Object.assign(new Error('该筛选条件下没有开放题文本回答'), { status: 422 })

  let raw
  let usedFallback = false
  let fallbackReason = null

  if (!LLM_API_KEY) {
    raw = localAnalyze(surveyId, textAnswers)
    usedFallback = true
  } else {
    try {
      raw = await analyzeWithTools(surveyId, textAnswers)
    } catch (error) {
      raw = localAnalyze(surveyId, textAnswers)
      usedFallback = true
      fallbackReason = error.message
    }
  }

  const final = buildFinalResult(raw, textAnswers)

  // 证据链校验：四道检查，伪造引用直接丢弃
  const answerMap = buildAnswerMap(surveyId, textAnswers)
  const { report, rejected, passed } = validateEvidenceReport(final, surveyId, answerMap)

  return {
    ...report,
    evidence_check: {
      passed,
      rejected_count: rejected.length,
      rejected: rejected.slice(0, 20)
    },
    meta: {
      ...report.meta,
      source: usedFallback ? 'local' : 'ai',
      model: usedFallback ? null : LLM_MODEL,
      fallbackReason,
      filter: filter || null
    }
  }
}

/** 继续追问：带着已有分析结果和原始回答，让模型回答并给出证据 ID */
export async function followupAnalysis(surveyId, question) {
  const survey = store.getSurvey(surveyId)
  if (!survey) throw Object.assign(new Error('问卷不存在'), { status: 404 })

  const textAnswers = collectTextAnswers(surveyId)
  if (!textAnswers.length) throw Object.assign(new Error('该问卷没有开放题文本回答'), { status: 422 })

  const lines = textAnswers
    .map((item) => `- ID=${item.answerId} | ${item.text}`)
    .join('\n')

  const messages = [
    { role: 'system', content: '你是问卷分析助手，只回答关于当前问卷的问题，禁止编造回答 ID 与原文。' },
    {
      role: 'user',
      content: `请回答这个问题：「${question}」

要求：
1. 只输出 JSON，不要 markdown；
2. 回答要基于下面的原始回答，不要编造；
3. evidence_ids 列出支撑你回答的 answerId；
4. 格式：{"answer":"...","evidence_ids":["a_xxx"]}

原始回答：
${lines}`
    }
  ]

  let raw
  if (!LLM_API_KEY) {
    raw = { answer: '未配置模型，无法追问。请配置 LLM_API_KEY 后重试。', evidence_ids: [] }
  } else {
    const message = await callLLM(messages, false)
    raw = parseJson(String(message.content || '').trim())
  }

  const answerMap = buildAnswerMap(surveyId, textAnswers)
  const validIds = (raw.evidence_ids || []).filter((id) => answerMap.has(id))
  const evidence = validIds.map((id) => ({ answerId: id, text: answerMap.get(id).text }))

  return {
    answer: String(raw.answer || '').trim(),
    evidence_ids: validIds,
    evidence,
    filtered_out: (raw.evidence_ids || []).length - validIds.length
  }
}
