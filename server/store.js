/**
 * SQLite 存储层：唯一的数据读写入口。
 * 使用 Node 24 内置 node:sqlite，不需要安装原生编译依赖。
 */
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.join(__dirname, 'data')
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'survey.db')

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true })

const db = new DatabaseSync(DB_FILE)
db.exec(`
  CREATE TABLE IF NOT EXISTS surveys (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS answers (
    id TEXT PRIMARY KEY,
    survey_id TEXT NOT NULL,
    submitted_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_answers_survey ON answers(survey_id);
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`)

const parseRow = (row) => (row ? JSON.parse(row.data) : null)

export function listSurveys() {
  return db.prepare('SELECT data FROM surveys ORDER BY created_at DESC').all().map(parseRow)
}

export function getSurvey(id) {
  return parseRow(db.prepare('SELECT data FROM surveys WHERE id = ?').get(id))
}

export function saveSurvey(survey) {
  const createdAt = survey.createdAt ?? Date.now()
  const updatedAt = survey.updatedAt ?? createdAt
  db.prepare(`
    INSERT INTO surveys (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `).run(survey.id, JSON.stringify(survey), createdAt, updatedAt)
  return survey
}

export function deleteSurvey(id) {
  db.prepare('DELETE FROM answers WHERE survey_id = ?').run(id)
  db.prepare('DELETE FROM surveys WHERE id = ?').run(id)
}

export function listAnswers(surveyId) {
  return db.prepare('SELECT data FROM answers WHERE survey_id = ? ORDER BY submitted_at ASC')
    .all(surveyId)
    .map(parseRow)
}

export function getAnswer(id) {
  return parseRow(db.prepare('SELECT data FROM answers WHERE id = ?').get(id))
}

export function saveAnswer(answer) {
  db.prepare('INSERT INTO answers (id, survey_id, submitted_at, data) VALUES (?, ?, ?, ?)')
    .run(answer.id, answer.surveyId, answer.submittedAt, JSON.stringify(answer))
  return answer
}

export function saveAnswers(answers) {
  const insert = db.prepare('INSERT INTO answers (id, survey_id, submitted_at, data) VALUES (?, ?, ?, ?)')
  try {
    db.exec('BEGIN')
    for (const answer of answers) {
      insert.run(answer.id, answer.surveyId, answer.submittedAt, JSON.stringify(answer))
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return answers.length
}

export function countAnswers(surveyId) {
  return db.prepare('SELECT COUNT(*) AS n FROM answers WHERE survey_id = ?').get(surveyId).n
}

export function close() {
  db.close()
}

export const dbFile = DB_FILE
