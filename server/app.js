/**
 * Express 应用本体：只负责「定义路由」，不负责「监听端口」。
 *
 * 这样做是为了让同一份代码能跑在两种环境：
 *   1. 本地 / 长驻服务器 → server/index.js 里 app.listen()
 *   2. Vercel Serverless → api/index.js 里作为函数导出
 *
 * 接口一览：
 *   POST   /api/auth/login
 *   POST   /api/auth/refresh
 *   GET    /api/surveys?page&size&keyword&status
 *   POST   /api/surveys
 *   GET    /api/surveys/:id
 *   PUT    /api/surveys/:id
 *   DELETE /api/surveys/:id
 *   POST   /api/surveys/:id/publish
 *   POST   /api/surveys/:id/answers
 *   GET    /api/surveys/:id/answers
 *   GET    /api/surveys/:id/stats
 *   GET    /api/surveys/:id/analysis
 *   POST   /api/surveys/:id/answers/import
 *   POST   /api/analyze
 *   GET    /api/public/surveys/:id
 */
import express from 'express'
import cors from 'cors'
import crypto from 'node:crypto'
import * as store from './store.js'
import { analyzeSurvey, followupAnalysis } from './agent.js'
import {
  TEXT_TYPES,
  validateSurvey,
  validateForPublish,
  validateAnswerInput,
  normalizeAnswer,
  toTextAnswers,
  csvToAnswers,
  jsonToAnswers
} from '../shared/survey-schema.js'

const DEFAULT_USERS = [{ id: 'u1', username: 'admin', password: 'admin123', role: 'admin' }]

/* ---------------- 鉴权：手写极简 JWT ---------------- */
const SECRET = 'mini-survey-secret'
const TOKEN_TTL = 1000 * 60 * 60 * 24 // refreshToken 24h
const ACCESS_TTL = 1000 * 60 * 2      // accessToken 只给 2 分钟：方便复现「过期 → 401 → 无感刷新」，演示时不用等太久

function base64url(str) {
  return Buffer.from(str).toString('base64url')
}

function signToken(payload, ttl = TOKEN_TTL) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = base64url(JSON.stringify({ ...payload, exp: Date.now() + ttl }))
  const signature = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url')
  return `${header}.${body}.${signature}`
}

function verifyToken(token) {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, body, signature] = parts
  const expected = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url')
  if (expected !== signature) return null // 签名不符，拒绝
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8'))
    if (payload.exp < Date.now()) return null // 过期
    return payload
  } catch {
    return null
  }
}

/** 鉴权中间件：注意这里解析出 userId 后，后续所有查询都会带上归属校验，防越权 */
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || ''
  const token = authHeader.replace(/^Bearer\s+/i, '')
  const payload = verifyToken(token)
  // typ 必须是 access：防止把 refreshToken 直接当接口凭证用
  if (!payload || payload.typ !== 'access') return res.status(401).json({ code: 401, message: '未登录或登录已过期' })
  req.user = payload
  next()
}

/* ---------------- 工具 ---------------- */
const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

function ok(res, data) {
  res.json({ code: 0, data, message: 'ok' })
}
function fail(res, message, code = 400, status = 400) {
  res.status(status).json({ code, message })
}

/* ---------------- 应用 ---------------- */
const app = express()
/* CORS 白名单：ALLOWED_ORIGINS=https://xxx.pages.dev,http://localhost:5173
   支持 *.pages.dev 这种通配；不配置时放开（方便本地开发和 curl 调试）
   注意：前后端同域部署（Vercel 单项目）时根本不存在跨域，这一段只是为了兼容前后端分开部署 */
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true)             // 同源请求 / curl
    if (!ALLOWED_ORIGINS.length) return callback(null, true) // 未配置：不限制
    const allowed = ALLOWED_ORIGINS.some((rule) =>
      rule.startsWith('*.') ? origin.endsWith(rule.slice(1)) : rule === origin
    )
    callback(allowed ? null : new Error('Not allowed by CORS'), allowed)
  }
}))
/* 请求体解析：
   Vercel 这类 Serverless 平台会先把 body 解析好挂在 req.body 上，
   此时再让 express.json() 去读同一个流会报错（返回 500），所以先判断一下。
   本地 Node / 自己的服务器走正常的 express.json()。 */
const jsonParser = express.json({ limit: '2mb' })
app.use((req, res, next) => {
  if (req.body && typeof req.body === 'object') return next()
  return jsonParser(req, res, next)
})

/* 登录 */
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {}
  const user = DEFAULT_USERS.find((u) => u.username === username && u.password === password)
  if (!user) return fail(res, '用户名或密码错误', 401, 401)

  // 双 token：access 短（2 分钟）、refresh 长（24h）
  const token = signToken({ userId: user.id, username: user.username, role: user.role, typ: 'access' }, ACCESS_TTL)
  const refreshToken = signToken({ userId: user.id, typ: 'refresh' }, TOKEN_TTL)
  ok(res, { token, refreshToken, user: { id: user.id, username: user.username, role: user.role } })
})

/* 用 refreshToken 换新的 accessToken（401 后前端自动调用，对用户无感） */
app.post('/api/auth/refresh', (req, res) => {
  const payload = verifyToken(req.body?.refreshToken)
  if (!payload || payload.typ !== 'refresh') return fail(res, '登录已过期，请重新登录', 401, 401)

  const user = DEFAULT_USERS.find((u) => u.id === payload.userId)
  if (!user) return fail(res, '用户不存在', 401, 401)

  const token = signToken({ userId: user.id, username: user.username, role: user.role, typ: 'access' }, ACCESS_TTL)
  ok(res, { token })
})

/* 问卷列表：分页 + 关键词 + 状态筛选 */
app.get('/api/surveys', authMiddleware, (req, res) => {
  const { page = '1', size = '10', keyword = '', status = '' } = req.query
  let list = store.listSurveys().filter((s) => s.creatorId === req.user.userId)

  if (keyword) list = list.filter((s) => s.title.includes(keyword))
  if (status) list = list.filter((s) => s.status === status)

  const total = list.length
  const start = (Number(page) - 1) * Number(size)
  const paged = list
    .slice(start, start + Number(size))
    .map((s) => ({ ...s, answerCount: store.countAnswers(s.id) }))

  ok(res, { list: paged, total, page: Number(page), size: Number(size) })
})

/* 创建 */
app.post('/api/surveys', authMiddleware, (req, res) => {
  const err = validateSurvey(req.body)
  if (err) return fail(res, err, 422)

  const survey = {
    id: uid('s'),
    title: req.body.title,
    desc: req.body.desc || '',
    status: 'draft', // draft | published | stopped
    questions: req.body.questions || [],
    creatorId: req.user.userId,
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  store.saveSurvey(survey)
  ok(res, survey)
})

/* 详情（问卷本身，后台编辑用） */
app.get('/api/surveys/:id', authMiddleware, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)
  ok(res, survey)
})

/* 更新 */
app.put('/api/surveys/:id', authMiddleware, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  const err = validateSurvey({ ...survey, ...req.body })
  if (err) return fail(res, err, 422)

  Object.assign(survey, {
    title: req.body.title ?? survey.title,
    desc: req.body.desc ?? survey.desc,
    questions: req.body.questions ?? survey.questions,
    updatedAt: Date.now()
  })
  store.saveSurvey(survey)
  ok(res, survey)
})

/* 删除（连同答卷一起删） */
app.delete('/api/surveys/:id', authMiddleware, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  store.deleteSurvey(req.params.id)
  ok(res, null)
})

/* 发布 / 停止 */
app.post('/api/surveys/:id/publish', authMiddleware, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  if (survey.status !== 'published') {
    const err = validateForPublish(survey)
    if (err) return fail(res, err, 422)
  }
  survey.status = survey.status === 'published' ? 'stopped' : 'published'
  survey.updatedAt = Date.now()
  store.saveSurvey(survey)
  ok(res, survey)
})

/* 提交答卷（公开接口，无需登录） */
app.post('/api/surveys/:id/answers', (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey) return fail(res, '问卷不存在', 404, 404)
  if (survey.status !== 'published') return fail(res, '问卷未发布或已停止', 403, 403)

  const { error, data } = validateAnswerInput(survey, req.body?.data || {})
  if (error) return fail(res, error, 422)

  const answer = normalizeAnswer(survey, { data })
  store.saveAnswer(answer)
  ok(res, answer)
})

/* 答卷列表 */
app.get('/api/surveys/:id/answers', authMiddleware, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  const list = store.listAnswers(survey.id)
  ok(res, { list, total: list.length })
})

/* 统计分析 */
app.get('/api/surveys/:id/stats', authMiddleware, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  const list = store.listAnswers(survey.id)

  // 按天聚合回收量
  const trendMap = new Map()
  list.forEach((a) => {
    const day = new Date(a.submittedAt).toISOString().slice(0, 10)
    trendMap.set(day, (trendMap.get(day) || 0) + 1)
  })
  const trend = [...trendMap.entries()].sort((a, b) => (a[0] > b[0] ? 1 : -1))

  // 逐题统计选项占比
  const questionStats = survey.questions.map((q) => {
    if (q.type === 'radio' || q.type === 'checkbox') {
      const counter = new Map()
      list.forEach((a) => {
        const value = a.data[q.id]
        const values = Array.isArray(value) ? value : [value]
        values.forEach((v) => v && counter.set(v, (counter.get(v) || 0) + 1))
      })
      return {
        id: q.id,
        title: q.title,
        type: q.type,
        options: q.options.map((o) => ({ label: o.label, count: counter.get(o.value) || 0 }))
      }
    }
    // 文本题：返回最近若干条文本
    return {
      id: q.id,
      title: q.title,
      type: q.type,
      texts: list.map((a) => a.data[q.id]).filter(Boolean).slice(-20)
    }
  })

  ok(res, { total: list.length, trend, questionStats })
})

/* CSV / JSON 导入 */
const csvParser = express.text({ type: 'text/csv', limit: '2mb' })

app.post('/api/surveys/:id/answers/import', authMiddleware, csvParser, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  const contentType = String(req.headers['content-type'] || '')
  const result = contentType.includes('text/csv')
    ? csvToAnswers(req.body || '', survey)
    : jsonToAnswers(req.body, survey)

  if (result.errors.length && !result.answers.length) {
    return fail(res, result.errors[0].message, 422)
  }

  const imported = store.saveAnswers(result.answers)
  ok(res, {
    total: result.answers.length + result.errors.length,
    imported,
    failed: result.errors.length,
    errors: result.errors
  })
})

/* 开放题原始数据视图：为后续洞察报告提供可验证数据 */
app.get('/api/surveys/:id/analysis', authMiddleware, (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  const answers = store.listAnswers(survey.id)
  const openQuestions = (survey.questions || [])
    .filter((q) => TEXT_TYPES.includes(q.type))
    .map((q) => {
      const texts = answers.flatMap((a) =>
        toTextAnswers(a, survey).filter((item) => item.questionId === q.id)
      )
      return {
        questionId: q.id,
        title: q.title,
        validCount: texts.length,
        coverage: answers.length ? Number((texts.length / answers.length).toFixed(4)) : 0,
        answers: texts.map(({ answerId, submittedAt, text }) => ({ answerId, submittedAt, text }))
      }
    })

  ok(res, { surveyId: survey.id, totalAnswers: answers.length, openQuestions })
})

/* Agent 分析第一版：输入问卷 ID，返回结构化主题洞察 */
app.post('/api/analyze', authMiddleware, async (req, res) => {
  const surveyId = req.body?.surveyId
  if (!surveyId) return fail(res, '缺少 surveyId', 422)

  const survey = store.getSurvey(surveyId)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  try {
    const result = await analyzeSurvey(surveyId, req.body?.filter)
    ok(res, result)
  } catch (error) {
    if (error.status) return fail(res, error.message, error.status, error.status)
    console.error(error)
    fail(res, error.message || '分析失败', 500, 500)
  }
})

/* 对分析结果继续追问 */
app.post('/api/analyze/followup', authMiddleware, async (req, res) => {
  const { surveyId, question } = req.body || {}
  if (!surveyId || !question) return fail(res, '缺少 surveyId 或 question', 422)

  const survey = store.getSurvey(surveyId)
  if (!survey || survey.creatorId !== req.user.userId) return fail(res, '问卷不存在', 404, 404)

  try {
    ok(res, await followupAnalysis(surveyId, question))
  } catch (error) {
    if (error.status) return fail(res, error.message, error.status, error.status)
    console.error(error)
    fail(res, error.message || '追问失败', 500, 500)
  }
})

/* 填写端拉取问卷（公开，只返回已发布的） */
app.get('/api/public/surveys/:id', (req, res) => {
  const survey = store.getSurvey(req.params.id)
  if (!survey || survey.status !== 'published') return fail(res, '问卷不存在或未发布', 404, 404)
  ok(res, { id: survey.id, title: survey.title, desc: survey.desc, questions: survey.questions })
})

/* 全局错误处理 */
app.use((err, req, res, next) => {
  // 跨域被白名单拒绝时统一回 403，不要混进 5xx
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ code: 403, message: '跨域来源不被允许' })
  }
  console.error(err)
  res.status(500).json({ code: 500, message: '服务端内部错误' })
})

export default app
