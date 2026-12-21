# Agent 分析配置说明

## 默认行为（无需配置）

不配置任何环境变量时，后端使用**本地启发式分析器**：

- 按关键词归纳主题（正面评价 / 改进建议 / 负面反馈 / 其他反馈）；
- 主题数量、比例由后端重算，代表原文来自真实答案；
- 前端分析页点击“生成分析”即可看到结果。

这保证在没有 API Key 的情况下功能可用、页面可见。

## 接入 hy4 flash（腾讯云 TokenHub）

hy4 flash 提供 OpenAI 兼容接口。创建 `.env.local`（或设置系统环境变量）：

```bash
LLM_API_KEY=你的_TokenHub_API_Key
LLM_BASE_URL=https://tokenhub.tencentmaas.com/v1
LLM_MODEL=hy4
LLM_TIMEOUT=20000
```

配置后重启后端服务，前端“生成分析”会自动切换到真实模型。如果模型调用失败，会自动回退到本地分析器，并在结果的 `meta.source` 中标记 `local`。

> hy4 默认是推理模型（深度思考），长 prompt 时思考过程可能超过 60 秒。代码已设置 `reasoning_effort: 'no_think'` 关闭思考并设 `max_tokens: 8192`，实测约 10 秒完成。

## 怎么确认 Key 加成功了

调用分析接口后看返回的 `meta`：

- `source = "ai"` 且 `model = "hy4"`：真实模型生效；
- `source = "local"` 且 `fallbackReason` 有值：走到了模型但调用失败，已回退到本地分析器。

常见失败原因：超时、模型输出非 JSON、网络不通。可查看 `fallbackReason` 定位。

## 可验证性设计

- AI 只输出“每条答案属于哪个主题”（`assignments`），数量与比例由后端重新计算；
- 代表原文必须逐字存在于原始答案中，否则被丢弃；
- 输出经过 Schema 校验，情绪只允许 `positive / negative / neutral`。

## 测试

```bash
npm run test:agent
```

用同一组数据跑三次，检查主题结构一致、无编造原文、比例总和正常。

## API

```http
POST /api/analyze
Authorization: Bearer <token>
Content-Type: application/json

{ "surveyId": "s_xxx" }
```

返回结构见 `docs/analysis-example.json`。
