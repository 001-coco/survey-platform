# 问卷搭建与数据回收平台

一个基于 Vue 3 的问卷平台，覆盖「搭建 → 发布 → 填写 → 回收 → 统计 → AI 洞察」完整链路。

项目重点不是只把问卷数据展示出来，而是把数据变成可解释、可追溯、可行动的分析结果：Agent 给出的每个主题、建议和追问证据，都必须绑定到当前问卷中的真实回答。

---

## 核心能力

- **Schema 驱动问卷编辑器**：三栏布局，支持物料选择、画布编辑和属性配置。
- **发布与填写闭环**：支持问卷发布、公开填写、答卷提交和原始数据回收。
- **统计可视化**：使用 ECharts 展示回收趋势、题目统计和主题占比。
- **请求层封装**：基于 axios 实现统一请求、错误提示、token 刷新和 401 重放。
- **AI 洞察页面**：用四个区域呈现问卷概况、Agent 发现、证据位置和行动建议。
- **证据链校验**：模型输出的引用会经过后端校验，拦截伪造 ID、伪造原文、重复引用等问题。
- **筛选分析**：支持按选择题筛选答卷后重新分析，主题、比例、证据和建议都会跟随筛选结果变化。
- **继续追问**：可围绕当前问卷继续提问，追问结果同样返回证据 ID。
- **报告预览**：支持 Markdown 报告预览，并通过浏览器打印或保存为 PDF。

---

## 技术栈

- 前端：Vue 3、Vite、Element Plus、axios、ECharts、marked
- 后端：Node.js、Express、Hono Serverless 适配
- 数据展示：ECharts 按需引入，避免全量打包
- AI 分析：支持模型分析；未配置模型时自动降级为本地分析器

---

## AI 洞察页面

AI 洞察页面位于：

```text
src/views/survey/AnalysisView.vue
```

页面按新人友好的四段式结构组织：

### 1. 问卷概况

展示问卷标题、开放题数量、选择题数量和总答卷数，并支持按选择题筛选分析范围。

### 2. AI 洞察

点击「AI 分析」后展示：

- 结论摘要；
- 主题占比环形图；
- 主题数量、比例和情绪标签；
- 少数意见提示；
- 证据校验状态。

### 3. 证据联动

点击主题或占比图扇区，可以查看该主题下的原始回答。

点击证据 ID，可以定位到原始数据中的具体回答，确保每个结论都能回到原始证据。

### 4. 行动建议与追问

展示 Agent 给出的建议，并支持继续追问。

每条建议都绑定主题和证据 ID；追问结果也会返回支撑答案的证据。后端会过滤掉无法验证的伪造证据。

---

## 证据链校验

证据链的核心原则是：

> 后端持有当前问卷的真实回答列表，模型只能引用这些真实回答。

后端会用当前问卷的回答构造 `answerMap`，作为校验引用的“真实名单”。模型输出的主题、代表原文、数量、建议和追问证据，都必须能映射到这份名单。

会拦截以下 5 类幻觉：

| 幻觉类型 | 说明 | 拦截类型 |
|---|---|---|
| 编造 ID | 引用不存在的回答编号 | `unknown_id` |
| 编造原文 | 代表原文和真实文本不一致 | `fake_quote` |
| 乱报数量 | count 与实际引用数不一致 | `count_mismatch` |
| 跨问卷取证 | 引用其他问卷的回答 | `cross_survey` |
| 重复引用 | 同一个回答 ID 被重复引用 | `duplicate_id` |

测试中还包含一个正常引用用例，用于验证校验逻辑不会误伤真实数据。

证据校验测试位于：

```text
scripts/test-evidence.js
```

---

## 筛选分析

`POST /api/analyze` 支持传入筛选条件：

```js
filter: {
  questionId,
  value
}
```

后端会先按选择题筛选答卷，再从筛选后的答卷中提取开放题文本。

因此筛选后重新分析时，主题、数量、比例、证据和建议都会同步变化，而不是只改变前端展示。

相关文件：

```text
server/app.js
server/tools.js
server/agent.js
src/api/survey.js
```

---

## 继续追问

新增接口：

```text
POST /api/analyze/followup
```

追问会基于当前问卷的原始开放题回答生成答案，并返回：

- 回答文本；
- 证据 ID；
- 证据原文；
- 被过滤掉的伪造证据数量。

如果未配置模型，接口会明确提示无法追问，不会伪造答案。

---

## 报告预览

报告预览使用 `marked` 将 Markdown 转为 HTML，内容包括：

- 问卷概况；
- 分析结论；
- 主题与证据；
- 行动建议；
- 分析限制。

动态文本在拼接 Markdown 前会做 HTML 转义，避免用户输入中的 HTML 被直接执行。

报告支持通过浏览器打印或保存为 PDF。

---

## 本地运行

```bash
npm install

# 前端 + 后端一起跑
npm run dev:all

# 只跑前端
npm run dev

# 只跑后端服务，默认 3000
npm run server
```

前端默认地址：

```text
http://localhost:5173
```

线上演示：<https://survey-platform-coco.netlify.app/#/surveys>

默认账号：

```text
admin / admin123
```

---

## 测试与验证

```bash
# 证据链校验：5 类幻觉 + 1 个正常用例
npm run test:evidence

# Agent 稳定性测试
npm run test:agent

# 基础稳定性用例
npm run test:core

# 数据层测试
npm run test:data

# 前端生产构建
npm run build
```

当前验证结果：

- `npm run test:evidence`：6/6 通过；
- `npm run test:agent`：通过；
- `npm run test:core`：14/14 通过；
- `npm run test:data`：通过；
- `npm run build`：通过。

---

## 目录结构

```text
src/
  api/
    request.js              请求封装、token 刷新、错误提示
    survey.js               问卷、统计、分析、追问、导入接口
  components/
    SchemaRenderer.vue      Schema 驱动渲染
    MiniChart.vue           ECharts 折线图 / 柱状图
    ThemePieChart.vue       主题占比环形图
  views/
    editor/                 三栏问卷编辑器
    survey/                 列表、统计、AI 洞察页面
    fill/                   填写页与草稿同步
  core/                     通用工具与错误收口
  styles/                   页面级样式

server/
  app.js                    Express 路由入口
  agent.js                  Agent 分析、建议生成、追问
  tools.js                  取数工具与选择题筛选
  evidence.js               证据链校验
  index.js                  本地服务入口

shared/                     前后端共享 schema
scripts/                    测试与迁移脚本
netlify/functions/api.js    Hono Serverless 适配
```

---

## 已知限制

- Express 和 Hono 两套入口为了兼容 Serverless 部署，部分业务规则存在重复。
- Netlify Function 使用内存存储，实例回收后数据会重置。
- AI 分析依赖模型配置；未配置 `LLM_API_KEY` 时会使用本地分析器。
- 报告 PDF 依赖浏览器打印能力，最终排版由浏览器控制。
- `v-permission` 仅用于前端展示层控制，真正的鉴权在后端 `creatorId` 归属校验。
- 白名单外的跨域场景依赖浏览器控制台报错，前端只能看到 `TypeError`。
