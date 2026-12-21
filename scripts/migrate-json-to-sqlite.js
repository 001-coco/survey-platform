/**
 * 一次性迁移：把旧的 server/db.json 导入 SQLite。
 * 已存在的数据会跳过，不会覆盖。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as store from '../server/store.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const legacyFile = path.join(__dirname, '../server/db.json')

if (!fs.existsSync(legacyFile)) {
  console.log('没有发现 server/db.json，无需迁移。')
  process.exit(0)
}

const legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf-8'))
let surveyCount = 0
let answerCount = 0

for (const survey of legacy.surveys || []) {
  if (!store.getSurvey(survey.id)) {
    store.saveSurvey(survey)
    surveyCount += 1
  }
}

for (const answer of legacy.answers || []) {
  if (!store.getAnswer(answer.id)) {
    store.saveAnswer({
      schemaVersion: 1,
      id: answer.id,
      surveyId: answer.surveyId,
      submittedAt: answer.submittedAt,
      data: answer.data || {}
    })
    answerCount += 1
  }
}

console.log(`迁移完成：问卷 ${surveyCount} 份，答案 ${answerCount} 份。`)
console.log(`SQLite 文件：${store.dbFile}`)
