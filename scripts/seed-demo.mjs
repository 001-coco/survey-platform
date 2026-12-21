/**
 * 一键生成演示数据：新建问卷 → 发布 → 导入 20 条真实反馈。
 * 用法：node --env-file-if-exists=.env.local scripts/seed-demo.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = 'http://127.0.0.1:3000/api'

async function req(url, options = {}) {
  const res = await fetch(base + url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  })
  const body = await res.json()
  if (!res.ok || (body.code !== undefined && body.code !== 0)) {
    throw new Error(`${url} -> ${res.status} ${body.message || ''}`)
  }
  return body.data
}

const login = await req('/auth/login', {
  method: 'POST',
  body: JSON.stringify({ username: 'admin', password: 'admin123' })
})
const headers = { Authorization: `Bearer ${login.token}` }

const survey = await req('/surveys', {
  method: 'POST',
  headers,
  body: JSON.stringify({
    title: '活动反馈调研（演示数据）',
    desc: '请谈谈你对本次活动的建议和感受',
    questions: [
      { id: 'q_text', type: 'textarea', title: '你对本次活动有哪些建议和感受？', required: true, placeholder: '请输入', condition: null },
      { id: 'q_show', type: 'radio', title: '当天是否到场？', required: false, condition: null, options: [
        { label: '是', value: 'yes' }, { label: '否', value: 'no' }
      ] }
    ]
  })
})

await req(`/surveys/${survey.id}/publish`, { method: 'POST', headers })

const csv = fs.readFileSync(path.join(root, 'examples/feedback-20.csv'), 'utf-8')
const result = await req(`/surveys/${survey.id}/answers/import`, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'text/csv' },
  body: csv
})

console.log(`问卷 ID：${survey.id}`)
console.log(`导入结果：成功 ${result.imported} 份，失败 ${result.failed} 份`)
console.log(`分析页：http://localhost:5173/#/analysis/${survey.id}`)
console.log(`填写页：http://localhost:5173/#/fill/${survey.id}`)
