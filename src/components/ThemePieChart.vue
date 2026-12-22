<template>
  <div class="theme-pie" role="img" aria-label="主题占比图">
    <div ref="chartEl" class="theme-pie__chart"></div>
    <div v-if="!themes.length" class="theme-pie__empty">暂无主题数据</div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import * as echarts from 'echarts/core'
import { PieChart } from 'echarts/charts'
import { TooltipComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([PieChart, TooltipComponent, LegendComponent, CanvasRenderer])

const props = defineProps({
  themes: { type: Array, default: () => [] }
})
const emit = defineEmits(['select'])

const chartEl = ref(null)
let chart = null

const colors = ['#C4553D', '#3F5D4A', '#D98E6A', '#E0A99A', '#9CB3A1', '#D9A441']

function render() {
  if (!chartEl.value) return
  if (!chart) chart = echarts.init(chartEl.value)

  const data = props.themes.map((t, i) => ({
    name: t.name,
    value: t.count,
    itemStyle: { color: colors[i % colors.length] }
  }))

  chart.setOption({
    tooltip: { trigger: 'item', formatter: '{b}: {c} 条 ({d}%)' },
    legend: { orient: 'vertical', right: 8, top: 'middle', textStyle: { fontSize: 12 } },
    series: [{
      type: 'pie',
      radius: ['42%', '68%'],
      center: ['38%', '50%'],
      avoidLabelOverlap: true,
      label: { show: false },
      emphasis: { label: { show: true, fontSize: 14, fontWeight: 'bold' } },
      data
    }]
  }, true)

  chart.off('click')
  chart.on('click', (params) => emit('select', params.name))
}

function onResize() { chart?.resize() }

onMounted(() => { nextTick(render); window.addEventListener('resize', onResize) })
watch(() => props.themes, render, { deep: true })
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  chart?.dispose()
  chart = null
})
</script>

<style scoped>
.theme-pie { position: relative; width: 100%; height: 260px; }
.theme-pie__chart { width: 100%; height: 100%; }
.theme-pie__empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--text-secondary); font-size: 14px; }
</style>
