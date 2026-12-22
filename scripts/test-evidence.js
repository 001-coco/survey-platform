/**
 * 证据校验测试集：6 个用例 = 5 种幻觉 + 1 个正常。
 * 每个用例打印自己的结果，跑一次就能看清全部。
 */
import assert from 'node:assert/strict'
import { validateThemeEvidence, buildAnswerMap } from '../server/evidence.js'

const surveyId = 's_current'
const otherSurveyId = 's_other'

// 真实花名册：校验函数判断“真假”的唯一依据
const answerMap = buildAnswerMap(surveyId, [
  { answerId: 'a_1', surveyId, text: '工作人员很耐心', questionId: 'q', questionTitle: '建议' },
  { answerId: 'a_2', surveyId, text: '希望增加场次', questionId: 'q', questionTitle: '建议' },
  { answerId: 'a_3', surveyId, text: '场地有点难找', questionId: 'q', questionTitle: '建议' }
])
answerMap.set('a_999', { surveyId: otherSurveyId, text: '别的问卷的回答', questionId: 'q', questionTitle: '建议' })

const ctx = { surveyId, answerMap }
const hasType = (rejected, type) => rejected.some((r) => r.type === type)

const cases = [
  {
    name: '案例1：引用不存在的 ID（幻觉：编造答案编号）',
    theme: { name: 't1', count: 2, evidence_ids: ['a_1', 'unexistence'], representative_answers: ['工作人员很耐心'] },
    expect: (r) => hasType(r.rejected, 'unknown_id'),
    expectText: '应拦截 unknown_id'
  },
  {
    name: '案例2：引用文字与原文不符（幻觉：编造原文）',
    theme: { name: 't2', count: 1, evidence_ids: ['a_1'], representative_answers: ['工作人员非常耐心且超级棒'] },
    expect: (r) => hasType(r.rejected, 'fake_quote'),
    expectText: '应拦截 fake_quote'
  },
  {
    name: '案例3：数量与引用数不匹配（幻觉：乱报数量）',
    theme: { name: 't3', count: 99, evidence_ids: ['a_1', 'a_2'], representative_answers: [] },
    expect: (r) => hasType(r.rejected, 'count_mismatch'),
    expectText: '应拦截 count_mismatch'
  },
  {
    name: '案例4：引用其他问卷的回答（幻觉：跨问卷取证）',
    theme: { name: 't4', count: 1, evidence_ids: ['a_999'], representative_answers: [] },
    expect: (r) => hasType(r.rejected, 'cross_survey'),
    expectText: '应拦截 cross_survey'
  },
  {
    name: '案例5：重复引用（幻觉：同一回答数两次）',
    theme: { name: 't5', count: 2, evidence_ids: ['a_1', 'a_1'], representative_answers: ['工作人员很耐心'] },
    expect: (r, out) => hasType(r.rejected, 'duplicate_id') && out.theme.evidence_ids.length === 1,
    expectText: '应拦截 duplicate_id 且去重'
  },
  {
    name: '案例6：正常引用（对照组：不该被拦）',
    theme: { name: 'normal', count: 2, evidence_ids: ['a_1', 'a_2'], representative_answers: ['工作人员很耐心', '希望增加场次'] },
    expect: (r) => r.rejected.length === 0 && r.theme.count === 2,
    expectText: '应放行，rejected 为空'
  }
]

let passed = 0
for (const item of cases) {
  const out = validateThemeEvidence(item.theme, ctx)
  const ok = item.expect(out, out)
  assert.ok(ok, `${item.name}：${item.expectText}`)
  const types = out.rejected.map((r) => r.type).join(', ') || '无'
  console.log(`✓ ${item.name}`)
  console.log(`    拦截类型：${types}｜最终 evidence_ids：[${out.theme.evidence_ids.join(', ')}]`)
  passed += 1
}

console.log(`\n全部通过：${passed}/6 个用例（5 种幻觉全部拦截，正常用例放行）。`)
