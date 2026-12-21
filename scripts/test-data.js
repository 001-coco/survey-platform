/**
 * 数据层测试：统一格式、校验、CSV 解析、SQLite 往返。
 * 不依赖测试框架，使用 node:assert。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import {
  validateSurvey,
  validateForPublish,
  validateAnswerInput,
  normalizeAnswer,
  toTextAnswers,
  parseCsv,
  csvToAnswers,
  jsonToAnswers
} from '../shared/survey-schema.js'

process.env.DB_FILE = path.join(os.tmpdir(), `survey-test-${Date.now()}.db`)
const store = await import('../server/store.js')

const survey = {
  id: 's_test',
  title: '测试问卷',
  status: 'published',
  questions: [
    { id: 'q_text', type: 'textarea', title: '建议', required: true, condition: null },
    { id: 'q_show', type: 'radio', title: '是否参加', required: false, condition: null, options: [
      { label: '是', value: 'yes' }, { label: '否', value: 'no' }
    ] },
    { id: 'q_hidden', type: 'input', title: '补充', required: true, condition: {
      dependsOn: 'q_show', operator: 'eq', value: 'yes'
    } },
    { id: 'q_multi', type: 'checkbox', title: '渠道', required: false, condition: null, options: [
      { label: '微信', value: 'wx' }, { label: '海报', value: 'poster' }
    ] }
  ]
}

assert.equal(validateSurvey(survey), null)
assert.equal(validateForPublish({ ...survey, questions: [] }), '问卷至少需要有 1 道题目')
assert.match(validateSurvey({ ...survey, questions: [survey.questions[0], survey.questions[0]] }), /重复/)

const okResult = validateAnswerInput(survey, { q_text: '服务很好', q_show: 'no', q_multi: ['wx', 'poster'] })
assert.equal(okResult.error, undefined)
assert.equal(okResult.data.q_hidden, '')

assert.match(validateAnswerInput(survey, { q_text: '', q_show: 'no' }).error, /必填/)
assert.match(validateAnswerInput(survey, { q_text: '好', q_show: 'maybe' }).error, /不合法/)
assert.match(validateAnswerInput(survey, { q_text: '好', q_unknown: 'x' }).error, /未知题目/)

const answer = normalizeAnswer(survey, { data: okResult.data })
assert.equal(answer.schemaVersion, 1)
assert.equal(answer.surveyId, 's_test')
assert.ok(answer.id.startsWith('a_'))
assert.equal(toTextAnswers(answer, survey)[0].text, '服务很好')

const rows = parseCsv('q_text,q_show\r\n"含,逗号",yes\r\n普通文本,no\r\n')
assert.equal(rows.length, 3)
assert.equal(rows[1][0], '含,逗号')

const csvResult = csvToAnswers('q_text,q_show,q_multi\n"很好,真的",no,"wx|poster"\n普通,no,\n', survey)
assert.equal(csvResult.answers.length, 2)
assert.equal(csvResult.errors.length, 0)
assert.deepEqual(csvResult.answers[0].data.q_multi, ['wx', 'poster'])
assert.match(csvToAnswers('q_text,q_show\n很好,yes\n', survey).errors[0].message, /必填/)
assert.equal(csvToAnswers('q_bad,x\nfoo,bar\n', survey).errors[0].message.includes('未知题目列'), true)

const jsonResult = jsonToAnswers([{ data: { q_text: 'JSON 导入', q_show: 'no' } }], survey)
assert.equal(jsonResult.answers.length, 1)
assert.equal(jsonResult.answers[0].data.q_text, 'JSON 导入')

store.saveSurvey(survey)
store.saveAnswers(csvResult.answers)
assert.equal(store.listSurveys().length, 1)
assert.equal(store.countAnswers('s_test'), 2)
assert.equal(store.listAnswers('s_test')[0].data.q_text, '很好,真的')
store.close()

console.log('数据层测试通过：8 组断言，SQLite 往返正常。')
