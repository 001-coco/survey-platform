<template>
  <div class="page">
    <div class="analysis__bar">
      <el-page-header @back="$router.back()" />
      <h3>{{ title }}</h3>
      <el-tag type="success">共 {{ analysis?.totalAnswers || 0 }} 份答案</el-tag>
      <span class="grow"></span>
      <el-button type="primary" :loading="analyzing" @click="doAnalyze">生成分析</el-button>
    </div>

    <el-card v-if="analysisResult" v-loading="analyzing" shadow="never" style="margin-bottom: 12px">
      <template #header>
        <b>可验证的反馈洞察</b>
        <span class="hint">
          {{ analysisResult.meta?.source === 'ai' ? `模型：${analysisResult.meta.model}` : '本地分析（未配置 API Key）' }}
          · {{ analysisResult.meta?.totalAnswers || 0 }} 条有效回答
        </span>
        <el-tag v-if="analysisResult.evidence_check" :type="analysisResult.evidence_check.passed ? 'success' : 'warning'" size="small" class="check-tag">
          {{ analysisResult.evidence_check.passed ? '证据校验通过' : `拦截 ${analysisResult.evidence_check.rejected_count} 条伪造引用` }}
        </el-tag>
      </template>
      <div class="summary">{{ analysisResult.summary }}</div>

      <div v-for="theme in analysisResult.themes" :key="theme.name" class="theme">
        <div class="theme__head">
          <b>{{ theme.name }}</b>
          <el-tag :type="sentimentType(theme.sentiment)" size="small">{{ sentimentLabel(theme.sentiment) }}</el-tag>
          <el-tag v-if="isMinority(theme)" type="warning" size="small" effect="plain">少数意见</el-tag>
          <span class="theme__stat">{{ theme.count }} 条 · {{ theme.percentage }}%</span>
        </div>
        <div class="theme__bar">
          <div class="theme__bar-fill" :style="{ width: theme.percentage + '%' }"></div>
        </div>
        <div class="theme__quotes">
          <div class="quotes__label">代表原文（点击 ID 定位到回答）</div>
          <div v-for="(quote, i) in theme.representative_answers" :key="i" class="quote">
            <a class="quote__id" href="javascript:;" @click="locate(quote.answerId)">{{ quote.answerId || '原文' }}</a>
            <span>“{{ quote.text || quote }}”</span>
          </div>
          <div v-if="!theme.representative_answers.length" class="quote quote--empty">该主题暂无可核对的原文</div>
        </div>
        <div class="theme__evidence">
          证据 {{ theme.evidence_ids.length }} 条：
          <a v-for="id in theme.evidence_ids" :key="id" class="evidence__id" href="javascript:;" @click="locate(id)">{{ id }}</a>
        </div>
      </div>

      <el-collapse class="extras">
        <el-collapse-item name="minority">
          <template #title>少数意见（{{ (analysisResult.minority_opinions || []).length }}）</template>
          <div v-if="!(analysisResult.minority_opinions || []).length" class="empty">无</div>
          <div v-for="item in analysisResult.minority_opinions" :key="item.name" class="extra-line">
            {{ item.name }} · {{ item.count }} 条 · {{ item.percentage }}%
          </div>
        </el-collapse-item>
        <el-collapse-item name="outlier">
          <template #title>异常回答（{{ (analysisResult.outliers || []).length }}）</template>
          <div v-if="!(analysisResult.outliers || []).length" class="empty">无</div>
          <div v-for="item in analysisResult.outliers" :key="item.name" class="extra-line">
            {{ item.name }} · 仅 {{ item.count }} 条
          </div>
        </el-collapse-item>
        <el-collapse-item name="limit">
          <template #title>分析限制说明</template>
          <div v-for="(line, i) in analysisResult.limitations" :key="i" class="extra-line">· {{ line }}</div>
        </el-collapse-item>
      </el-collapse>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <b>导入测试数据</b>
        <span class="hint">CSV 第一行为题目 id；JSON 传答案数组</span>
      </template>
      <div class="import__row">
        <input ref="fileInput" type="file" accept=".csv,.json" class="import__file" @change="onFileChange" />
        <el-button type="primary" :loading="importing" :disabled="!selectedFile" @click="doImport">导入</el-button>
        <el-tag v-if="importResult" :type="importResult.failed ? 'warning' : 'success'">
          成功 {{ importResult.imported }} 份，失败 {{ importResult.failed }} 份
        </el-tag>
      </div>
      <div v-if="errors.length" class="errors">
        <div v-for="(item, i) in errors" :key="i" class="error__line">第 {{ item.row }} 行：{{ item.message }}</div>
      </div>
    </el-card>

    <el-card v-loading="loading" shadow="never" style="margin-top: 12px">
      <template #header><b>开放题回答</b></template>
      <el-empty v-if="!openQuestions.length" description="这份问卷没有开放题" />
      <div v-for="question in openQuestions" :key="question.questionId" class="question">
        <div class="question__head">
          <b>{{ question.title }}</b>
          <span>有效 {{ question.validCount }} 条 · 覆盖率 {{ Math.round(question.coverage * 100) }}%</span>
        </div>
        <div v-if="!question.answers.length" class="empty">暂无文本回答</div>
        <div
          v-for="answer in question.answers"
          :key="answer.answerId"
          :id="`answer-${answer.answerId}`"
          class="answer"
          :class="{ 'answer--focus': focusedId === answer.answerId }"
        >
          <span class="answer__id">{{ answer.answerId }}</span>
          <span class="answer__text">{{ answer.text }}</span>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { getAnalysis, getSurvey, importAnswers, runAnalysis } from '@/api/survey'

const route = useRoute()
const loading = ref(false)
const importing = ref(false)
const analyzing = ref(false)
const analysis = ref(null)
const analysisResult = ref(null)
const title = ref('')
const selectedFile = ref(null)
const importResult = ref(null)
const fileInput = ref(null)
const focusedId = ref(null)

const openQuestions = computed(() => analysis.value?.openQuestions || [])
const errors = computed(() => importResult.value?.errors || [])

function sentimentType(value) {
  return { positive: 'success', negative: 'danger', neutral: 'info' }[value] || 'info'
}
function sentimentLabel(value) {
  return { positive: '正面', negative: '负面', neutral: '中性' }[value] || '中性'
}
function isMinority(theme) {
  return (analysisResult.value?.minority_opinions || []).some((m) => m.name === theme.name)
}

async function locate(answerId) {
  if (!answerId) return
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

async function load() {
  loading.value = true
  try {
    const [survey, data] = await Promise.all([getSurvey(route.params.id), getAnalysis(route.params.id)])
    title.value = survey.title
    analysis.value = data
  } finally {
    loading.value = false
  }
}

async function doAnalyze() {
  analyzing.value = true
  try {
    analysisResult.value = await runAnalysis(route.params.id)
    ElMessage.success('分析完成')
  } catch (error) {
    ElMessage.error(error.message || '分析失败')
  } finally {
    analyzing.value = false
  }
}

function onFileChange(event) {
  selectedFile.value = event.target.files?.[0] || null
  importResult.value = null
}

async function doImport() {
  if (!selectedFile.value) return
  importing.value = true
  try {
    const text = await selectedFile.value.text()
    const isCsv = selectedFile.value.name.toLowerCase().endsWith('.csv')
    const result = await importAnswers(route.params.id, isCsv ? text : JSON.parse(text), isCsv ? 'csv' : 'json')
    importResult.value = result
    ElMessage.success(`导入完成：成功 ${result.imported} 份`)
    await load()
    if (fileInput.value) fileInput.value.value = ''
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
.analysis__bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.analysis__bar h3 { font-size: 16px; }
.grow { flex: 1; }
.hint { margin-left: 10px; font-size: 12px; color: #909399; }
.check-tag { margin-left: 10px; }
.summary { font-size: 13px; color: #303133; line-height: 1.7; margin-bottom: 12px; padding: 10px; background: #f8f9fb; border-radius: 4px; }
.theme { padding: 10px 0; border-bottom: 1px solid #eef0f3; }
.theme:last-child { border-bottom: 0; }
.theme__head { display: flex; align-items: center; gap: 8px; font-size: 13px; flex-wrap: wrap; }
.theme__stat { margin-left: auto; color: #909399; font-size: 12px; }
.theme__bar { height: 6px; background: #eef0f3; border-radius: 3px; margin: 8px 0; }
.theme__bar-fill { height: 100%; background: #4f46e5; border-radius: 3px; }
.theme__quotes { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.quotes__label { font-size: 12px; font-weight: 600; color: #4f46e5; }
.quote { font-size: 13px; color: #303133; padding: 7px 10px; background: #f5f7fa; border-left: 3px solid #4f46e5; border-radius: 2px; display: flex; gap: 8px; align-items: baseline; }
.quote--empty { color: #909399; border-left-color: #dcdfe6; }
.quote__id { color: #0b6bcb; font-size: 11px; text-decoration: none; flex-shrink: 0; }
.theme__evidence { margin-top: 6px; font-size: 11px; color: #909399; }
.evidence__id { color: #0b6bcb; text-decoration: none; margin-right: 6px; }
.extras { margin-top: 10px; }
.extra-line { font-size: 12px; color: #606266; padding: 3px 0; }
.import__row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.import__file { font-size: 12px; }
.errors { margin-top: 10px; color: #e6a23c; font-size: 12px; }
.question { padding: 10px 0; border-bottom: 1px solid #eef0f3; }
.question:last-child { border-bottom: 0; }
.question__head { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; margin-bottom: 6px; }
.question__head span { color: #909399; }
.empty { color: #909399; font-size: 12px; padding: 6px 0; }
.answer { display: flex; gap: 8px; font-size: 13px; padding: 5px 0; border-radius: 3px; transition: background .3s; }
.answer--focus { background: #fef0f0; outline: 2px solid #f56c6c; }
.answer__id { color: #a8abb2; font-size: 11px; min-width: 96px; }
.answer__text { flex: 1; }
</style>
