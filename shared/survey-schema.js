/**
 * 统一数据契约：Survey / Answer / 导入解析
 *
 * 这个文件是问卷数据格式的唯一权威定义，后端、导入脚本和测试都从这里取规则。
 * 不依赖任何第三方库，Node 与浏览器都能直接 import。
 */

export const SCHEMA_VERSION = 1

export const QUESTION_TYPES = ['input', 'textarea', 'radio', 'checkbox']
export const TEXT_TYPES = ['input', 'textarea']
export const CHOICE_TYPES = ['radio', 'checkbox']
export const CONDITION_OPERATORS = ['eq', 'neq', 'empty', 'notEmpty']

let seq = 0
export function createId(prefix = 'a') {
  seq += 1
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}`
}

export function isEmptyValue(value) {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  )
}

/** 条件题可见性：与前端 src/utils/validate.js 保持一致 */
export function isVisible(question, model) {
  const condition = question.condition
  if (!condition || !condition.dependsOn) return true

  const actual = model?.[condition.dependsOn]
  switch (condition.operator) {
    case 'eq':
      return Array.isArray(actual) ? actual.includes(condition.value) : actual === condition.value
    case 'neq':
      return !(Array.isArray(actual) ? actual.includes(condition.value) : actual === condition.value)
    case 'empty':
      return isEmptyValue(actual)
    case 'notEmpty':
      return !isEmptyValue(actual)
    default:
      return true
  }
}

/** 问卷结构校验：返回错误文案或 null */
export function validateSurvey(payload) {
  if (!payload || typeof payload.title !== 'string' || !payload.title.trim()) {
    return '标题不能为空'
  }
  if (!Array.isArray(payload.questions)) return '题目必须是数组'

  const ids = new Set()
  const knownIds = new Set(payload.questions.map((q) => q?.id).filter(Boolean))

  for (const q of payload.questions) {
    if (!q || !q.id || !q.title) return '题目必须包含 id 与 title'
    if (ids.has(q.id)) return `题目 id 重复：${q.id}`
    ids.add(q.id)
    if (!QUESTION_TYPES.includes(q.type)) return `不支持的题型：${q.type}`

    if (CHOICE_TYPES.includes(q.type)) {
      if (!Array.isArray(q.options) || q.options.length === 0) {
        return `选择题「${q.title}」必须配置选项`
      }
      const values = new Set()
      for (const o of q.options) {
        if (!o || o.value === undefined || o.value === '') return `选择题「${q.title}」存在无效选项`
        if (values.has(o.value)) return `选择题「${q.title}」选项 value 重复：${o.value}`
        values.add(o.value)
      }
    }

    if (q.condition?.dependsOn && !knownIds.has(q.condition.dependsOn)) {
      return `题目「${q.title}」关联了不存在的题目`
    }
    if (q.condition?.operator && !CONDITION_OPERATORS.includes(q.condition.operator)) {
      return `题目「${q.title}」的关联条件不合法`
    }
  }
  return null
}

/** 发布前校验：至少一道题 */
export function validateForPublish(survey) {
  const err = validateSurvey(survey)
  if (err) return err
  if (!survey.questions.length) return '问卷至少需要有 1 道题目'
  return null
}

/**
 * 答案数据校验 + 归一化
 * @returns {{error: string} | {data: Record<string, string|string[]>}}
 */
export function validateAnswerInput(survey, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: '答案格式必须是对象' }
  }

  const questions = survey.questions || []
  const allowed = new Set(questions.map((q) => q.id))
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) return { error: `未知题目 id：${key}` }
  }

  const data = {}
  for (const q of questions) {
    const value = input[q.id]
    const empty = isEmptyValue(value)

    if (!empty) {
      if (TEXT_TYPES.includes(q.type) && typeof value !== 'string') {
        return { error: `「${q.title}」必须是文本` }
      }
      if (q.type === 'radio') {
        if (typeof value !== 'string') return { error: `「${q.title}」必须是单个选项` }
        if (!q.options.some((o) => o.value === value)) return { error: `「${q.title}」的选项值不合法` }
      }
      if (q.type === 'checkbox') {
        if (!Array.isArray(value)) return { error: `「${q.title}」必须是选项数组` }
        const valid = new Set(q.options.map((o) => o.value))
        if (value.some((v) => !valid.has(v))) return { error: `「${q.title}」包含不合法的选项` }
      }
    }

    if (q.required && isVisible(q, input) && empty) {
      return { error: `「${q.title}」为必填项` }
    }
    data[q.id] = value ?? (q.type === 'checkbox' ? [] : '')
  }
  return { data }
}

/** 统一 Answer JSON：所有入口（填写、导入、迁移）都走这里 */
export function normalizeAnswer(survey, raw, options = {}) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    schemaVersion: SCHEMA_VERSION,
    id: options.id || source.id || createId('a'),
    surveyId: survey.id,
    submittedAt: options.submittedAt ?? source.submittedAt ?? Date.now(),
    data: { ...(source.data || {}) }
  }
}

/** 把答案里的开放题抽成可分析文本 */
export function toTextAnswers(answer, survey) {
  return (survey.questions || [])
    .filter((q) => TEXT_TYPES.includes(q.type))
    .map((q) => ({
      answerId: answer.id,
      questionId: q.id,
      title: q.title,
      text: String(answer.data?.[q.id] ?? '').trim()
    }))
    .filter((item) => item.text)
}

/** 极简 CSV 解析：支持双引号包裹、引号内逗号与 "" 转义 */
export function parseCsv(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (row.length || field) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''))
}

/** CSV 宽表转答案：第一行为题目 id，每个单元格即一份答案 */
export function csvToAnswers(csvText, survey) {
  const rows = parseCsv(csvText)
  if (!rows.length) return { answers: [], errors: [{ row: 0, message: 'CSV 内容为空' }] }

  const header = rows[0].map((h) => String(h).trim())
  const validIds = new Set((survey.questions || []).map((q) => q.id))
  const unknown = header.filter((h) => !validIds.has(h))
  if (unknown.length) {
    return { answers: [], errors: [{ row: 1, message: `未知题目列：${unknown.join(', ')}` }] }
  }

  const answers = []
  const errors = []
  for (let i = 1; i < rows.length; i += 1) {
    const data = {}
    header.forEach((questionId, index) => {
      const cell = String(rows[i][index] ?? '').trim()
      if (!cell) return
      const q = survey.questions.find((item) => item.id === questionId)
      data[questionId] = q.type === 'checkbox'
        ? cell.split('|').map((v) => v.trim()).filter(Boolean)
        : cell
    })
    const result = validateAnswerInput(survey, data)
    if (result.error) {
      errors.push({ row: i + 1, message: result.error })
      continue
    }
    answers.push(normalizeAnswer(survey, { data: result.data }))
  }
  return { answers, errors }
}

/** JSON 导入：接受数组或 { answers: [] } */
export function jsonToAnswers(payload, survey) {
  const list = Array.isArray(payload) ? payload : payload?.answers
  if (!Array.isArray(list)) return { answers: [], errors: [{ row: 0, message: 'JSON 必须是数组或含 answers 数组' }] }

  const answers = []
  const errors = []
  list.forEach((item, index) => {
    const rawData = item?.data ?? item
    const result = validateAnswerInput(survey, rawData)
    if (result.error) {
      errors.push({ row: index + 1, message: result.error })
      return
    }
    answers.push(normalizeAnswer(survey, {
      data: result.data,
      id: item?.id,
      submittedAt: item?.submittedAt
    }))
  })
  return { answers, errors }
}
