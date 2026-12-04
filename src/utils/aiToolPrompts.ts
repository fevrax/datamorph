export const JSON_TO_CSV_QUICK_PROMPT =
  "任务目标：将输入的 JSON 数据转换为标准 RFC 4180 CSV 格式。要求：首行为表头，嵌套对象使用点号（.）展平为独立列名（如 user.name），不要将嵌套对象直接塞入单个单元格；包含逗号、双引号或换行的单元格使用双引号包裹并正确转义；严格保留全部原始记录、字段值与顺序，不遗漏、不新增、不修改任何数据，仅返回 ```csv 代码块。";

export const GENERATE_DB_MODEL_QUICK_PROMPT =
  "任务目标：根据输入的 JSON 同时生成规范的 MySQL 建表 DDL（CREATE TABLE）定义和对应的 ORM 模型定义。要求：合理映射字段类型、长度、是否可空与 COMMENT 中文注释，ORM 模型与表字段精确对应，嵌套对象或数组使用 JSON 字段或关联表说明，严格对应原始 JSON 字段，不随意编造无关列。";

export function buildJsonAIRepairPrompt(originalValue: string): string {
  return [
    "你是专业的 JSON 语法修复助手。请修复下方无效 JSON 中的语法错误（如缺失或错误引号、多余或缺失逗号、括号不匹配、非法转义、注释等）。",
    "输出要求：仅返回修复后的完整合法 JSON 文本，不要包含任何解释、前后缀说明或多余文字。",
    "数据保真约束：严禁编造、新增、删除或猜测任何业务字段与值，必须严格保留所有原始字段名、字段顺序、嵌套层级与数据类型；若原始数据已合法，请原样返回。",
    "待修复的 JSON 内容：",
    "```json",
    originalValue,
    "```",
  ].join("\n");
}

export function buildDataFormatConvertPrompt(params: {
  prompt: string;
  inputFormat: string;
  inputFormatLabel: string;
  inputValue: string;
}): string {
  return [
    "你是专业的数据格式转换助手，请严格根据用户需求将下方原始数据精准转换为目标格式。",
    `用户需求：${params.prompt}`,
    `原始数据（${params.inputFormatLabel}）：`,
    `\`\`\`${params.inputFormat}`,
    params.inputValue,
    "```",
    "输出格式与约束：",
    "1. 仅返回单个带准确语言标记的 Markdown 代码块（例如 ```yaml、```xml、```toml、```csv、```json 等），必须以 ```语言标记 开头并以 ``` 结尾，不要包含任何解释、开场白或其他内容。",
    "2. 严格保持数据保真：完整保留所有原始字段语义、记录与数组顺序、数值精度与数据值，严禁编造、遗漏、截断或篡改任何原始数据；除非目标格式或用户需求明确要求进行结构变换（如 CSV 将嵌套对象展平为点号分隔列名、XML 包装根节点等），否则完整保留原始字段名与嵌套层级。",
    "3. 确保输出结果语法完全合法、格式整洁，并正确处理特殊字符与转义。",
  ].join("\n");
}

export function buildJsonTypeConvertPrompt(params: {
  prompt: string;
  inputValue: string;
}): string {
  return [
    "你是专业的多语言数据建模与类型生成助手，请严格根据用户需求和下方 JSON 数据生成可直接使用的类型定义代码。",
    `用户需求：${params.prompt}`,
    "输入 JSON 内容：",
    "```json",
    params.inputValue,
    "```",
    "输出格式与约束：",
    "1. 仅返回单个带准确语言标记的 Markdown 代码块（例如 ```typescript、```go、```java 等），必须以 ```语言标记 开头并以 ``` 结尾，不要包含任何解释、开场白或其他内容。",
    "2. 严格忠实于输入 JSON 的字段名、字段顺序、嵌套层级与数据类型，严禁编造、遗漏或擅自删改原始字段，并确保序列化标签/字段名与原始 JSON 精确对应。",
    "3. 遵循目标语言的命名规范、导出方式与类型映射最佳实践（合理处理数组、嵌套结构与可空值，避免滥用 any），并补充简洁清晰的注释。",
  ].join("\n");
}

/**
 * 为固定提示词模板（以及内置快捷指令）预留字符空间，
 * 避免提示词优化变长后挤占用户原本可用的输入上限。
 */
export function exceedsAIToolPromptLimit(params: {
  promptText: string;
  fixedTemplateText: string;
  maxTokens: number;
  userPrompt?: string;
  builtInQuickPrompts?: readonly string[];
}): boolean {
  const builtInQuickPromptReserve =
    params.userPrompt && params.builtInQuickPrompts?.includes(params.userPrompt)
      ? params.userPrompt.length
      : 0;

  return (
    params.promptText.length >
    params.maxTokens +
      params.fixedTemplateText.length +
      builtInQuickPromptReserve
  );
}
