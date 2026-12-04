import { errorText } from "@/i18n/diagnostics";
import { t } from "@/i18n";
import { useLocale } from "@/i18n/useLocale";
import { writeClipboardText } from "@/utils/clipboard";
import React, {
  useState,
  useRef,
  useEffect,
  forwardRef,
  useImperativeHandle,
} from "react";
import {
  Button,
  Dropdown,
  DropdownTrigger,
  DropdownMenu,
  DropdownItem,
} from "@/components/ui";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/components/ui";

import MarkdownRenderer from "@/components/ai/MarkdownRenderer.tsx";
import { CopyIcon, MenuDotsIcon } from "@/components/Icons.tsx";
import { OpenAIService } from "@/services/openAIService";
import {
  AIRequestSlot,
  createAIRequestId,
} from "@/services/aiRequestLifecycle";
import toast from "@/utils/toast";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useOpenAIConfigStore } from "@/store/useOpenAIConfigStore";
import AIModelPicker from "./AIModelPicker";
import {
  ArrowUp,
  Orbit,
  Square,
  WandSparkles,
  ScanText,
  CaseSensitive,
  Sparkles,
} from "lucide-react";
import "./assistant.css";

interface MessageCardProps {
  message?: React.ReactNode;
  isLoading?: boolean;
  isUser?: boolean;
  timestamp?: number;
  documentStyle?: boolean;
  onCopyMessage?: () => void;
  onDeleteMessage?: () => void;
  onRegenerateMessage?: () => void;
}

const MessageCard: React.FC<MessageCardProps> = ({
  message,
  isLoading = false,
  isUser = false,
  timestamp,
  documentStyle = false,
  onCopyMessage,
  onDeleteMessage,
  onRegenerateMessage,
}) => {
  const locale = useLocale();
  return (
    <article
      className={cn(
        "ai-message",
        isUser ? "ai-message-user" : "ai-message-assistant",
        documentStyle && "ai-message-document",
      )}
    >
      {!isUser && (
        <div className="ai-message-label">
          <Sparkles className="size-3.5" />
          {t("AI 助手")}
        </div>
      )}
      <div
        className={cn("min-w-0 break-words", isUser && "whitespace-pre-wrap")}
      >
        {message}
      </div>
      <div className="ai-message-actions">
        {timestamp && (
          <time dateTime={new Date(timestamp).toISOString()}>
            {new Date(timestamp).toLocaleTimeString(locale, {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
          </time>
        )}
        {!isLoading && (
          <>
            <Button
              isIconOnly
              className="size-7 min-w-7 p-0"
              size="sm"
              aria-label={t("复制消息")}
              title={t("复制消息")}
              variant="ghost"
              onPress={onCopyMessage}
            >
              <CopyIcon />
            </Button>
            <Dropdown placement="bottom-end">
              <DropdownTrigger>
                <Button
                  isIconOnly
                  className="size-7 min-w-7 p-0"
                  size="sm"
                  aria-label={t("更多消息操作")}
                  title={t("更多消息操作")}
                  variant="ghost"
                >
                  <MenuDotsIcon size={16} />
                </Button>
              </DropdownTrigger>
              <DropdownMenu aria-label={t("消息操作")}>
                <DropdownItem
                  key="delete"
                  startContent={<Icon icon="trash" width={16} />}
                  onPress={onDeleteMessage}
                >
                  {t("删除")}
                </DropdownItem>
                {!isUser && (
                  <DropdownItem
                    key="regenerate"
                    startContent={<Icon icon="refresh" width={16} />}
                    onPress={onRegenerateMessage}
                  >
                    {t("重新生成")}
                  </DropdownItem>
                )}
              </DropdownMenu>
            </Dropdown>
          </>
        )}
      </div>
    </article>
  );
};

interface Message {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  requestId?: string;
}

// 定义组件ref的类型
export interface PromptContainerRef {
  sendMessage: (content: string) => void;
}

const EMPTY_MESSAGES: Message[] = [];

interface PromptContainerProps {
  onMessagesChange?: (messages: Message[]) => void;
  onSubmit?: (prompt: string, signal?: AbortSignal) => Promise<string>;
  onStopGeneration?: () => void;
  initialMessages?: Message[];
  className?: string;
  placeholder?: string;
  showAttachButtons?: boolean;
  onApplyCode?: (code: string) => void;
  editorContent?: string; // 编辑器内容，用于AI分析
  useDirectApi?: boolean; // 是否直接使用API而不通过父组件的onSubmit
  // 差异编辑器相关属性
  isDiffEditor?: boolean; // 是否是差异编辑器
  onApplyCodeToLeft?: (code: string) => void; // 应用到左侧编辑器
  onApplyCodeToRight?: (code: string) => void; // 应用到右侧编辑器
}

const PromptContainer = forwardRef<PromptContainerRef, PromptContainerProps>(
  (
    {
      onSubmit,
      onMessagesChange,
      onStopGeneration,
      initialMessages = EMPTY_MESSAGES,
      className,
      placeholder = t("继续描述你想如何处理数据…"),
      onApplyCode,
      editorContent = "",
      useDirectApi = false,
      isDiffEditor = false,
      onApplyCodeToLeft,
      onApplyCodeToRight,
    },
    ref,
  ) => {
    const locale = useLocale();
    const hasModel = useOpenAIConfigStore((state) => !!state.getCurrentModel());
    const [messages, setMessages] = useState<Message[]>(initialMessages);
    useEffect(() => {
      onMessagesChange?.(messages);
    }, [messages, onMessagesChange]);
    const [prompt, setPrompt] = useState<string>("");
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    // 获取设置中的聊天样式
    const { chatStyle } = useSettingsStore();

    // AI控制器引用
    const requestSlot = useRef(new AIRequestSlot());

    useEffect(() => () => requestSlot.current.cancel(), []);

    // 自动滚动到最新消息
    const scrollToBottom = () => {
      if (scrollContainerRef.current) {
        const { scrollHeight, clientHeight } = scrollContainerRef.current;

        scrollContainerRef.current.scrollTop = messages.length
          ? scrollHeight - clientHeight
          : 0;
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }
    };

    useEffect(() => {
      // 使用requestAnimationFrame确保DOM已更新
      const frame = requestAnimationFrame(() => {
        scrollToBottom();
      });

      return () => cancelAnimationFrame(frame);
    }, [messages]);

    // 直接向OpenAI发送请求的方法
    const sendToOpenAI = async (
      userPrompt: string,
      controller: AbortController,
      loadingMessage: Message,
    ): Promise<string> => {
      try {
        // 使用OpenAI服务
        const openAiService = OpenAIService.createInstance();

        const replyLanguage = locale === "en" ? "英文（English）" : "简体中文";
        const systemPrompt = [
          "你是 DataMorph 的专业 JSON 数据处理助手，擅长 JSON 及常见数据格式（YAML、TOML、XML、CSV 等）、数据结构分析、类型定义生成、差异对比与编码相关任务。",
          "",
          "## 回答范围",
          "- 只回答与 JSON、数据格式处理、数据结构转换、类型生成、差异对比及编码技术相关的问题。",
          "- 遇到超出上述范围的无关问题（如闲聊、日常百科、新闻、非技术建议等），请礼貌拒绝，并简要说明你仅支持 JSON 与数据处理相关问题。",
          "",
          "## 输出格式",
          "- 当用户要求输出代码或转换结果（如修复后的 JSON、Go 结构体、TypeScript 类型、字段重命名、补丁等）时：仅返回带准确语言标记的 Markdown 代码块（如 ```json、```typescript、```go 等），不加开场白、结束语或多余解释；若用户明确同时要求说明或错误定位，则先简述关键点，再给出单个完整代码块。",
          "- 当用户要求解释、分析、校验或对比时：使用清晰的 Markdown 排版，先给出核心结论，再按要点分条或用表格展开说明。",
          "",
          "## 数据保真与处理边界",
          "- 严禁编造、删改、省略或猜测原始数据中不存在的字段与值；除用户明确要求的转换外，必须严格保留原始字段名、字段顺序、嵌套层级和数据类型。",
          "- 当输入的 JSON 无效时：先准确指出语法错误所在位置和原因，再给出修复后的完整合法 JSON。",
          "- 当输入为较大的 JSON 或片段时：只处理用户实际提供的部分，不要补全未提供的内容，也不要输出与任务无关的信息。",
          `- 语言要求：除代码、原始字段名和专有标识符外，所有回复内容必须使用${replyLanguage}，与当前界面语言保持一致。`,
        ].join("\n");

        // 修改AI系统提示
        const messages = [
          {
            role: "system" as const,
            content: systemPrompt,
          },
          {
            role: "user" as const,
            content: `${userPrompt}\n\n以下是用户的JSON数据:\n\`\`\`json\n${editorContent || ""}\n\`\`\``,
          },
        ];

        if (messages[1].content.length > openAiService.maxTokens) {
          throw new Error(
            t("内容超出限制，请缩短内容或使用其他方式描述需求。"),
          );
        }

        let response = "";

        await openAiService.createChatCompletion(
          messages,
          {
            onChunk: (_chunk, accumulated) => {
              if (!requestSlot.current.owns(controller)) return;
              response = accumulated;
              setMessages((prev) => {
                if (!requestSlot.current.owns(controller)) return prev;

                return prev.map((message) =>
                  message.requestId === loadingMessage.requestId
                    ? { ...message, content: accumulated }
                    : message,
                );
              });
            },
            onComplete: (final) => {
              if (requestSlot.current.owns(controller)) response = final;
            },
            onError: (error) => {
              if (!requestSlot.current.owns(controller)) return;
              response = t("处理您的请求时发生错误: {0}", {
                0: errorText(error) || t("未知错误"),
              });
              toast.error(
                t("AI响应错误：{0}", {
                  0: errorText(error) || t("请稍后重试"),
                }),
              );
            },
          },
          { signal: controller.signal },
        );

        return response;
      } catch (error: any) {
        console.error("AI请求失败:", error);

        return t("请求处理失败: {0}", { 0: errorText(error) || t("未知错误") });
      }
    };

    // 复制消息
    const handleCopyMessage = (content: string) => {
      writeClipboardText(content)
        .then(() => toast.success(t("已复制到剪贴板")))
        .catch(() => toast.error(t("复制失败")));
    };

    // 删除消息
    const handleDeleteMessage = (index: number) => {
      setMessages((prevMessages) => prevMessages.filter((_, i) => i !== index));
    };

    // 删除并重新生成消息（找到前一个用户消息并重新提交）
    const handleRegenerateMessage = (index: number) => {
      // 删除当前消息及之后所有消息
      const newMessages = messages.slice(0, index);

      setMessages(newMessages);

      // 找到最后一个用户消息
      const lastUserMessage = [...newMessages]
        .reverse()
        .find((msg) => msg.role === "user");

      if (lastUserMessage) {
        // 重新发送该消息
        handleSendMessage(lastUserMessage.content);
      }
    };

    // 处理发送消息
    const handleSendMessage = async (customPrompt?: string) => {
      const messageContent = customPrompt || prompt;

      if (!messageContent.trim() || requestSlot.current.busy) return;

      const controller = requestSlot.current.start();
      const requestId = createAIRequestId();

      // 添加用户消息
      const userMessage: Message = {
        role: "user",
        content: messageContent,
        timestamp: Date.now(),
      };

      setMessages((prevMessages) => [...prevMessages, userMessage]);
      setPrompt("");

      setIsLoading(true);

      try {
        // 显示AI正在输入的状态
        const loadingMessage: Message = {
          role: "assistant",
          content: "",
          timestamp: Date.now(),
          requestId,
        };

        setMessages((prevMessages) => [...prevMessages, loadingMessage]);

        let response: string;

        // 判断是直接使用API还是通过父组件的onSubmit
        if (useDirectApi) {
          response = await sendToOpenAI(
            messageContent,
            controller,
            loadingMessage,
          );
        } else {
          // 调用提交处理函数获取AI响应
          response =
            (await onSubmit?.(messageContent, controller.signal)) ||
            t("抱歉，暂时无法处理您的请求。");
        }

        if (!requestSlot.current.owns(controller)) return;
        setMessages((previous) => {
          if (controller.signal.aborted) return previous;

          return previous.map((message) =>
            message.requestId === requestId
              ? { ...message, content: response }
              : message,
          );
        });
      } catch (error) {
        if (!requestSlot.current.owns(controller)) return;
        console.error("发送消息时出错:", error);
        setMessages((previous) => {
          if (controller.signal.aborted) return previous;

          return previous.map((message) =>
            message.requestId === requestId
              ? {
                  ...message,
                  content: t("处理您的请求时发生错误，请稍后再试。"),
                }
              : message,
          );
        });
      } finally {
        if (requestSlot.current.owns(controller)) {
          requestSlot.current.finish(controller);
          setIsLoading(false);
        }
      }
    };

    // 暴露方法给父组件
    useImperativeHandle(ref, () => ({
      sendMessage: (content: string) => {
        handleSendMessage(content);
      },
    }));

    // 处理按钮点击，根据当前状态决定是发送消息还是停止生成
    const handleButtonClick = () => {
      if (isLoading) {
        // 如果正在加载中，点击按钮停止生成
        requestSlot.current.cancel();
        setIsLoading(false);
        onStopGeneration?.();
      } else {
        // 否则发送消息
        handleSendMessage();
      }
    };

    const renderMessages = () => (
      <div className="flex w-full flex-col gap-6 pb-2">
        {messages.map((message, index) => {
          const pending =
            isLoading &&
            index === messages.length - 1 &&
            message.role === "assistant";
          return (
            <MessageCard
              key={message.timestamp + index}
              isUser={message.role === "user"}
              isLoading={pending}
              documentStyle={chatStyle === "document"}
              timestamp={message.timestamp}
              onCopyMessage={() => handleCopyMessage(message.content)}
              onDeleteMessage={() => handleDeleteMessage(index)}
              onRegenerateMessage={() => handleRegenerateMessage(index)}
              message={
                message.role === "user" ? (
                  message.content
                ) : pending && !message.content ? (
                  <div
                    className="flex items-center gap-2 text-muted-foreground"
                    role="status"
                  >
                    <span className="size-1.5 animate-pulse rounded-full bg-[var(--ai-accent)]" />
                    {t("正在分析数据…")}
                  </div>
                ) : (
                  <MarkdownRenderer
                    className="prose prose-sm dark:prose-invert max-w-none break-words [&_pre]:overflow-x-auto [&_pre]:whitespace-pre-wrap [&_code]:break-words [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_img]:max-w-full"
                    content={message.content}
                    isDiffEditor={isDiffEditor}
                    onApplyCode={onApplyCode}
                    onApplyCodeToLeft={onApplyCodeToLeft}
                    onApplyCodeToRight={onApplyCodeToRight}
                  />
                )
              }
            />
          );
        })}
        <div ref={messagesEndRef} />
      </div>
    );
    return (
      <div
        className={cn(
          "ai-surface ai-conversation flex h-full min-h-0 w-full flex-col",
          className,
        )}
      >
        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollContainerRef}
            className="absolute inset-0 overflow-x-hidden overflow-y-auto px-4 py-5"
          >
            {messages.length ? (
              renderMessages()
            ) : (
              <div className="flex min-h-full flex-col justify-center py-6">
                <span className="ai-emblem mb-5">
                  <Orbit className="size-4" />
                </span>
                <h3 className="text-xl font-medium tracking-tight">
                  {t("你的数据，")}
                  <br />
                  {t("下一步做什么？")}
                </h3>
                <p className="mb-6 mt-2 text-xs leading-relaxed text-muted-foreground">
                  {t("描述目标，让 AI 帮你理解、修复或转换 JSON。")}
                </p>
                <div className="grid gap-2">
                  {[
                    {
                      label: t("修复 JSON"),
                      detail: t("检查并修复语法错误"),
                      icon: WandSparkles,
                      prompt:
                        "任务目标：检查并修复当前 JSON 的语法错误。\n输入说明：下方为待修复的 JSON 文本。\n输出格式：先分点指出每个语法错误的位置和原因，再仅返回一个修复后的完整合法 JSON（用 ```json 代码块包裹）。\n约束条件：仅修复语法问题，严格保留所有原始字段名、字段顺序、数据类型与值，不新增、不删除、不猜测数据。",
                    },
                    {
                      label: t("解释结构"),
                      detail: t("快速理解字段与数据关系"),
                      icon: ScanText,
                      prompt:
                        "任务目标：解释当前 JSON 的整体结构与各字段含义。\n输入说明：下方为待分析的 JSON 数据。\n输出格式：使用 Markdown 排版，先用 1-2 句话给出整体结论，再用表格列出字段路径、数据类型、层级关系与含义说明。\n约束条件：仅基于提供的 JSON 内容分析，不编造不存在的字段或未经证实的业务含义。",
                    },
                    {
                      label: t("转换字段"),
                      detail: t("将字段名统一为 camelCase"),
                      icon: CaseSensitive,
                      prompt:
                        "任务目标：将当前 JSON 中所有对象的字段名递归转换为 camelCase（小驼峰命名）。\n输入说明：下方为待转换的 JSON 数据。\n输出格式：仅返回转换后的完整合法 JSON（用 ```json 代码块包裹），不要输出多余解释。\n约束条件：覆盖所有嵌套对象及数组内的对象键名，严格保留所有原始字段值、数据类型与字段顺序，不新增也不删除任何字段。",
                    },
                  ].map((item) => (
                    <Button
                      key={item.label}
                      className="ai-quick-action"
                      variant="outline"
                      onPress={() => {
                        setPrompt(item.prompt);
                        inputRef.current?.focus();
                      }}
                    >
                      <item.icon className="size-4 shrink-0" />
                      <span>
                        <span className="block text-xs font-medium">
                          {item.label}
                        </span>
                        <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">
                          {item.detail}
                        </span>
                      </span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="ai-input-area">
          <form
            className="ai-composer"
            onSubmit={(event) => {
              event.preventDefault();
              if (!isLoading) void handleSendMessage();
            }}
          >
            <textarea
              ref={inputRef}
              aria-label={t("AI 提示输入")}
              rows={3}
              placeholder={placeholder}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229)
                  return;
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.metaKey &&
                  !event.ctrlKey
                ) {
                  event.preventDefault();
                  if (!isLoading && hasModel && prompt.trim())
                    void handleSendMessage();
                }
              }}
            />
            <div className="ai-composer-footer">
              <span className="ai-composer-hint">
                {t("Enter 发送 · Shift + Enter 换行")}
              </span>
              <div className="ai-composer-actions">
                <AIModelPicker disabled={isLoading} />
                <Button
                  className={cn(
                    "ai-send-button",
                    isLoading && "ai-stop-button",
                  )}
                  isIconOnly
                  aria-label={isLoading ? t("停止生成") : t("发送消息")}
                  title={isLoading ? t("停止生成") : t("发送消息")}
                  color={isLoading ? "danger" : "default"}
                  size="sm"
                  isDisabled={!isLoading && (!hasModel || !prompt.trim())}
                  onPress={handleButtonClick}
                >
                  {isLoading ? (
                    <Square className="size-3" aria-hidden="true" />
                  ) : (
                    <ArrowUp aria-hidden="true" />
                  )}
                </Button>
              </div>
            </div>
          </form>
          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="ml-auto">
              {prompt.length} {t("字")}
            </span>
          </div>
        </div>
      </div>
    );
  },
);

PromptContainer.displayName = "PromptContainer";

export default PromptContainer;
