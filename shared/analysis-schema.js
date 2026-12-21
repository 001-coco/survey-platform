/**
 * 分析结果 Schema：对外输出结构 + 校验函数。
 * 与 Pydantic 等价的轻量实现，零依赖，前后端都能用。
 */

export const SENTIMENTS = ['positive', 'negative', 'neutral']

export const ANALYSIS_SCHEMA = {
  type: 'object',
  required: ['summary', 'themes'],
  properties: {
    summary: { type: 'string' },
    themes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'count', 'percentage', 'sentiment', 'evidence_ids', 'representative_answers'],
        properties: {
          name: { type: 'string' },
          count: { type: 'number' },
          percentage: { type: 'number' },
          sentiment: { enum: SENTIMENTS },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          representative_answers: { type: 'array', items: { type: 'string' } }
        }
      }
    }
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** 校验 AI 的原始输出：只检查形状，业务字段由 agent 层重算 */
export function validateRawAnalysis(payload) {
  const errors = []
  if (!isObject(payload)) return ['根节点必须是对象']
  if (typeof payload.summary !== 'string') errors.push('summary 必须是字符串')
  if (!Array.isArray(payload.themes)) {
    errors.push('themes 必须是数组')
    return errors
  }

  payload.themes.forEach((theme, index) => {
    if (!isObject(theme)) {
      errors.push(`themes[${index}] 必须是对象`)
      return
    }
    if (typeof theme.name !== 'string' || !theme.name.trim()) errors.push(`themes[${index}].name 不能为空`)
    if (!Array.isArray(theme.evidence_ids)) {
      errors.push(`themes[${index}].evidence_ids 必须是数组`)
    } else if (theme.evidence_ids.some((id) => typeof id !== 'string')) {
      errors.push(`themes[${index}].evidence_ids 必须为字符串数组`)
    }
    if (!Array.isArray(theme.representative_answers)) {
      errors.push(`themes[${index}].representative_answers 必须是数组`)
    } else if (theme.representative_answers.some((a) => {
      const text = typeof a === 'string' ? a : a?.text
      return typeof text !== 'string'
    })) {
      errors.push(`themes[${index}].representative_answers 必须为字符串或含 text 的对象`)
    }
    if (!SENTIMENTS.includes(theme.sentiment)) {
      errors.push(`themes[${index}].sentiment 必须是 ${SENTIMENTS.join(' / ')}`)
    }
    if (!Array.isArray(payload.assignments)) {
      errors.push('assignments 必须是数组')
    } else {
      payload.assignments.forEach((item, i) => {
        if (!isObject(item) || typeof item.answerId !== 'string' || typeof item.themeName !== 'string') {
          errors.push(`assignments[${i}] 格式错误`)
        }
      })
    }
  })
  return errors
}

/** 校验最终对外输出 */
export function validateFinalAnalysis(payload) {
  const errors = validateRawAnalysis({ ...payload, assignments: [] })
  if (!Array.isArray(payload.themes)) return errors

  const totalPercent = payload.themes.reduce((sum, t) => sum + (Number(t.percentage) || 0), 0)
  if (payload.themes.length && Math.abs(totalPercent - 100) > 1) {
    errors.push(`主题比例总和应接近 100，实际 ${totalPercent}`)
  }
  return errors
}
