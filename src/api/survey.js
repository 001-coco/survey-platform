import request from './request'

/** 问卷列表（分页 + 搜索 + 状态筛选） */
export function getSurveyList(params) {
  return request.get('/surveys', { params })
}

export function getSurvey(id) {
  return request.get(`/surveys/${id}`)
}

export function createSurvey(data) {
  return request.post('/surveys', data)
}

export function updateSurvey(id, data) {
  return request.put(`/surveys/${id}`, data)
}

export function deleteSurvey(id) {
  return request.delete(`/surveys/${id}`)
}

/** 发布 / 停止（后端做状态翻转） */
export function togglePublish(id) {
  return request.post(`/surveys/${id}/publish`)
}

export function getAnswers(id) {
  return request.get(`/surveys/${id}/answers`)
}

export function getStats(id) {
  return request.get(`/surveys/${id}/stats`)
}

/** 开放题原始数据视图 */
export function getAnalysis(id) {
  return request.get(`/surveys/${id}/analysis`)
}

/** AI 分析：可按选择题筛选，模型调用较慢，单独放宽超时 */
export function runAnalysis(surveyId, filter) {
  return request.post('/analyze', { surveyId, filter }, { timeout: 120000 })
}

/** 对分析结果继续追问 */
export function followupAnalysis(surveyId, question) {
  return request.post('/analyze/followup', { surveyId, question }, { timeout: 120000 })
}

/** 导入测试数据：format 为 csv 时直接发送原始文本 */
export function importAnswers(id, payload, format = 'json') {
  if (format === 'csv') {
    return request.post(`/surveys/${id}/answers/import`, payload, {
      headers: { 'Content-Type': 'text/csv' }
    })
  }
  return request.post(`/surveys/${id}/answers/import`, payload)
}

/* ------- 填写端公开接口（不带 token，走 /api/public） ------- */
export function getPublicSurvey(id) {
  return request.get(`/public/surveys/${id}`)
}

export function submitAnswer(id, data) {
  return request.post(`/surveys/${id}/answers`, { data })
}
