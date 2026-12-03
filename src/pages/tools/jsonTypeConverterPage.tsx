import { errorText } from "@/i18n/diagnostics";
import { t, type StaticMessage } from "@/i18n";
import { useLocale } from "@/i18n/useLocale";
import { writeClipboardText } from "@/utils/clipboard";
import { useToolAI } from "@/components/workspace/useToolAI";
import { useBackgroundTask } from "@/components/workspace/useBackgroundTask";
import { createToolStateHook } from "@/components/workspace/ToolContext";
import { useRef, useState, useEffect } from "react";
import { Button, Spinner, Select, SelectItem } from "@/components/ui";
import { Code2, Copy, RotateCcw, WandSparkles } from "lucide-react";
import ToolPanel from "@/components/toolbox/ToolPanel";
import { useTheme } from "next-themes";

import toast from "@/utils/toast";
import MonacoEditor, {
  MonacoDataEditorRef,
} from "@/components/monacoEditor/MonacoDataEditor.tsx";
import ToolboxPageTemplate from "@/layouts/toolboxPageTemplate";
import ResizableEditorLayout from "@/components/layout/ResizableEditorLayout.tsx";
import AIPromptOverlay, {
  QuickPrompt,
} from "@/components/ai/AIPromptOverlay.tsx";
import { useOpenAIConfigStore } from "@/store/useOpenAIConfigStore";
import { openAIService } from "@/services/openAIService";

// 支持的目标语言列表
const TARGET_LANGUAGES = [
  { value: "go", label: "Go", icon: "devicon:go" },
  { value: "typescript", label: "TypeScript", icon: "devicon:typescript" },
  { value: "javascript", label: "JavaScript", icon: "devicon:javascript" },
  { value: "java", label: "Java", icon: "devicon:java" },
  { value: "csharp", label: "C#", icon: "devicon:csharp" },
  { value: "python", label: "Python", icon: "devicon:python" },
  { value: "swift", label: "Swift", icon: "devicon:swift" },
  { value: "kotlin", label: "Kotlin", icon: "devicon:kotlin" },
  { value: "dart", label: "Dart", icon: "devicon:dart" },
  { value: "ruby", label: "Ruby", icon: "devicon:ruby" },
  { value: "rust", label: "Rust", icon: "devicon:rust" },
  { value: "php", label: "PHP", icon: "devicon:php" },
  {
    value: "plaintext",
    get label() {
      return t("JSON Schema（纯文本）");
    },
    icon: "weui:text-filled",
  },
];

// 为AI转换定义快捷指令
const quickPrompts: QuickPrompt[] = [
  {
    id: "convert_to_typescript",
    get label() {
      return t("转换为TS接口");
    },
    icon: "simple-icons:typescript",
    prompt:
      "任务目标：将输入的 JSON 转换为规范的 TypeScript 接口定义。要求：使用 PascalCase 命名并全部通过 export interface 导出，精准映射基础类型、数组、嵌套接口与可空类型（避免滥用 any），保留原始字段名与顺序，为接口和字段添加简洁中文 JSDoc 注释，不编造不存在的字段。",
    color: "primary",
  },
  {
    id: "convert_to_go",
    get label() {
      return t("转换为Go结构体");
    },
    icon: "simple-icons:go",
    prompt:
      "任务目标：将输入的 JSON 转换为可直接使用的 Go 结构体定义。要求：结构体与字段使用 PascalCase 且全部可导出，遵循 Go 缩写规范（ID/URL 等），为每个字段添加与原字段一致的 json 和 form 标签（可空字段用指针与 omitempty），精准映射类型并添加中文注释，不遗漏也不编造字段。",
    color: "secondary",
  },
  {
    id: "convert_to_java",
    get label() {
      return t("转换为Java类");
    },
    icon: "logos:java",
    prompt:
      "任务目标：将输入的 JSON 转换为 Java POJO 类定义。要求：类使用 PascalCase、字段使用 camelCase，添加 Lombok（@Data）和 Jackson（@JsonProperty 保留原字段名）注解，精准映射数值/集合/嵌套类类型并添加中文注释，不编造不存在的字段。",
    color: "success",
  },
  {
    id: "convert_to_python",
    get label() {
      return t("转换为Python类");
    },
    icon: "simple-icons:python",
    prompt:
      "任务目标：将输入的 JSON 转换为 Python Pydantic v2 模型定义。要求：类名使用 PascalCase，字段使用类型注解与 Field(alias=..., description=...) 保留原始字段映射和中文描述，精准区分可选与必填类型，不编造不存在的字段。",
    color: "warning",
  },
  {
    id: "convert_to_csharp",
    get label() {
      return t("转换为C#类");
    },
    icon: "simple-icons:csharp",
    prompt:
      '任务目标：将输入的 JSON 转换为 C# 模型类定义。要求：类与公开属性使用 PascalCase 并添加 [JsonProperty("原始字段名")]（Newtonsoft.Json）特性，精准映射值类型、可空类型与集合类型，补充 XML 中文注释，不编造不存在的字段。',
    color: "primary",
  },
  {
    id: "convert_to_rust",
    get label() {
      return t("转换为Rust结构体");
    },
    icon: "simple-icons:rust",
    prompt:
      '任务目标：将输入的 JSON 转换为 Rust 结构体定义。要求：派生 Serialize、Deserialize、Debug，结构体名用 PascalCase、字段用 snake_case 并使用 #[serde(rename = "...")] 对应原字段名，可空字段使用 Option<T>，添加中文文档注释，不编造多余字段。',
    color: "danger",
  },
  {
    id: "convert_to_swift",
    get label() {
      return t("转换为Swift结构");
    },
    icon: "simple-icons:swift",
    prompt:
      "任务目标：将输入的 JSON 转换为遵循 Codable 协议的 Swift 结构体。要求：结构体用 PascalCase、属性用 camelCase，并通过 CodingKeys 精确映射原始 JSON 字段名，合理标注可选类型（?），添加简洁中文注释，不编造不存在的字段。",
    color: "success",
  },
  {
    id: "convert_to_kotlin",
    get label() {
      return t("转换为Kotlin类");
    },
    icon: "simple-icons:kotlin",
    prompt:
      '任务目标：将输入的 JSON 转换为 Kotlin data class 定义。要求：添加 @Serializable 与 @SerialName("原始字段名") 序列化注解，类名用 PascalCase、属性用 camelCase，精准区分非空与可空类型（?），添加中文注释，不编造不存在的字段。',
    color: "secondary",
  },
  {
    id: "convert_to_dart",
    get label() {
      return t("转换为Dart类");
    },
    icon: "simple-icons:dart",
    prompt:
      "任务目标：将输入的 JSON 转换为支持 json_serializable 的 Dart 模型类。要求：使用 @JsonSerializable() 与 @JsonKey(name: '原始字段名') 精确映射字段，开启空安全类型注解并生成 fromJson/toJson 声明，添加简洁中文注释，不编造多余字段。",
    color: "warning",
  },
  {
    id: "generate_graphql",
    get label() {
      return t("生成GraphQL Schema");
    },
    icon: "simple-icons:graphql",
    prompt:
      "任务目标：根据输入的 JSON 生成完整的 GraphQL Schema（SDL）定义。要求：类型名使用 PascalCase，保留原始字段名与嵌套对象拆分，准确标注标量类型、列表与非空（!），为类型和字段添加中文说明注释，不编造不存在的字段。",
    color: "default",
  },
  {
    id: "generate_db_schema",
    get label() {
      return t("生成数据库模型");
    },
    icon: "solar:database-outline",
    prompt:
      "任务目标：根据输入的 JSON 生成规范的 MySQL 建表 DDL（CREATE TABLE）定义。要求：合理映射字段类型、长度、是否可空与 COMMENT 中文注释，嵌套对象或数组使用 JSON 字段或关联表说明，严格对应原始 JSON 字段，不随意编造无关列。",
    color: "warning",
  },
];

const useToolState = createToolStateHook("jsonTypeConverter");

export default function JsonTypeConverterPage() {
  useLocale();
  const { resolvedTheme: theme } = useTheme();

  // 编辑器引用
  const inputEditorRef = useRef<MonacoDataEditorRef>(null);
  const outputEditorRef = useRef<MonacoDataEditorRef>(null);

  // 状态管理
  const [inputValue, setInputValue] = useToolState("inputValue", "");
  const [outputValue, setOutputValue] = useToolState("outputValue", "");
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isAiProcessing, setIsAiProcessing] = useState<boolean>(false);
  const [processingStep, setProcessingStep] = useState<StaticMessage | "">("");
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(false);
  const [prompt, setPrompt] = useState<string>("");

  // 选择的目标语言
  const [targetLanguage, setTargetLanguage] = useToolState(
    "targetLanguage",
    "typescript",
  );

  const task = useBackgroundTask(inputValue + "\u0000" + targetLanguage);
  const ai = useToolAI(inputValue + "\u0000" + targetLanguage);

  // 使用 OpenAI 配置 store
  const { syncConfig } = useOpenAIConfigStore();

  // 初始化时同步配置
  useEffect(() => {
    syncConfig();
    // 同时也同步OpenAI服务的配置
    openAIService.syncConfig();
  }, [syncConfig]);

  // 重置函数
  const handleReset = () => {
    inputEditorRef.current?.updateValue("");
    outputEditorRef.current?.updateValue("");
    setInputValue("");
    setOutputValue("");
    toast.success(t("内容已清空"));
  };

  // 使用quicktype进行类型转换
  const convertJsonToType = async () => {
    if (!inputValue) {
      toast.warning(t("请先输入内容"));

      return;
    }

    setIsProcessing(true);
    setProcessingStep("正在处理转换...");

    try {
      const result =
        (
          await task.run({
            action: "type",
            content: inputValue,
            language: targetLanguage,
          })
        ).content || "";

      setOutputValue(result);
      outputEditorRef.current?.updateValue(result);

      toast.success(t("转换成功"));
      setProcessingStep("转换完成");
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      console.error("转换错误:", error);
      toast.error(t("转换失败: {0}", { 0: errorText(error) }));
      setProcessingStep("");
    } finally {
      setIsProcessing(false);
    }
  };

  // 复制输出内容
  const copyOutput = () => {
    if (!outputValue) {
      toast.warning(t("暂无内容可复制"));

      return;
    }

    writeClipboardText(outputValue)
      .then(() => toast.success(t("已复制到剪贴板")))
      .catch(() => toast.error(t("复制失败")));
  };

  // AI 转换处理函数
  const handleAiConvert = async () => {
    if (!inputValue) {
      toast.warning(t("请先输入 JSON 内容"));

      return;
    }

    if (!prompt) {
      toast.warning(t("请输入转换需求"));

      return;
    }

    setIsAiProcessing(true);
    setProcessingStep("正在处理转换...");

    try {
      // 构建提示词
      const promptText = [
        "你是专业的多语言数据建模与类型生成助手，请严格根据用户需求和下方 JSON 数据生成可直接使用的类型定义代码。",
        `用户需求：${prompt}`,
        "输入 JSON 内容：",
        "```json",
        inputValue,
        "```",
        "输出格式与约束：",
        "1. 仅返回单个带准确语言标记的 Markdown 代码块（例如 ```typescript、```go、```java 等），必须以 ```语言标记 开头并以 ``` 结尾，不要包含任何解释、开场白或其他内容。",
        "2. 严格忠实于输入 JSON 的字段名、字段顺序、嵌套层级与数据类型，严禁编造、遗漏或擅自删改原始字段，并确保序列化标签/字段名与原始 JSON 精确对应。",
        "3. 遵循目标语言的命名规范、导出方式与类型映射最佳实践（合理处理数组、嵌套结构与可空值，避免滥用 any），并补充简洁清晰的注释。",
      ].join("\n");

      if (promptText.length > openAIService.maxTokens) {
        toast.error(t("内容超出限制，请缩短内容或使用其他方式描述需求。"));
        setProcessingStep("");
        setIsAiProcessing(false);

        return;
      }

      // 使用 OpenAI 服务
      await ai.run([{ role: "user", content: promptText }], {
        onStart: () => {
          setProcessingStep("正在生成...");
        },
        onProcessing: (step) => {
          setProcessingStep(step);
        },
        onChunk: (_, accumulated) => {
          // // 清理结果，移除 markdown 格式标记
          // const cleanedResult = accumulated
          //   .replace(/^```[a-z]*\s*/i, "")
          //   .replace(/```\s*$/i, "")
          //   .trim();

          outputEditorRef.current?.updateValue(accumulated);
        },
        onComplete: (final) => {
          // 提取语言标记
          const langMatch = final.match(/^```([a-z]+)\s/i);
          let detectedLang = langMatch
            ? langMatch[1].toLowerCase()
            : targetLanguage;

          if (!detectedLang) {
            detectedLang = "plaintext";
          }
          console.log("Detected language:", detectedLang);
          // 清理结果，移除 markdown 格式标记
          const cleanedResult = final
            .replace(/^```[a-z]*\s*/i, "")
            .replace(/```\s*$/i, "")
            .trim();

          // 更新编辑器语言和内容
          outputEditorRef.current?.setLanguage(detectedLang);
          outputEditorRef.current?.updateValue(cleanedResult);
          setTargetLanguage(detectedLang);
          setOutputValue(cleanedResult);
          toast.success(t("转换成功"));
          setProcessingStep("转换完成");
        },
        onError: () => {
          setProcessingStep("");
        },
      });
    } catch (error) {
      console.error("AI转换错误:", error);
      toast.error(t("转换失败: {0}", { 0: errorText(error) }));
    } finally {
      setIsAiProcessing(false);
      setIsAiModalOpen(false);
      setPrompt("");
    }
  };

  // 处理快捷指令点击
  const handleQuickPromptClick = (quickPrompt: QuickPrompt) => {
    setPrompt(quickPrompt.prompt);
    setIsAiModalOpen(true);
  };

  const busy = isProcessing || isAiProcessing;
  return (
    <ToolboxPageTemplate
      toolIcon="fluent-color:code-block-24"
      toolName={t("JSON 对象类型转换器")}
      description={t("从 JSON 生成类型定义，左右对照源数据与代码。")}
      actions={
        <>
          <Button
            color="primary"
            size="sm"
            isDisabled={busy || !inputValue}
            onPress={convertJsonToType}
          >
            {isProcessing ? <Spinner size="sm" /> : <Code2 />}
            {t("生成类型")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            isDisabled={busy}
            onPress={() => setIsAiModalOpen(true)}
          >
            {isAiProcessing ? <Spinner size="sm" /> : <WandSparkles />}
            {t("AI 转换")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            isDisabled={busy}
            onPress={handleReset}
          >
            <RotateCcw />
            {t("重置")}
          </Button>
        </>
      }
      statusIndicator={
        <span role="status" aria-live="polite">
          {t(processingStep || "JSON → 类型定义")}
        </span>
      }
    >
      <div className="tool-editor-workspace">
        <AIPromptOverlay
          isOpen={isAiModalOpen}
          prompt={prompt}
          placeholderText={t("例如：生成 Go 结构体，添加 JSON 标签和中文注释")}
          quickPrompts={quickPrompts}
          tipText={t("支持各种语言的类型定义和自定义结构")}
          onClose={() => setIsAiModalOpen(false)}
          onPromptChange={setPrompt}
          onQuickPromptClick={handleQuickPromptClick}
          onSubmit={handleAiConvert}
        />
        <ResizableEditorLayout
          initialLeftWidth={50}
          minLeftWidth={30}
          maxLeftWidth={70}
        >
          <ToolPanel
            title={t("输入 JSON")}
            actions={
              <Button
                size="sm"
                variant="ghost"
                onPress={() => inputEditorRef.current?.format()}
              >
                {t("格式化")}
              </Button>
            }
          >
            <MonacoEditor
              ref={inputEditorRef}
              language="json"
              tabKey="input"
              theme={theme === "dark" ? "vs-dark" : "vs-light"}
              value={inputValue}
              onUpdateValue={(value) => setInputValue(value || "")}
            />
          </ToolPanel>
          <ToolPanel
            title={t("输出类型")}
            actions={
              <>
                <Select
                  aria-label={t("目标语言")}
                  className="w-40"
                  selectedKeys={[targetLanguage]}
                  size="sm"
                  onChange={(event) => setTargetLanguage(event.target.value)}
                >
                  {TARGET_LANGUAGES.map((language) => (
                    <SelectItem key={language.value}>
                      {language.label}
                    </SelectItem>
                  ))}
                </Select>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("复制结果")}
                  isDisabled={!outputValue}
                  onPress={copyOutput}
                >
                  <Copy />
                </Button>
              </>
            }
          >
            <MonacoEditor
              ref={outputEditorRef}
              language={targetLanguage}
              tabKey="out"
              theme={theme === "dark" ? "vs-dark" : "vs-light"}
              value={outputValue}
              onUpdateValue={(value) => setOutputValue(value || "")}
            />
          </ToolPanel>
        </ResizableEditorLayout>
      </div>
    </ToolboxPageTemplate>
  );
}
