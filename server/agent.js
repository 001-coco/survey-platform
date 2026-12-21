/**
 * Agent 分析第一版：归纳开放题主题。
 *
 * 设计原则：
 * 1. AI 只负责"判断每条答案属于哪个主题"，数字由后端重算，避免算错；
 * 2. 代表原文必须逐字存在于原始答案中，否则丢弃，避免编造；
 * 3. 没配置 API Key 时用本地启发式分析器，保证功能可用、页面可见。
 */
import * as store from './store.js'
import { TEXT_TYPES } from '../shared/survey-schema.js'
import { validateRawAnalysis, validateFinalAnalysis, SENTIMENTS } from '../shared/analysis-schema.js'

const LLM_BASE_URL = (process.env.LLM_BASE_URL || 'https://tokenhub.tencentmaas.com/v1').replace(/\/$/, '')
const LLM_MODEL = process.env.LLM_MODEL || 'hy4'
const LLM_API_KEY = process.env.LLM_API_KEY || ''
const LLM_TIMEOUT = Number(process.env.LLM_TIMEOUT) || 60000

/** 收集开放题答案：{ answerId, text } */
function collectTextAnswers(survey) {
  const questions = (survey.questions || []).filter((q) => TEXT_TYPES.includes(q.type))
  if (!questions.length) return []

  const ids = new Set(questions.map((q) => q.id))
  return store.listAnswers(survey.id)
    .flatMap((answer) =>
      questions.map((q) => ({
        answerId: answer.id,
        questionId: q.id,
        text: String(answer.data?.[q.id] ?? '').trim()
      }))
    )
    .filter((item) => ids.has(item.questionId) && item.text)
}

/** 把 AI 的原始输出重算成干净结果：这是"可验证"的核心 */
function buildFinalResult(raw, textAnswers) {
  const answerMap = new Map(textAnswers.map((item) => [item.answerId, item.text]))

  // 1. 只保留真实存在的 answerId 归属
  const assignments = (raw.assignments || []).filter((a) => answerMap.has(a.answerId))
  const themeNames = new Set((raw.themes || []).map((t) => t.name))
  const validAssignments = assignments.filter((a) => themeNames.has(a.themeName))

  // 2. 按归属重算数量与比例（分母 = 有效开放题条数）
  const counted = new Map()
  validAssignments.forEach((a) => counted.set(a.themeName, (counted.get(a.themeName) || 0) + 1))
  const total = textAnswers.length || 1

  // 3. 代表原文逐字核对：不在原始答案里的直接丢弃
  const allTexts = new Set(textAnswers.map((item) => item.text))
  const themes = (raw.themes || [])
    .map((theme) => {
      // 该类别下全部原始回答，逐条可核对
      const answers = validAssignments
        .filter((a) => a.themeName === theme.name)
        .map((a) => ({ answerId: a.answerId, text: answerMap.get(a.answerId) }))
      return {
        name: theme.name,
        count: counted.get(theme.name) || 0,
        percentage: Number((((counted.get(theme.name) || 0) / total) * 100).toFixed(1)),
        sentiment: SENTIMENTS.includes(theme.sentiment) ? theme.sentiment : 'neutral',
        representative_answers: (theme.representative_answers || []).filter((text) => allTexts.has(text)).slice(0, 3),
        answers
      }
    })
    .filter((theme) => theme.count > 0)
    .sort((a, b) => b.count - a.count)

  return {
    summary: String(raw.summary || '').trim(),
    dimension: String(raw.dimension || '').trim(),
    themes,
    meta: {
      totalAnswers: textAnswers.length,
      assignedAnswers: validAssignments.length,
      source: raw.source || 'ai'
    }
  }
}

/** Prompt：要求低随机、固定主题数、原文逐字引用 */
function buildPrompt(textAnswers) {
  const lines = textAnswers.map((item) => `- ID=${item.answerId} | ${item.text}`).join('\n')
  return `你是问卷开放题分析助手。请严格按以下规则分析用户反馈：

规则：
1. 归纳 3-6 个主题，主题名不超过 10 个字；
2. 每条答案只能属于一个主题，在 assignments 中写清 answerId 与 themeName；
3. representative_answers 必须逐字复制下面的原始文本，禁止改写、编造、补充；
4. sentiment 只能是 positive / negative / neutral 之一；
5. summary 用 1-2 句话概括，不要出现原文里没有的信息；
6. 只输出 JSON，不要 markdown 代码块，不要任何解释。

输出格式：
{
  "summary": "...",
  "themes": [
    { "name": "主题名", "sentiment": "positive", "representative_answers": ["原始文本"] }
  ],
  "assignments": [
    { "answerId": "a_xxx", "themeName": "主题名" }
  ]
}

原始答案：
${lines}`
}

/** 调用 OpenAI 兼容接口（hy4 flash 走腾讯云 TokenHub） */
async function callLLM(prompt) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT)
  try {
    const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${LLM_API_KEY}`
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: 0,
        max_tokens: 8192,
        reasoning_effort: 'no_think',
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }]
      }),
      signal: controller.signal
    })
    if (!res.ok) throw new Error(`模型接口返回 ${res.status}`)
    const body = await res.json()
    const message = body?.choices?.[0]?.message || {}
    const content = String(message.content || '').trim()
    if (!content) throw new Error('模型未返回内容')
    const cleaned = content.replace(/^```json\s*|\s*```$/g, '').trim()
    try {
      return JSON.parse(cleaned)
    } catch {
      const match = cleaned.match(/\{[\s\S]*\}/)
      if (match) return JSON.parse(match[0])
      throw new Error('模型输出不是合法 JSON')
    }
  } finally {
    clearTimeout(timer)
  }
}

/** 本地启发式兜底：没配 API Key 时用，主题和原文都来自真实数据 */
function localAnalyze(textAnswers) {
  const groups = [
    { name: '正面评价', sentiment: 'positive', keywords: ['好', '满意', '喜欢', '快', '耐心', '方便', '认真', '棒', '赞'] },
    { name: '改进建议', sentiment: 'neutral', keywords: ['建议', '希望', '增加', '改进', '优化', '可以', '应该'] },
    { name: '负面反馈', sentiment: 'negative', keywords: ['差', '慢', '等', '问题', '不满意', '难', '乱', '贵', '失望'] }
  ]

  const assignments = []
  const repMap = new Map()
  textAnswers.forEach((item) => {
    const group = groups.find((g) => g.keywords.some((word) => item.text.includes(word))) || {
      name: '其他反馈', sentiment: 'neutral'
    }
    assignments.push({ answerId: item.answerId, themeName: group.name })
    if (!repMap.has(group.name)) repMap.set(group.name, { sentiment: group.sentiment, texts: [] })
    if (repMap.get(group.name).texts.length < 3) repMap.get(group.name).texts.push(item.text)
  })

  const themes = [...repMap.entries()].map(([name, value]) => ({
    name,
    sentiment: value.sentiment,
    representative_answers: value.texts
  }))

  return {
    summary: `共分析 ${textAnswers.length} 条开放题回答，归纳为 ${themes.length} 个主题。`,
    themes,
    assignments,
    source: 'local'
  }
}

/** 主入口：分析某份问卷的开放题 */
export async function analyzeSurvey(surveyId) {
  const survey = store.getSurvey(surveyId)
  if (!survey) throw Object.assign(new Error('问卷不存在'), { status: 404 })

  const textAnswers = collectTextAnswers(survey)
  if (!textAnswers.length) throw Object.assign(new Error('该问卷没有开放题文本回答'), { status: 422 })

  let raw
  let usedFallback = false
  if (!LLM_API_KEY) {
    raw = localAnalyze(textAnswers)
    usedFallback = true
  } else {
    try {
      raw = await callLLM(buildPrompt(textAnswers))
      const errors = validateRawAnalysis(raw)
      if (errors.length) throw new Error(`模型输出格式错误：${errors[0]}`)
    } catch (error) {
      raw = localAnalyze(textAnswers)
      usedFallback = true
      raw.fallbackReason = error.message
    }
  }

  const final = buildFinalResult(raw, textAnswers)
  const errors = validateFinalAnalysis(final)
  if (errors.length) throw new Error(`分析结果校验失败：${errors[0]}`)

  return {
    ...final,
    meta: {
      ...final.meta,
      source: usedFallback ? 'local' : 'ai',
      model: usedFallback ? null : LLM_MODEL,
      fallbackReason: raw.fallbackReason || null
    }
  }
}
