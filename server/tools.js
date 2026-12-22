/**
 * Agent 可用的五个工具：全部强制带 surveyId，只能查当前问卷。
 * 纯函数实现，不依赖模型；模型通过 function calling 或 prompt 决定调用哪个。
 */
import * as store from './store.js'
import { TEXT_TYPES } from '../shared/survey-schema.js'

/** 工具描述（OpenAI function calling 格式） */
export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'get_survey_schema',
      description: '获取当前问卷的题目结构，确认有哪些开放题',
      parameters: {
        type: 'object',
        properties: { surveyId: { type: 'string' } },
        required: ['surveyId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_answers',
      description: '获取当前问卷的全部开放题答案，每条带 answerId',
      parameters: {
        type: 'object',
        properties: { surveyId: { type: 'string' } },
        required: ['surveyId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_answer',
      description: '按 answerId 获取单条答案原文',
      parameters: {
        type: 'object',
        properties: {
          surveyId: { type: 'string' },
          answerId: { type: 'string' }
        },
        required: ['surveyId', 'answerId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_answers',
      description: '按关键词搜索当前问卷中包含该词的答案',
      parameters: {
        type: 'object',
        properties: {
          surveyId: { type: 'string' },
          keyword: { type: 'string' }
        },
        required: ['surveyId', 'keyword']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'aggregate_answers',
      description: '统计答案总数与开放题数',
      parameters: {
        type: 'object',
        properties: { surveyId: { type: 'string' } },
        required: ['surveyId']
      }
    }
  }
]

/** 按选择题筛选答案：filter = { questionId, value } */
export function filterAnswersByChoice(answers, filter) {
  if (!filter || !filter.questionId || filter.value === undefined || filter.value === '') return answers
  return answers.filter((answer) => {
    const v = answer.data?.[filter.questionId]
    return Array.isArray(v) ? v.includes(filter.value) : v === filter.value
  })
}

/** 收集某问卷的开放题答案（带 answerId 与题目标题），可按选择题筛选 */
function collectTextAnswers(surveyId, filter) {
  const survey = store.getSurvey(surveyId)
  if (!survey) return []
  const questions = (survey.questions || []).filter((q) => TEXT_TYPES.includes(q.type))
  const byId = new Map(questions.map((q) => [q.id, q]))
  const all = store.listAnswers(surveyId)
  const selected = filterAnswersByChoice(all, filter)
  return selected
    .flatMap((answer) =>
      questions.map((q) => ({
        answerId: answer.id,
        questionId: q.id,
        questionTitle: q.title,
        text: String(answer.data?.[q.id] ?? '').trim()
      }))
    )
    .filter((item) => byId.has(item.questionId) && item.text)
}

/** 工具实现表 */
export const TOOL_HANDLERS = {
  get_survey_schema(surveyId) {
    const survey = store.getSurvey(surveyId)
    if (!survey) return { error: '问卷不存在' }
    return {
      surveyId: survey.id,
      title: survey.title,
      questions: (survey.questions || []).map((q) => ({
        id: q.id,
        type: q.type,
        title: q.title,
        required: !!q.required
      }))
    }
  },

  get_answers(surveyId) {
    return { surveyId, answers: collectTextAnswers(surveyId) }
  },

  get_answer(surveyId, answerId) {
    const answer = store.getAnswer(answerId)
    if (!answer || answer.surveyId !== surveyId) return { error: '回答不存在或不属于该问卷' }
    return { surveyId, answerId, text: answer.data }
  },

  search_answers(surveyId, keyword) {
    const answers = collectTextAnswers(surveyId).filter((item) => item.text.includes(String(keyword || '')))
    return { surveyId, keyword, count: answers.length, answers }
  },

  aggregate_answers(surveyId) {
    const answers = collectTextAnswers(surveyId)
    return { surveyId, total: answers.length, byQuestion: answers.reduce((acc, a) => {
      acc[a.questionTitle] = (acc[a.questionTitle] || 0) + 1
      return acc
    }, {}) }
  }
}

/** 统一调用入口：模型给出 name + arguments，这里执行 */
export function callTool(name, args) {
  const handler = TOOL_HANDLERS[name]
  if (!handler) return { error: `未知工具：${name}` }
  if (!args || !args.surveyId) return { error: '缺少 surveyId' }
  return handler(args.surveyId, args.answerId, args.keyword)
}

export { collectTextAnswers }
