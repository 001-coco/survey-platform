<template>
  <div class="editor__panel editor__materials">
    <h3>题型</h3>
    <p class="hint">拖到右侧画布，或点击直接添加</p>

    <div
      v-for="item in WIDGET_TYPES"
      :key="item.type"
      class="material-item"
      draggable="true"
      @dragstart="onDragStart($event, item.type)"
      @click="emit('add', item.type)"
    >
      {{ item.label }}
    </div>
  </div>
</template>

<script setup>
import { WIDGET_TYPES } from './widgets'

const emit = defineEmits(['add', 'dragNew'])

function onDragStart(event, type) {
  // dataTransfer 里带上标记，画布 drop 时区分「新增」还是「移动」
  event.dataTransfer.setData(//要穿入两个参数，且第二个参数必须是字符串
    'application/x-survey',
    JSON.stringify({ kind: 'new', type })//处理第二个参数，使用JSON.stringify将对象转换为字符串类型。kind表示移动还是新增，type表示从哪个位置来的
  )
  event.dataTransfer.effectAllowed = 'copy'
  emit('dragNew', type)
}
</script>

<style scoped>
h3 { margin: 0 0 8px; font-size: 14px; }
.hint { margin: 0 0 16px; font-size: 12px; color: var(--text-secondary); }
</style>
