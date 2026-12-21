/**
 * Agent 稳定性测试：同一组数据跑三次，主题结构应稳定、不编造。
 * 默认使用本地分析器（不需要 API Key）；配置了 LLM_API_KEY 时走真实模型。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { validateFinalAnalysis } from '../shared/analysis-schema.js'

// 必须在 import agent/store 之前设置 DB_FILE，否则会用生产库
process.env.DB_FILE = path.join(os.tmpdir(), `survey-agent-test-${Date.now()}.db`)
const { analyzeSurvey } = await import('../server/agent.js')
const store = await import('../server/store.js')

const surveyId = 's_agent_test'

const texts = [
  '工作人员很耐心，态度很好',
  '服务很周到，点个赞',
  '希望下次能多安排几场',
  '建议增加周末的场次',
  '签到排队等了很久，有点失望',
  '希望加快入场速度',
  '场地不太方便找',
  '整体很满意，喜欢这个活动'
]

store.saveSurvey({
  id: surveyId,
  title: '稳定性测试问卷',
  status: 'published',
  questions: [{ id: 'q_text', type: 'textarea', title: '建议', required: false }],
  createdAt: Date.now(),
  updatedAt: Date.now()
})
texts.forEach((text, i) => {
  store.saveAnswer({
    schemaVersion: 1,
    id: `a_test_${i}`,
    surveyId,
    submittedAt: Date.now() + i,
    data: { q_text: text }
  })
})

const textSet = new Set(texts)
const results = []

for (let run = 0; run < 3; run += 1) {
  const result = await analyzeSurvey(surveyId)
  assert.equal(validateFinalAnalysis(result).length, 0, `第 ${run + 1} 次输出不符合 Schema`)
  assert.equal(result.meta.totalAnswers, texts.length)

  const names = result.themes.map((t) => t.name)
  assert.equal(new Set(names).size, names.length, `第 ${run + 1} 次出现重复主题名`)

  const totalPercent = result.themes.reduce((sum, t) => sum + t.percentage, 0)
  assert.ok(Math.abs(totalPercent - 100) <= 1, `第 ${run + 1} 次比例总和异常：${totalPercent}`)

  result.themes.forEach((theme) => {
    assert.ok(Array.isArray(theme.evidence_ids), '主题缺少 evidence_ids')
    theme.evidence_ids.forEach((id) => {
      assert.ok(id.startsWith('a_test_'), `发现伪造回答 ID：${id}`)
    })
    theme.representative_answers.forEach((quote) => {
      const text = typeof quote === 'string' ? quote : quote.text
      assert.ok(textSet.has(text), `发现编造原文：${text}`)
    })
  })
  assert.equal(result.evidence_check.rejected_count, 0, '正常数据不应有被拒绝的引用')
  results.push(result)
}

const first = results[0].themes.map((t) => `${t.name}:${t.count}`).join('|')
const second = results[1].themes.map((t) => `${t.name}:${t.count}`).join('|')
const third = results[2].themes.map((t) => `${t.name}:${t.count}`).join('|')
assert.equal(first, second, '第二次主题结构不稳定')
assert.equal(first, third, '第三次主题结构不稳定')

console.log('Agent 稳定性测试通过：三次主题结构一致，无编造原文，比例总和正常。')
console.log('示例主题结构：', first)
store.close()
