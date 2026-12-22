<template>
  <div class="page">
    <!-- 顶部条 -->
    <div class="analysis__bar">
      <el-page-header @back="$router.back()" />
      <h3>{{ title }}</h3>
      <el-tag type="success">共 {{ analysis?.totalAnswers || 0 }} 份答案</el-tag>
      <span class="grow"></span>
      <el-button type="primary" :loading="analyzing" @click="doAnalyze">AI 分析</el-button>
      <el-button :disabled="!analysisResult" @click="reportVisible = true">预览报告</el-button>
    </div>

    <!-- 状态：加载 / 失败 / 空数据 -->
    <el-alert v-if="analyzing" type="info" :closable="false" show-icon class="state-alert">
      AI 正在分析，约需 10-20 秒，请稍候……
    </el-alert>
    <el-alert v-if="loadError" type="error" :closable="false" show-icon class="state-alert">
      {{ loadError }}　<el-button link type="primary" @click="load">重试</el-button>
    </el-alert>
    <el-alert v-if="analyzeError" type="error" :closable="false" show-icon class="state-alert">
      {{ analyzeError }}　<el-button link type="primary" @click="doAnalyze">重试</el-button>
    </el-alert>
    <el-alert v-if="!loading && !analyzing && !loadError && !analysisResult && !analyzeError" type="warning" :closable="false" show-icon class="state-alert">
      还没有分析结果。点击右上角「AI 分析」开始，或先导入测试数据。
    </el-alert>

    <!-- ① 问卷概况：收集了什么 -->
    <el-card v-if="survey" shadow="never" class="section">
      <template #header><b>① 问卷概况</b><span class="hint">收集了什么</span></template>
      <div class="overview">
        <div><span class="label">问卷标题</span>{{ survey.title }}</div>
        <div><span class="label">开放题</span>{{ openQuestionCount }} 道</div>
        <div><span class="label">选择题</span>{{ choiceQuestions.length }} 道</div>
        <div><span class="label">总答卷</span>{{ analysis?.totalAnswers || 0 }} 份</div>
      </div>
      <div class="filter-row" v-if="choiceQuestions.length">
        <span class="label">按选择题筛选：</span>
        <el-select v-model="filter.questionId" clearable placeholder="全部" style="width: 220px" @change="onFilterQuestionChange">
          <el-option v-for="q in choiceQuestions" :key="q.id" :label="q.title" :value="q.id" />
        </el-select>
        <el-select v-if="filter.questionId" v-model="filter.value" clearable placeholder="全部选项" style="width: 180px" @change="onFilterValueChange">
          <el-option v-for="o in currentFilterOptions" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>
        <el-tag v-if="filter.questionId && filter.value" type="warning">已筛选，结果为该选项下的分析</el-tag>
      </div>
    </el-card>

    <template v-if="analysisResult">
      <!-- ② AI 洞察：发现了什么 -->
      <el-card shadow="never" class="section">
        <template #header>
          <b>② AI 洞察</b><span class="hint">Agent 发现了什么</span>
          <el-tag v-if="analysisResult.evidence_check" :type="analysisResult.evidence_check.passed ? 'success' : 'warning'" size="small" class="check-tag">
            {{ analysisResult.evidence_check.passed ? '证据校验通过' : `拦截 ${analysisResult.evidence_check.rejected_count} 条伪造引用` }}
          </el-tag>
        </template>
        <div class="insight-layout">
          <div class="insight-left">
            <div class="summary">{{ analysisResult.summary }}</div>
            <ThemePieChart :themes="analysisResult.themes" @select="selectTheme" />
          </div>
          <div class="insight-right">
            <div
              v-for="theme in analysisResult.themes"
              :key="theme.name"
              class="theme-row"
              :class="{ 'theme-row--active': selectedTheme === theme.name }"
              @click="selectTheme(theme.name)"
            >
              <span class="theme-row__name">{{ theme.name }}</span>
              <el-tag :type="sentimentType(theme.sentiment)" size="small">{{ sentimentLabel(theme.sentiment) }}</el-tag>
              <el-tag v-if="isMinority(theme)" type="warning" size="small" effect="plain">少数</el-tag>
              <span class="theme-row__stat">{{ theme.count }} 条 · {{ theme.percentage }}%</span>
            </div>
          </div>
        </div>
      </el-card>

      <!-- ③ 证据联动：证据在哪里 -->
      <el-card shadow="never" class="section">
        <template #header>
          <b>③ 证据</b><span class="hint">证据在哪里（点击主题查看原始回答）</span>
          <el-tag v-if="selectedTheme" type="primary" size="small">{{ selectedTheme }}</el-tag>
        </template>
        <el-empty v-if="!selectedTheme" description="点击上方主题或占比图查看原始回答" />
        <template v-else>
          <div v-for="ans in selectedThemeAnswers" :key="ans.answerId" class="answer">
            <a class="answer__id" href="javascript:;" @click="locate(ans.answerId)">{{ ans.answerId }}</a>
            <span>“{{ ans.text }}”</span>
          </div>
        </template>
      </el-card>

      <!-- ④ 行动区：能做什么 -->
      <el-card shadow="never" class="section">
        <template #header><b>④ 行动建议</b><span class="hint">可以采取什么行动</span></template>
        <div v-if="!analysisResult.recommendations?.length" class="empty">暂无建议</div>
        <div v-for="(rec, i) in analysisResult.recommendations" :key="i" class="rec">
          <span class="rec__idx">{{ i + 1 }}</span>
          <div class="rec__body">
            <div>{{ rec.text }}</div>
            <div class="rec__meta">
              依据主题：{{ rec.themeName }} ｜
              <a v-for="id in rec.evidence_ids" :key="id" class="link" href="javascript:;" @click="showEvidence(id)">{{ id }}</a>
            </div>
          </div>
        </div>

        <div class="followup">
          <div class="followup__title">继续追问</div>
          <el-input v-model="followupQuestion" placeholder="例如：为什么满意度较低？" style="max-width: 520px" />
          <el-button type="primary" :loading="asking" @click="doFollowup">提问</el-button>
        </div>
        <el-card v-if="followupAnswer" shadow="never" class="followup-result">
          <div>{{ followupAnswer.answer }}</div>
          <div class="rec__meta">证据：
            <a v-for="id in followupAnswer.evidence_ids" :key="id" class="link" href="javascript:;" @click="showEvidence(id)">{{ id }}</a>
          </div>
        </el-card>
      </el-card>

      <!-- 隐藏的少数意见/异常/限制说明 -->
      <el-collapse class="extras">
        <el-collapse-item title="少数意见 / 异常回答 / 分析限制" name="extra">
          <div v-for="m in analysisResult.minority_opinions" :key="m.name" class="extra-line">少数意见：{{ m.name }} · {{ m.count }} 条 · {{ m.percentage }}%</div>
          <div v-for="o in analysisResult.outliers" :key="o.name" class="extra-line">异常：{{ o.name }} · 仅 {{ o.count }} 条</div>
          <div v-for="(line, i) in analysisResult.limitations" :key="i" class="extra-line">· {{ line }}</div>
        </el-collapse-item>
      </el-collapse>
    </template>

    <!-- 原始数据（用于定位） -->
    <el-card shadow="never" class="section">
      <template #header><b>原始数据</b><span class="hint">可导入测试数据</span></template>
      <div class="import__row">
        <input ref="fileInput" type="file" accept=".csv,.json" class="import__file" @change="onFileChange" />
        <el-button :loading="importing" :disabled="!selectedFile" @click="doImport">导入</el-button>
        <el-tag v-if="importResult" :type="importResult.failed ? 'warning' : 'success'">成功 {{ importResult.imported }}，失败 {{ importResult.failed }}</el-tag>
      </div>
      <div v-for="question in openQuestions" :key="question.questionId" class="question">
        <div class="question__head"><b>{{ question.title }}</b><span>有效 {{ question.validCount }} 条</span></div>
        <div
          v-for="answer in question.answers"
          :key="answer.answerId"
          :id="`answer-${answer.answerId}`"
          class="answer"
          :class="{ 'answer--focus': focusedId === answer.answerId }"
        >
          <span class="answer__id">{{ answer.answerId }}</span>
          <span>{{ answer.text }}</span>
        </div>
      </div>
    </el-card>

    <!-- 报告预览 -->
    <el-dialog v-model="reportVisible" title="分析报告预览" width="70%" top="4vh">
      <div v-html="reportHtml" class="report"></div>
      <template #footer>
        <el-button @click="reportVisible = false">关闭</el-button>
        <el-button type="primary" @click="printReport">打印 / 保存 PDF</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { marked } from 'marked'
import { getAnalysis, getSurvey, importAnswers, runAnalysis, followupAnalysis } from '@/api/survey'
import ThemePieChart from '@/components/ThemePieChart.vue'

const route = useRoute()
const loading = ref(false)
const importing = ref(false)
const analyzing = ref(false)
const asking = ref(false)
const survey = ref(null)
const analysis = ref(null)
const analysisResult = ref(null)
const analyzeError = ref('')
const loadError = ref('')
const selectedTheme = ref('')
const filter = ref({ questionId: '', value: '' })
const followupQuestion = ref('')
const followupAnswer = ref(null)
const reportVisible = ref(false)
const selectedFile = ref(null)
const fileInput = ref(null)
const importResult = ref(null)
const focusedId = ref(null)

const openQuestions = computed(() => analysis.value?.openQuestions || [])
const choiceQuestions = computed(() => (survey.value?.questions || []).filter((q) => ['radio', 'checkbox'].includes(q.type)))
const openQuestionCount = computed(() => (survey.value?.questions || []).filter((q) => ['input', 'textarea'].includes(q.type)).length)
const currentFilterOptions = computed(() => choiceQuestions.value.find((q) => q.id === filter.value.questionId)?.options || [])
const selectedThemeAnswers = computed(() => analysisResult.value?.themes.find((t) => t.name === selectedTheme.value)?.answers || [])
const reportHtml = computed(() => marked(buildReportMarkdown()))

function sentimentType(v) { return { positive: 'success', negative: 'danger', neutral: 'info' }[v] || 'info' }
function sentimentLabel(v) { return { positive: '正面', negative: '负面', neutral: '中性' }[v] || '中性' }
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
function isMinority(theme) { return (analysisResult.value?.minority_opinions || []).some((m) => m.name === theme.name) }

function selectTheme(name) { selectedTheme.value = name }

function showEvidence(id) {
  selectedTheme.value = ''
  nextTick(() => locate(id))
}

async function locate(answerId) {
  focusedId.value = answerId
  await nextTick()
  const el = document.getElementById(`answer-${answerId}`)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => { focusedId.value = null }, 2000)
  } else {
    ElMessage.info('该回答不在当前列表中')
  }
}

function onFilterQuestionChange() {
  filter.value.value = ''
  doAnalyze()
}

function onFilterValueChange() {
  doAnalyze()
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [s, a] = await Promise.all([getSurvey(route.params.id), getAnalysis(route.params.id)])
    survey.value = s
    analysis.value = a
  } catch (error) {
    loadError.value = error.message || '加载问卷失败'
  } finally {
    loading.value = false
  }
}

async function doAnalyze() {
  analyzing.value = true
  analyzeError.value = ''
  try {
    const f = filter.value.questionId && filter.value.value ? { ...filter.value } : undefined
    analysisResult.value = await runAnalysis(route.params.id, f)
    selectedTheme.value = analysisResult.value.themes[0]?.name || ''
    ElMessage.success('AI 分析完成')
  } catch (error) {
    analyzeError.value = error.message || '分析失败'
  } finally {
    analyzing.value = false
  }
}

async function doFollowup() {
  if (!followupQuestion.value.trim()) return
  asking.value = true
  try {
    followupAnswer.value = await followupAnalysis(route.params.id, followupQuestion.value.trim())
  } catch (error) {
    ElMessage.error(error.message || '追问失败')
  } finally {
    asking.value = false
  }
}

function buildReportMarkdown() {
  const r = analysisResult.value
  if (!r) return '暂无分析结果'
  let md = `# ${escapeHtml(survey.value?.title || '问卷')} · AI 洞察报告\n\n`
  md += `## 一、问卷概况\n\n- 总答卷：${r.meta?.totalAnswers || 0} 份\n- 数据来源：${r.meta?.source === 'ai' ? `模型 ${escapeHtml(r.meta.model)}` : '本地分析'}\n\n`
  md += `## 二、结论\n\n${escapeHtml(r.summary)}\n\n`
  md += `## 三、主题与证据\n\n`
  r.themes.forEach((t, i) => {
    md += `### ${i + 1}. ${escapeHtml(t.name)}（${t.count} 条，${t.percentage}%，${sentimentLabel(t.sentiment)}）\n\n`
    t.representative_answers.forEach((q) => {
      const text = typeof q === 'string' ? q : q?.text
      md += `- “${escapeHtml(text)}”（${escapeHtml(q?.answerId)}）\n`
    })
    md += '\n'
  })
  md += `## 四、建议\n\n`
  ;(r.recommendations || []).forEach((rec, i) => { md += `${i + 1}. ${escapeHtml(rec.text)}（依据：${escapeHtml(rec.themeName)}）\n` })
  md += `\n## 五、分析限制\n\n`
  ;(r.limitations || []).forEach((line) => { md += `- ${escapeHtml(line)}\n` })
  return md
}

function printReport() { window.print() }

function onFileChange(e) { selectedFile.value = e.target.files?.[0] || null }

async function doImport() {
  if (!selectedFile.value) return
  importing.value = true
  try {
    const text = await selectedFile.value.text()
    const isCsv = selectedFile.value.name.toLowerCase().endsWith('.csv')
    importResult.value = await importAnswers(route.params.id, isCsv ? text : JSON.parse(text), isCsv ? 'csv' : 'json')
    ElMessage.success('导入完成')
    await load()
    selectedFile.value = null
  } catch (error) {
    ElMessage.error(error.message || '导入失败')
  } finally {
    importing.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.analysis__bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 24px; }
.analysis__bar h3 { font-size: 16px; }
.grow { flex: 1; }
.hint { margin-left: 8px; font-size: 12px; color: var(--text-secondary); }
.check-tag { margin-left: 8px; }
.section { margin-bottom: 24px; }
.state-alert { margin-bottom: 16px; }
.overview { display: flex; gap: 24px; flex-wrap: wrap; font-size: 14px; }
.label { color: var(--text-secondary); margin-right: 8px; font-size: 12px; }
.filter-row { margin-top: 16px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.insight-layout { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.summary { font-size: 14px; line-height: 1.7; padding: 16px; background: var(--card-soft); border-radius: var(--radius-control); margin-bottom: 16px; }
.theme-row { display: flex; align-items: center; gap: 8px; padding: 8px 16px; border: 1px solid var(--line); border-radius: var(--radius-control); margin-bottom: 8px; cursor: pointer; font-size: 14px; flex-wrap: wrap; }
.theme-row--active { border-color: var(--indigo); background: #F7E6DD; }
.theme-row__name { font-weight: 600; }
.theme-row__stat { margin-left: auto; color: var(--text-secondary); }
.answer { display: flex; gap: 8px; padding: 8px 0; font-size: 14px; border-radius: var(--radius-control); }
.answer__id { color: var(--indigo-text); font-size: 12px; min-width: 96px; text-decoration: none; }
.answer--focus { background: #F9E9E2; outline: 2px solid var(--danger); }
.rec { display: flex; gap: 16px; padding: 8px 0; font-size: 14px; border-bottom: 1px solid var(--line-soft); }
.rec__idx { width: 24px; height: 24px; border-radius: 50%; background: var(--indigo); color: #fff; text-align: center; line-height: 24px; flex-shrink: 0; }
.rec__meta { font-size: 12px; color: var(--text-secondary); margin-top: 8px; }
.link { color: var(--indigo-text); text-decoration: none; margin-right: 8px; }
.followup { margin-top: 24px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.followup__title { font-size: 14px; font-weight: 600; }
.followup-result { margin-top: 16px; font-size: 14px; line-height: 1.7; }
.extras { margin-bottom: 16px; }
.extra-line { font-size: 12px; color: var(--text-secondary); padding: 8px 0; }
.import__row { display: flex; gap: 8px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
.import__file { font-size: 12px; }
.question { padding: 8px 0; border-bottom: 1px solid var(--line-soft); }
.question__head { display: flex; justify-content: space-between; font-size: 14px; margin-bottom: 8px; }
.question__head span { color: var(--text-secondary); font-size: 12px; }
.empty { color: var(--text-secondary); font-size: 12px; }
.report { max-height: 66vh; overflow: auto; line-height: 1.7; }
</style>
