# 数据格式约定

本文件定义问卷平台第二阶段统一的数据格式。所有入口（填写提交、CSV/JSON 导入、旧数据迁移）都必须遵守。

## 1. Answer JSON

单份答案的结构：

```json
{
  "schemaVersion": 1,
  "id": "a_xxx",
  "surveyId": "s_xxx",
  "submittedAt": 1795946258537,
  "data": {
    "q_text": "这里填写开放题原文",
    "q_choice": "o_1",
    "q_multi": ["o_2", "o_3"]
  }
}
```

- `data` 的 key 必须是问卷中真实存在的题目 id；
- 文本题（`input` / `textarea`）的值是字符串；
- 单选题的值是选项 value 字符串；
- 多选题的值是选项 value 数组；
- 隐藏的条件题不强制填写，但会补默认值。

开放题在分析接口中会被映射为：

```json
{
  "answerId": "a_xxx",
  "questionId": "q_text",
  "title": "你有什么建议？",
  "text": "这里填写开放题原文"
}
```

## 2. CSV 导入格式

CSV 采用宽表：**第一行为题目 id**，之后每一行是一份答案。

```csv
q_text,q_choice,q_multi
"服务态度很好，希望继续保持","o_1","o_2|o_3"
"希望增加场次","o_2",
```

规则：

- 字段含逗号、换行时用英文双引号包裹；双引号内的双引号写成 `""`；
- 多选题多个 value 用 `|` 分隔；
- 单元格为空表示该题未作答；
- 出现未知题目列会直接报错，并返回行号；
- 必填题缺失、选项值不合法也会返回行号。

## 3. JSON 导入格式

接受两种写法：

```json
[{ "data": { "q_text": "第一条" } }, { "data": { "q_text": "第二条" } }]
```

或：

```json
{
  "schemaVersion": 1,
  "surveyId": "s_xxx",
  "answers": [{ "data": { "q_text": "第一条" } }]
}
```

## 4. 导入结果

```json
{
  "total": 20,
  "imported": 18,
  "failed": 2,
  "errors": [{ "row": 5, "message": "「建议」为必填项" }]
}
```

## 5. 存储

本地使用 Node 内置 `node:sqlite`，数据库文件默认在 `server/data/survey.db`，可通过 `DB_FILE` 环境变量覆盖。数据文件不提交 Git。

旧版 `server/db.json` 可用以下命令迁移：

```bash
npm run migrate:db
```
