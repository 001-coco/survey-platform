/**
 * 证据校验：拦截伪造引用。
 *
 * 四道校验：
 * 1. 回答 ID 是否存在于当前问卷
 * 2. 引用文字是否与原文逐字一致
 * 3. 数量是否等于去重后的引用数
 * 4. 是否引用了其他问卷的回答（按 surveyId 隔离）
 */
import * as store from './store.js'

/**
 * 校验单个主题，返回清洗后的主题 + 被拒绝的引用记录。
 * 不抛异常——伪造引用直接丢弃，报告继续生成。
 */
export function validateThemeEvidence(theme, ctx) {
  const { answerMap, surveyId } = ctx
  const rejected = []
  const evidenceIds = Array.isArray(theme.evidence_ids) ? theme.evidence_ids : []

  // 校验 1 & 4：ID 必须存在，且属于当前问卷
  const validIds = []
  const seen = new Set()
  for (const rawId of evidenceIds) {
    const id = String(rawId || '')
    if (seen.has(id)) {
      rejected.push({ type: 'duplicate_id', value: id, reason: '重复引用' })
      continue
    }
    seen.add(id)

    const record = answerMap.get(id)
    if (!record) {
      rejected.push({ type: 'unknown_id', value: id, reason: '回答 ID 不存在' })
      continue
    }
    if (record.surveyId !== surveyId) {
      rejected.push({ type: 'cross_survey', value: id, reason: '引用了其他问卷的回答' })
      continue
    }
    validIds.push(id)
  }

  // 校验 2：代表原文必须逐字存在于该主题引用的回答中
  const quoted = Array.isArray(theme.representative_answers) ? theme.representative_answers : []
  const quotedItems = []
  for (const q of quoted) {
    const text = typeof q === 'string' ? q : q?.text
    const qid = typeof q === 'object' ? q.answerId : undefined
    const match = validIds.some((id) => answerMap.get(id).text === text)
    if (!match) {
      rejected.push({ type: 'fake_quote', value: text, reason: '引用文字与原文不符' })
      continue
    }
    quotedItems.push({ answerId: qid && validIds.includes(qid) ? qid : validIds.find((id) => answerMap.get(id).text === text), text })
  }

  // 校验 3：数量必须等于去重后的有效引用数
  const claimedCount = Number(theme.count)
  const actualCount = validIds.length
  if (Number.isFinite(claimedCount) && claimedCount !== actualCount) {
    rejected.push({ type: 'count_mismatch', value: claimedCount, expected: actualCount, reason: '数量与引用数不匹配' })
  }

  return {
    theme: {
      ...theme,
      evidence_ids: validIds,
      count: actualCount,
      representative_answers: quotedItems
    },
    rejected
  }
}

/** 全局校验：报告的所有引用都过一遍 */
export function validateEvidenceReport(report, surveyId, answerMap) {
  const ctx = { surveyId, answerMap }
  const rejected = []
  const themes = (report.themes || []).map((theme) => {
    const result = validateThemeEvidence(theme, ctx)
    rejected.push(...result.rejected.map((r) => ({ ...r, theme: theme.name })))
    return result.theme
  })

  return {
    report: { ...report, themes },
    rejected,
    passed: rejected.length === 0
  }
}

/** 构造 answerMap：answerId -> { surveyId, text } */
export function buildAnswerMap(surveyId, answers) {
  const map = new Map()
  for (const a of answers) {
    map.set(a.answerId, { surveyId, text: a.text, questionId: a.questionId, questionTitle: a.questionTitle })
  }
  return map
}
