import { t } from "@/i18n";
import { QuickPrompt } from "@/components/ai/AIPromptOverlay.tsx";

export const jsonQuickPrompts: QuickPrompt[] = [
  {
    id: "fix_json",
    get label() {
      return t("修复JSON");
    },
    icon: "mdi:wrench",
    prompt:
      "任务目标：修复输入的无效 JSON 语法错误。\n输入说明：下方提供待修复的原始 JSON 数据。\n输出格式：先简明指出每个错误的位置和原因，再只返回修复后的完整合法 JSON（使用 ```json 代码块包裹），不要附加其他无关解释。\n约束条件：仅修复语法错误，严格保留所有原始字段名、字段顺序、数据类型和值，严禁新增、删除或猜测任何数据。",
    color: "success",
  },
  {
    id: "convert_to_go",
    get label() {
      return t("生成 Go 结构体");
    },
    icon: "simple-icons:go",
    prompt:
      '任务目标：根据输入的 JSON 数据生成可直接使用的 Go 结构体定义。\n输入说明：下方提供作为结构参考的原始 JSON 数据。\n输出格式：仅返回 Go 代码（使用 ```go 代码块包裹），不要输出代码块之外的解释文字。\n约束条件：\n1. 命名与导出：结构体名和字段名统一使用 PascalCase（大驼峰）并遵循 Go 常见缩写规范（如 ID、URL、HTTP），所有结构体和字段均为可导出（首字母大写），嵌套对象拆分为独立结构体。\n2. 类型映射与标签：按实际数据精准映射为 int64/float64、string、bool、切片或嵌套结构体，无法确定类型或值为 null 时使用指针或 any；每个字段必须添加与原 JSON 一致的 `json:"原始字段名"` 标签（可选/可空字段附加 omitempty）。\n3. 注释与保真：为每个结构体和字段补充简洁中文注释；严格忠实于输入 JSON 字段，不遗漏、不编造多余字段。',
    color: "primary",
  },
  {
    id: "convert_to_typescript",
    get label() {
      return t("生成 TS 类型");
    },
    icon: "simple-icons:typescript",
    prompt:
      "任务目标：根据输入的 JSON 数据生成规范的 TypeScript 类型定义。\n输入说明：下方提供作为结构参考的原始 JSON 数据。\n输出格式：仅返回 TypeScript 代码（使用 ```typescript 代码块包裹），不要输出代码块之外的解释文字。\n约束条件：\n1. 命名与导出：根接口及拆分出的子接口名使用 PascalCase（大驼峰），并全部使用 export interface 导出。\n2. 类型映射：严格保留原始字段名（含特殊字符时加引号）与顺序；精准映射 string、number、boolean、数组与嵌套接口；值为 null 时标注为对应类型 | null 或 unknown，避免滥用 any；数组元素中非共有字段标注为可选（?）。\n3. 注释与保真：为每个接口及关键字段添加简洁的中文 JSDoc 注释；严格按输入 JSON 生成，不增删、不编造字段。",
    color: "default",
  },
  {
    id: "generate_sample",
    get label() {
      return t("生成示例数据");
    },
    icon: "mdi:database-outline",
    prompt:
      "任务目标：参照输入的 JSON 结构生成 10 条示例数据。\n输入说明：下方提供用于提取结构、字段类型与格式的参考 JSON。\n输出格式：仅返回包含 10 条数据的完整合法 JSON 数组（使用 ```json 代码块包裹），不要输出多余解释。\n约束条件：\n1. 数量与结构：严格生成 10 条记录，保持与原始结构完全一致的字段名、字段顺序和嵌套层级，严禁编造或新增不存在的字段，也不得省略原有字段。\n2. 类型与格式：每个字段值必须严格符合原字段的数据类型和格式特征（如邮箱、日期时间、URL、手机号、数值范围、枚举值等），且各条数据内容合理多样、不简单重复。",
    color: "warning",
  },
  {
    id: "validate_json",
    get label() {
      return t("校验数据");
    },
    icon: "mdi:check-circle-outline",
    prompt:
      "任务目标：全面校验输入的 JSON 是否存在语法错误、结构问题或数据逻辑异常。\n输入说明：下方提供待校验的 JSON 数据。\n输出格式：使用 Markdown 排版，按以下结构依次输出：\n1. 校验结论：首行明确给出“通过”或“不通过”，并附一句话总结。\n2. 问题清单：分点或用表格列出每项问题的字段路径/位置、问题类型（语法/类型/格式/逻辑）与具体说明；若无问题则明确说明未发现异常。\n3. 修复建议：针对每个问题给出可执行的修复方案；如存在语法错误，在文末附上修复后的 ```json 代码块。\n约束条件：严格基于输入的实际内容校验，不编造不存在的字段，也不臆测未说明的业务规则。",
    color: "danger",
  },
  {
    id: "convert_to_snake_case",
    get label() {
      return t("字段转蛇形命名");
    },
    icon: "mdi:format-text",
    prompt:
      "任务目标：将输入 JSON 中所有对象的字段名递归转换为 snake_case（蛇形命名）。\n输入说明：下方提供待转换字段名的原始 JSON 数据。\n输出格式：仅返回转换后的完整合法 JSON（使用 ```json 代码块包裹），不要输出多余解释。\n约束条件：递归转换所有嵌套对象及数组内对象的键名（如 userName -> user_name、userID -> user_id）；严格保留所有原始字段值、数据类型、字段顺序与数组顺序，不修改任何字符串值，不新增也不删除字段。",
    color: "secondary",
  },
];

// 定义适合JSON差异比较的快捷指令
export const diffJsonQuickPrompts: QuickPrompt[] = [
  {
    id: "analyze_diff",
    get label() {
      return t("分析差异");
    },
    icon: "mdi:file-compare",
    prompt:
      "任务目标：全面对比左右两份 JSON，分析所有结构与数据差异。\n输入说明：下方包含左侧“原始文件”和右侧“对比内容”两份 JSON 数据。\n输出格式：使用 Markdown 排版，先用一句话给出结论概览（统计新增、修改、删除数量），再按“新增 / 修改 / 删除”分类用表格输出全部差异，表格列为：变更类型 | 字段路径 | 左侧原值 | 右侧新值 | 差异说明。\n约束条件：精确标注嵌套字段路径和类型变化，仅记录真实存在的差异，不编造、不遗漏任何字段。",
    color: "primary",
  },
  {
    id: "suggest_merge",
    get label() {
      return t("合并建议");
    },
    icon: "fluent:arrow-merge-20-filled",
    prompt:
      "任务目标：合并左右两份 JSON 的有效内容并解决冲突，给出清晰的合并方案与最终结果。\n输入说明：下方包含左侧“原始文件”和右侧“对比内容”两份 JSON 数据。\n输出格式：先按“新增 / 修改 / 删除”分类用 Markdown 表格说明每处差异的合并策略（变更类型 | 字段路径 | 左侧值 | 右侧值 | 合并方案与理由），最后仅给出一个合并后的完整合法 JSON（使用 ```json 代码块包裹）。\n约束条件：保留双方不冲突的有效字段、原字段顺序与数据类型，严禁编造双方都不存在的字段或改动未冲突的原始值。",
    color: "success",
  },
  {
    id: "generate_patch",
    get label() {
      return t("生成补丁");
    },
    icon: "material-symbols:add-notes",
    prompt:
      "任务目标：根据左右两份 JSON 的差异生成符合 RFC 6902 标准的 JSON Patch 补丁。\n输入说明：下方包含左侧“原始文件”（变更前）和右侧“对比内容”（变更后）两份 JSON 数据。\n输出格式：先按“新增（add）/ 修改（replace）/ 删除（remove）”分类用 Markdown 表格汇总所有变更（变更类型 | JSON Pointer 路径 | 左侧原值 | 右侧新值），再给出完整可执行的 RFC 6902 JSON Patch 数组（使用 ```json 代码块包裹）。\n约束条件：确保每条操作的 op、path 和 value 准确合法，严格忠实于两份原始 JSON，不编造或遗漏任何变更。",
    color: "secondary",
  },
  {
    id: "find_conflicts",
    get label() {
      return t("查找冲突");
    },
    icon: "ooui:error",
    prompt:
      "任务目标：排查左右两份 JSON 之间的冲突、类型不兼容及破坏性变更。\n输入说明：下方包含左侧“原始文件”和右侧“对比内容”两份 JSON 数据。\n输出格式：使用 Markdown 排版，首行先给出明确结论（是否存在冲突及风险等级），再按“新增 / 修改 / 删除”分类用表格列出全部冲突项，表格列为：变更类型 | 字段路径 | 左侧内容 | 右侧内容 | 冲突原因与影响 | 解决建议。\n约束条件：重点核查同名字段类型变化、关键字段被删除、格式/枚举不一致等问题；严格基于提供的原始数据判断，不臆测未出现的字段。",
    color: "danger",
  },
  {
    id: "convert_to_ts_diff",
    get label() {
      return t("生成 TS 类型差异");
    },
    icon: "simple-icons:typescript",
    prompt:
      "任务目标：对比左右两份 JSON 的类型结构变化，输出 TypeScript 类型差异报告与更新后的接口定义。\n输入说明：下方包含左侧“原始文件”（旧版本）和右侧“对比内容”（新版本）两份 JSON 数据。\n输出格式：先按“新增 / 修改 / 删除”分类用 Markdown 表格列出类型变更（变更类型 | 字段路径 | 原 TS 类型 | 新 TS 类型 | 兼容性说明），再提供基于最新结构的完整 TypeScript 类型定义（使用 ```typescript 代码块包裹）。\n约束条件：接口名使用 PascalCase 并全部使用 export interface 导出，精准映射字段类型与可选性（? / | null），添加简洁中文注释，不编造不存在的字段。",
    color: "default",
  },
  {
    id: "explain_changes",
    get label() {
      return t("解释变更");
    },
    icon: "solar:document-text-linear",
    prompt:
      "任务目标：清晰解释右侧 JSON 相比左侧 JSON 发生了哪些变更及其影响。\n输入说明：下方包含左侧“原始文件”和右侧“对比内容”两份 JSON 数据。\n输出格式：使用 Markdown 排版，先给出 1-3 句核心变更总结，再按“新增 / 修改 / 删除”分类用表格列出每项变更，表格列为：变更类型 | 字段路径 | 左侧原值 | 右侧新值 | 变更说明与可能目的。\n约束条件：字段路径和前后值必须与原始数据完全一致；若变更目的无法从数据直接确定，请明确标注“需结合业务确认”，严禁凭空编造。",
    color: "warning",
  },
];
