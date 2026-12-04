import { t } from "@/i18n";
import { messageError } from "@/i18n/diagnostics";
import OpenAI from "openai";
import { ChatCompletionMessageParam } from "openai/resources";
import type { EasyInputMessage } from "openai/resources/responses/responses";

import {
  AIRequestLifecycle,
  assertResponseCompleted,
  collectOpenAIStream,
  collectResponsesStream,
  collectUtoolsStream,
  extractResponseOutputText,
  normalizeAIError,
  runAICompletion,
  type AICompletionCallbacks,
  type AIRequestOptions,
} from "./aiRequestLifecycle";

import {
  useOpenAIConfigStore,
  AIRouteType,
  DEFAULT_ROUTE_PROXY_URL,
} from "@/store/useOpenAIConfigStore.ts";
import { AI_ROUTE_CONFIG_KEYS } from "./aiModelSelection";
import toast from "@/utils/toast.tsx";

// 检查 utools 是否可用
const isUtoolsAvailable = typeof window !== "undefined" && "utools" in window;

function extractChatMessageText(
  content: ChatCompletionMessageParam["content"],
): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if ("text" in part && typeof part.text === "string") return part.text;

      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function mapMessagesToResponsesParams(
  messages: ChatCompletionMessageParam[],
): {
  instructions?: string;
  input: EasyInputMessage[];
} {
  const instructionParts: string[] = [];
  const input: EasyInputMessage[] = [];

  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") {
      const text = extractChatMessageText(message.content);

      if (text) instructionParts.push(text);
      continue;
    }

    if (message.role === "user" || message.role === "assistant") {
      input.push({
        role: message.role,
        content: extractChatMessageText(message.content),
      });
    }
  }

  return {
    ...(instructionParts.length > 0
      ? { instructions: instructionParts.join("\n\n") }
      : {}),
    input,
  };
}

function getFallbackStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;

  return status === 404 || status === 405 ? status : null;
}

/**
 * OpenAI 服务
 * 提供与 OpenAI API 通信的基础功能
 */
export class OpenAIService {
  private openai: OpenAI | null = null;
  private routeType: AIRouteType = "default";
  maxTokens: number = 10000;

  // 添加config公共属性，用于存储和恢复配置
  public config = {
    routeType: "default" as AIRouteType,
    model: "",
    temperature: 0.7,
  };

  /**
   * 初始化OpenAI服务
   */
  constructor() {
    // 空构造函数，通过 syncConfig 初始化
  }

  /**
   * 从store同步配置
   */
  public syncConfig(silent = false): void {
    const openaiStore = useOpenAIConfigStore.getState();

    this.routeType = openaiStore.routeType;
    this.config = {
      routeType: openaiStore.routeType,
      model: openaiStore.getCurrentModel(),
      temperature: openaiStore.getCurrentRouteConfig().temperature,
    };
    this.initOpenAI(silent);
  }

  /**
   * 获取当前线路的 API Key
   */
  private getCurrentApiKey(): string {
    const state = useOpenAIConfigStore.getState();

    return this.routeType === "ssooai"
      ? state.ssooaiRoute.apiKey
      : this.routeType === "custom"
        ? state.customRoute.apiKey
        : "";
  }

  /**
   * 获取当前线路的 API 地址
   */
  private getCurrentProxyUrl(): string {
    const state = useOpenAIConfigStore.getState();

    return this.routeType === "ssooai"
      ? state.ssooaiRoute.proxyUrl
      : this.routeType === "custom"
        ? state.customRoute.proxyUrl
        : DEFAULT_ROUTE_PROXY_URL;
  }

  private async resolveModel(): Promise<string> {
    if (this.config.model) return this.config.model;
    const route = this.routeType;
    const state = useOpenAIConfigStore.getState();
    await state.fetchModels(route);
    const latest = useOpenAIConfigStore.getState();
    const model = latest[AI_ROUTE_CONFIG_KEYS[route]].model;
    if (!model) throw messageError("API 暂未返回可用模型，请检查配置后重试");
    if (this.routeType === route) this.config.model = model;
    return model;
  }

  /**
   * 获取当前线路的温度参数
   */
  private getCurrentTemperature(): number {
    return this.config.temperature;
  }

  /**
   * 初始化OpenAI客户端
   */
  private initOpenAI(silent = false): void {
    this.openai = null;
    // 如果是 utools 线路，不需要初始化 OpenAI 客户端
    if (this.routeType === "utools") {
      if (!isUtoolsAvailable) {
        if (!silent)
          toast.error(t("uTools API 不可用，请确保在 uTools 环境中运行"));
        this.openai = null;
      }

      return;
    }

    const apiKey = this.getCurrentApiKey();
    const proxyUrl = this.getCurrentProxyUrl();

    if (this.routeType !== "default" && !apiKey) {
      this.openai = null;

      return;
    }

    // 根据不同的线路类型进行初始化
    switch (this.routeType) {
      case "default":
        if (
          typeof window === "undefined" ||
          !/^https?:$/.test(window.location.protocol)
        ) {
          return;
        }
        // SDK 要求 apiKey 非空，此占位值不是凭据，且不会发送 Authorization。
        this.openai = new OpenAI({
          apiKey: "site-proxy",
          baseURL: new URL(DEFAULT_ROUTE_PROXY_URL, window.location.origin)
            .href,
          defaultHeaders: { Authorization: null },
          dangerouslyAllowBrowser: true,
          maxRetries: 0,
          timeout: 120_000,
        });
        break;

      case "ssooai":
        // SSOOAI线路使用SSOOAI的API密钥和地址
        const ssooaiApiKey = useOpenAIConfigStore.getState().ssooaiRoute.apiKey;
        const ssooaiProxyUrl =
          useOpenAIConfigStore.getState().ssooaiRoute.proxyUrl;

        if (!ssooaiApiKey) {
          this.openai = null;

          return;
        }

        this.openai = new OpenAI({
          apiKey: ssooaiApiKey,
          baseURL: ssooaiProxyUrl,
          dangerouslyAllowBrowser: true,
        });
        break;

      case "custom":
        this.openai = new OpenAI({
          apiKey,
          baseURL: proxyUrl,
          dangerouslyAllowBrowser: true,
        });
        break;
    }
  }

  /**
   * 验证服务是否已准备好
   */
  private validateService(silent = false): boolean {
    // 如果是 utools 线路，检查 utools 是否可用
    if (this.routeType === "utools") {
      if (!isUtoolsAvailable) {
        if (!silent)
          toast.error(t("uTools API 不可用，请确保在 uTools 环境中运行"));

        return false;
      }

      return true;
    }

    if (!this.openai) {
      const apiKey = this.getCurrentApiKey();

      if (!apiKey) {
        if (!silent) {
          if (this.routeType === "custom" || this.routeType === "ssooai") {
            toast.error(t("请在设置中输入您的 API 密钥"));
          } else {
            toast.error(t("站点 AI 线路不可用，请配置私有API或联系站点管理员"));
          }
        }
      } else {
        this.initOpenAI(silent);
        if (!this.openai) {
          if (!silent) toast.error(t("OpenAI 服务初始化失败"));

          return false;
        }
      }

      return false;
    }

    return true;
  }

  /** Send a streaming request. The optional third argument preserves existing page callers. */
  public async createChatCompletion(
    messages: ChatCompletionMessageParam[],
    callbacks: AICompletionCallbacks = {},
    options: AIRequestOptions = {},
  ): Promise<boolean> {
    const routeType = this.routeType;

    return runAICompletion(
      async (request, guarded) => {
        request.check();
        if (!this.validateService())
          throw messageError("AI服务未初始化或配置错误");
        const model = await this.resolveModel();
        request.check();

        if (this.routeType === "utools") {
          guarded.onProcessing?.("连接到 uTools AI...");

          return collectUtoolsStream(request, guarded, (onChunk) =>
            (window as any).utools.ai(
              {
                model,
                messages: messages.map(({ role, content }) => ({
                  role,
                  content,
                })),
              },
              onChunk,
            ),
          );
        }
        guarded.onProcessing?.("正在连接 OpenAI...");
        const temperature = this.getCurrentTemperature();
        const { instructions, input } = mapMessagesToResponsesParams(messages);

        try {
          return await collectResponsesStream(request, guarded, () =>
            this.openai!.responses.create(
              {
                model,
                input,
                ...(instructions !== undefined ? { instructions } : {}),
                temperature,
                store: false,
                stream: true,
              },
              { signal: request.signal, maxRetries: 0 },
            ),
          );
        } catch (error) {
          const fallbackStatus = !request.signal.aborted
            ? getFallbackStatus(error)
            : null;

          if (fallbackStatus === null) throw error;

          console.warn(
            `[OpenAIService] /v1/responses returned HTTP ${fallbackStatus} on route "${routeType}", falling back to /v1/chat/completions.`,
          );
          request.check();

          return collectOpenAIStream(request, guarded, () =>
            this.openai!.chat.completions.create(
              {
                model,
                messages,
                temperature,
                stream: true,
              },
              { signal: request.signal, maxRetries: 0 },
            ),
          );
        }
      },
      {
        ...callbacks,
        onError: (error) => {
          if (
            routeType === "default" &&
            (error as Error & { status?: number }).status === 503
          ) {
            callbacks.onError?.(
              messageError("站点 AI 线路尚未配置，请使用私有API。"),
            );
          } else callbacks.onError?.(error);
        },
      },
      options,
    );
  }

  /**
   * 测试AI线路连接
   * @param routeType 要测试的线路类型
   * @returns 返回一个Promise，成功则resolve，失败则reject
   */
  public async testConnection(routeType: AIRouteType): Promise<boolean> {
    // 保存当前线路类型
    const currentRouteType = this.routeType;

    try {
      // 临时切换到要测试的线路
      this.routeType = routeType;
      this.initOpenAI();

      // 根据不同线路类型进行测试
      switch (routeType) {
        case "default":
          // 测试默认线路
          if (!this.openai) {
            throw messageError("默认线路初始化失败");
          }

          // 简单测试API可用性
          if (this.openai) {
            await this.openai.models.list();
          } else {
            throw messageError("API客户端初始化失败");
          }

          return true;

        case "ssooai":
          // 测试SSOOAI线路
          const ssooaiApiKey =
            useOpenAIConfigStore.getState().ssooaiRoute.apiKey;
          const ssooaiProxyUrl =
            useOpenAIConfigStore.getState().ssooaiRoute.proxyUrl;

          if (!ssooaiApiKey) {
            throw messageError("请提供SSOOAI API密钥");
          }

          if (!ssooaiProxyUrl) {
            throw messageError("SSOOAI API地址配置错误");
          }

          // 临时创建SSOOAI客户端
          const ssooaiClient = new OpenAI({
            apiKey: ssooaiApiKey,
            baseURL: ssooaiProxyUrl,
            dangerouslyAllowBrowser: true,
          });

          // 测试API可用性
          await ssooaiClient.models.list();

          // 测试成功后，获取模型列表
          await useOpenAIConfigStore.getState().fetchSsooaiModels();

          return true;

        case "utools":
          // 测试utools线路
          if (!isUtoolsAvailable) {
            throw messageError("uTools API 不可用，请确保在 uTools 环境中运行");
          }

          // 检查是否有可用模型
          const utoolsModels = useOpenAIConfigStore.getState().utoolsModels;

          if (!utoolsModels || utoolsModels.length === 0) {
            throw messageError("未找到可用的 uTools 模型");
          }

          // 简单测试一下 utools.ai API 是否可用
          if (!(window as any).utools || !(window as any).utools.ai) {
            throw messageError("uTools AI 功能不可用");
          }

          return true;

        case "custom":
          // 测试自定义线路
          if (!this.openai) {
            const apiKey = useOpenAIConfigStore.getState().customRoute.apiKey;
            const proxyUrl =
              useOpenAIConfigStore.getState().customRoute.proxyUrl;

            if (!apiKey) {
              throw messageError("请提供API密钥");
            }

            if (!proxyUrl) {
              throw messageError("请提供API地址");
            }

            throw messageError("自定义线路初始化失败");
          }

          // 简单测试API可用性
          if (this.openai) {
            await this.openai.models.list();

            // 测试成功后，获取模型列表
            await useOpenAIConfigStore.getState().fetchCustomModels();
          } else {
            throw messageError("API客户端初始化失败");
          }

          return true;

        default:
          throw messageError("未知的线路类型");
      }
    } catch (error) {
      console.error("测试线路失败:", error);
      throw error;
    } finally {
      // 恢复之前的线路类型
      this.routeType = currentRouteType;
      this.initOpenAI();
    }
  }

  /**
   * 创建一个预设的OpenAI服务实例
   * @returns OpenAIService实例
   */
  public static createInstance(options?: { silent?: boolean }): OpenAIService {
    const service = new OpenAIService();

    service.syncConfig(options?.silent);

    return service;
  }

  /**
   * 更新服务配置（用于测试）
   * @param newConfig 新配置
   */
  public updateConfig(newConfig: {
    routeType: AIRouteType;
    model: string;
    temperature?: number;
  }): void {
    this.routeType = newConfig.routeType;
    this.config = {
      ...this.config,
      ...newConfig,
    };
    this.initOpenAI();
  }

  /**
   * 非流式聊天请求
   * @param options 聊天参数
   * @returns 聊天完成结果
   */
  public async chat(options: {
    messages: ChatCompletionMessageParam[];
    temperature?: number;
    max_tokens?: number;
    model?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    silent?: boolean;
  }): Promise<any> {
    const request = new AIRequestLifecycle({
      signal: options.signal,
      timeoutMs: options.timeoutMs,
    });
    let completed = false;

    try {
      request.check();
      // 验证服务是否已初始化
      if (!this.validateService(options.silent)) {
        throw messageError("AI服务未初始化或配置错误");
      }

      const modelToUse =
        options.model || (await request.wait(this.resolveModel()));
      request.check();
      const temperature = options.temperature ?? this.getCurrentTemperature();

      // 为utools线路提供特殊处理
      if (this.routeType === "utools") {
        if (!isUtoolsAvailable) {
          throw messageError("uTools API 不可用");
        }

        const utoolsMessages = options.messages.map((msg) => ({
          role: msg.role,
          content: msg.content,
        }));

        const utoolsOptions = {
          model: modelToUse,
          messages: utoolsMessages,
          temperature: temperature,
          ...(options.max_tokens !== undefined
            ? { max_tokens: options.max_tokens }
            : {}),
        };

        let responseContent = "";
        const promise = (window as any).utools.ai(
          utoolsOptions,
          (chunk: { content?: string }) => {
            if (request.active && chunk.content) {
              responseContent += chunk.content;
            }
          },
        ) as PromiseLike<unknown> & { abort?: () => void };

        request.onAbort(() => promise.abort?.());
        await request.wait(promise);
        request.check();
        completed = true;

        return {
          choices: [
            {
              message: {
                role: "assistant",
                content: responseContent,
              },
            },
          ],
        };
      }

      // 对于其他线路，使用普通的完成请求
      if (!this.openai) {
        throw messageError("OpenAI客户端未初始化");
      }

      const { instructions, input } = mapMessagesToResponsesParams(
        options.messages,
      );
      let response: unknown;

      try {
        const rawResponse = await request.wait(
          this.openai.responses.create(
            {
              model: modelToUse,
              input,
              ...(instructions !== undefined ? { instructions } : {}),
              temperature: temperature,
              store: false,
              ...(options.max_tokens !== undefined
                ? { max_output_tokens: options.max_tokens }
                : {}),
            },
            { signal: request.signal, maxRetries: 0 },
          ),
        );
        assertResponseCompleted(rawResponse);
        const content = extractResponseOutputText(rawResponse) ?? "";

        response = {
          choices: [
            {
              message: {
                role: "assistant",
                content,
              },
            },
          ],
        };
      } catch (error) {
        const fallbackStatus = !request.signal.aborted
          ? getFallbackStatus(error)
          : null;

        if (fallbackStatus === null) throw error;

        console.warn(
          `[OpenAIService] /v1/responses returned HTTP ${fallbackStatus} on route "${this.routeType}", falling back to /v1/chat/completions.`,
        );
        request.check();
        response = await request.wait(
          this.openai.chat.completions.create(
            {
              model: modelToUse,
              messages: options.messages,
              temperature: temperature,
              ...(options.max_tokens !== undefined
                ? { max_tokens: options.max_tokens }
                : {}),
            },
            { signal: request.signal, maxRetries: 0 },
          ),
        );
      }
      request.check();
      completed = true;

      return response;
    } catch (error) {
      const normalized = normalizeAIError(
        request.signal.aborted ? request.signal.reason : error,
      );
      if (!options.silent && !request.cancelled) {
        console.error("AI请求失败:", normalized);
      }
      throw normalized;
    } finally {
      request.dispose(!completed);
    }
  }
}

// 导出单例实例
export const openAIService = OpenAIService.createInstance();
