import { isDesktopApp } from "@/platform";
import { isWorkspaceLocked } from "@/platform/workspaceEditLock";
import { t } from "@/i18n";
import { messageError } from "@/i18n/diagnostics";
import { create } from "zustand";
import { devtools, subscribeWithSelector } from "zustand/middleware";
import {
  AI_ROUTE_CONFIG_KEYS,
  AI_ROUTE_MODEL_KEYS,
  getAIModels,
} from "../services/aiModelSelection";

import { storage } from "@/lib/indexedDBStore";

// 检查 utools 是否可用
const isUtoolsAvailable = typeof window !== "undefined" && "utools" in window;

// AI 路由类型
export type AIRouteType = "default" | "utools" | "ssooai" | "custom";

// 默认线路配置
interface DefaultRouteConfig {
  model: string;
  temperature: number;
}

// Utools线路配置
interface UtoolsRouteConfig {
  model: string;
  temperature: number;
}

// SSOOAI线路配置
interface SsooaiRouteConfig {
  model: string;
  apiKey: string;
  proxyUrl: string;
  temperature: number;
}

// 自定义线路配置
interface CustomRouteConfig {
  apiKey: string;
  model: string;
  proxyUrl: string;
  temperature: number;
}

// OpenAI 客户端配置接口
export interface OpenAIConfig {
  routeType: AIRouteType;
  defaultRoute: DefaultRouteConfig;
  utoolsRoute: UtoolsRouteConfig;
  ssooaiRoute: SsooaiRouteConfig;
  customRoute: CustomRouteConfig;
  defaultModels: Array<{ value: string; label: string }>;
  utoolsModels: Array<{ value: string; label: string }>;
  ssooaiModels: Array<{ value: string; label: string }>;
  customModels: Array<{ value: string; label: string }>;
  // 线路启用状态
  routeEnabled: {
    default: boolean; // 站点线路由部署者在服务端配置
    utools: boolean;
    ssooai: boolean;
    custom: boolean;
  };
}
const defaultOpenAIConfig: OpenAIConfig = {
  routeType: isDesktopApp ? "custom" : "default",
  defaultRoute: {
    model: "",
    temperature: 0.7,
  },
  utoolsRoute: {
    model: "",
    temperature: 0.7,
  },
  ssooaiRoute: {
    apiKey: "",
    model: "",
    proxyUrl: "https://api.ssooai.com/v1",
    temperature: 0.7,
  },
  customRoute: {
    apiKey: "",
    model: "",
    proxyUrl: "https://api.ssooai.com/v1",
    temperature: 0.7,
  },
  defaultModels: [],
  utoolsModels: [],
  ssooaiModels: [],
  customModels: [],
  routeEnabled: {
    default: true,
    utools: true, // uTools线路默认启用
    ssooai: false,
    custom: false,
  },
};

// 默认线路只访问同源服务端代理。共享密钥不得写入前端或 VITE_* 环境变量。
export const DEFAULT_ROUTE_PROXY_URL = "/api/ai/v1";

const BD_OPENAI_CONFIG_KEY = "openai-config";

interface OpenAIConfigStore extends OpenAIConfig {
  updateConfig: (config: Partial<OpenAIConfig>) => void;
  updateDefaultRouteConfig: (config: Partial<DefaultRouteConfig>) => void;
  updateUtoolsRouteConfig: (config: Partial<UtoolsRouteConfig>) => void;
  updateSsooaiRouteConfig: (config: Partial<SsooaiRouteConfig>) => void;
  updateCustomRouteConfig: (config: Partial<CustomRouteConfig>) => void;
  updateRouteEnabled: (routeType: AIRouteType, enabled: boolean) => void;
  resetConfig: () => void;
  syncConfig: (options?: { throwOnError?: boolean }) => Promise<void>;
  flushConfig: () => Promise<void>;
  fetchDefaultModels: () => Promise<void>;
  fetchUtoolsModels: () => Promise<void>;
  fetchSsooaiModels: () => Promise<void>;
  fetchCustomModels: () => Promise<void>;
  fetchModels: (route: AIRouteType) => Promise<void>;

  // 获取当前线路的配置
  getCurrentRouteConfig: () =>
    | DefaultRouteConfig
    | UtoolsRouteConfig
    | SsooaiRouteConfig
    | CustomRouteConfig;

  // 获取当前线路的有效 API Key
  getCurrentApiKey: () => string;

  // 获取当前线路的有效 API 地址
  getCurrentProxyUrl: () => string;

  // 获取当前线路的有效模型
  getCurrentModel: () => string;
}

export const useOpenAIConfigStore = create<OpenAIConfigStore>()(
  subscribeWithSelector(
    devtools(
      (set, get) => {
        const modelRequests = { default: 0, utools: 0, ssooai: 0, custom: 0 };
        type ConfigEdit = (state: OpenAIConfigStore) => Partial<OpenAIConfig>;
        const pendingEdits: ConfigEdit[] = [];
        // 辅助函数：获取可序列化状态
        const getSerializableState = () => {
          const state = get();

          return {
            routeType: state.routeType,
            defaultRoute: state.defaultRoute,
            utoolsRoute: state.utoolsRoute,
            ssooaiRoute: state.ssooaiRoute,
            customRoute: state.customRoute,
            routeEnabled: state.routeEnabled,
          };
        };
        let pendingWrite = Promise.resolve();
        let configLoaded = false;
        let configHydration: Promise<void> | undefined;
        const persistConfig = () => {
          // Model discovery can still update the UI during a read failure.
          // The explicit flush hydrates first, and background writes wait for
          // a successful read before touching existing credentials.
          if (!configLoaded) return Promise.resolve();
          const snapshot = getSerializableState();
          const write = pendingWrite.then(async () => {
            await storage.setItem(BD_OPENAI_CONFIG_KEY, snapshot);
          });
          pendingWrite = write.catch(() => {});
          return write;
        };
        const updateAndPersist = (edit: ConfigEdit) => {
          if (isWorkspaceLocked()) return;
          // An explicit edit can match a default, such as clearing an API
          // key before the saved value is readable.
          if (!configLoaded) pendingEdits.push(edit);
          set(edit);
          void persistConfig().catch((error) =>
            console.error("Failed to save AI settings:", error),
          );
        };

        return {
          ...defaultOpenAIConfig,
          flushConfig: async () => {
            await get().syncConfig({ throwOnError: true });
            const before = JSON.stringify(getSerializableState());
            await persistConfig();
            if (JSON.stringify(getSerializableState()) !== before) {
              throw new Error("AI settings changed while saving");
            }
          },

          updateConfig: (config) => updateAndPersist(() => config),

          updateDefaultRouteConfig: (config) =>
            updateAndPersist((state) => ({
              defaultRoute: { ...state.defaultRoute, ...config },
            })),

          updateUtoolsRouteConfig: (config) =>
            updateAndPersist((state) => ({
              utoolsRoute: { ...state.utoolsRoute, ...config },
            })),

          updateSsooaiRouteConfig: (config) =>
            updateAndPersist((state) => ({
              ssooaiRoute: { ...state.ssooaiRoute, ...config },
              ...((config.apiKey !== undefined &&
                config.apiKey !== state.ssooaiRoute.apiKey) ||
              (config.proxyUrl !== undefined &&
                config.proxyUrl !== state.ssooaiRoute.proxyUrl)
                ? {
                    ssooaiModels: [],
                    ssooaiRoute: { ...state.ssooaiRoute, ...config, model: "" },
                  }
                : {}),
            })),

          updateCustomRouteConfig: (config) =>
            updateAndPersist((state) => ({
              customRoute: { ...state.customRoute, ...config },
              ...((config.apiKey !== undefined &&
                config.apiKey !== state.customRoute.apiKey) ||
              (config.proxyUrl !== undefined &&
                config.proxyUrl !== state.customRoute.proxyUrl)
                ? {
                    customModels: [],
                    customRoute: { ...state.customRoute, ...config, model: "" },
                  }
                : {}),
            })),

          updateRouteEnabled: (routeType: AIRouteType, enabled: boolean) =>
            updateAndPersist((state) => ({
              routeEnabled: {
                ...state.routeEnabled,
                [routeType]: enabled,
              },
            })),

          resetConfig: () => {
            if (isWorkspaceLocked()) return;
            pendingEdits.length = 0;
            for (const route of Object.keys(modelRequests) as AIRouteType[])
              modelRequests[route]++;
            set(defaultOpenAIConfig);
          },

          syncConfig: ({ throwOnError = false } = {}) => {
            if (configLoaded) return Promise.resolve();
            const read = (configHydration ??= (async () => {
              const savedConfig = await storage.getItem(BD_OPENAI_CONFIG_KEY);
              const edits = pendingEdits.splice(0);
              configLoaded = true;
              if (savedConfig) {
                const saved = savedConfig as Partial<OpenAIConfig>;
                set((state) => {
                  const restored: OpenAIConfigStore = {
                    ...state,
                    routeType:
                      isDesktopApp && saved.routeType === "default"
                        ? "custom"
                        : saved.routeType || state.routeType,
                    defaultRoute: saved.defaultRoute || state.defaultRoute,
                    utoolsRoute: saved.utoolsRoute || state.utoolsRoute,
                    ssooaiRoute: saved.ssooaiRoute || state.ssooaiRoute,
                    customRoute: saved.customRoute || state.customRoute,
                    routeEnabled: {
                      ...state.routeEnabled,
                      ...saved.routeEnabled,
                      default: true,
                    },
                  };
                  return edits.reduce(
                    (current, edit) => ({ ...current, ...edit(current) }),
                    restored,
                  );
                });
              }
              if (edits.length) {
                void persistConfig().catch((error) =>
                  console.error("Failed to save recovered AI settings:", error),
                );
              }
            })().finally(() => {
              configHydration = undefined;
            }));
            return throwOnError
              ? read
              : read.catch((error) =>
                  console.error("Failed to sync OpenAI config:", error),
                );
          },

          fetchDefaultModels: () => get().fetchModels("default"),
          fetchUtoolsModels: () => get().fetchModels("utools"),
          fetchSsooaiModels: () => get().fetchModels("ssooai"),
          fetchCustomModels: () => get().fetchModels("custom"),

          fetchModels: async (route) => {
            if (isWorkspaceLocked()) return;
            if (route === "default" && isDesktopApp) {
              throw messageError(
                "站点 AI 线路不可用，请配置私有API或联系站点管理员",
              );
            }
            const key = AI_ROUTE_CONFIG_KEYS[route];
            const listKey = AI_ROUTE_MODEL_KEYS[route];
            const initial = get()[key];
            const credentials =
              "apiKey" in initial
                ? { apiKey: initial.apiKey, proxyUrl: initial.proxyUrl }
                : null;
            const requestId = ++modelRequests[route];
            const isCurrent = () => {
              const current = get()[key];
              return (
                !isWorkspaceLocked() &&
                requestId === modelRequests[route] &&
                (!credentials ||
                  ("apiKey" in current &&
                    current.apiKey === credentials.apiKey &&
                    current.proxyUrl === credentials.proxyUrl))
              );
            };
            try {
              let models: Array<{ value: string; label: string }>;
              if (route === "utools") {
                if (!isUtoolsAvailable) throw messageError("uTools API 不可用");
                const result = await (window as any).utools.allAiModels();
                if (!Array.isArray(result))
                  throw messageError("模型列表格式不正确");
                models = result.flatMap((model) =>
                  typeof model?.id === "string" && model.id.trim()
                    ? [
                        {
                          value: model.id,
                          label: `${model.label || model.id}${model.cost > 0 ? t(" ({0}积分)", { 0: model.cost }) : ""}`,
                        },
                      ]
                    : [],
                );
              } else {
                if (
                  credentials &&
                  (!credentials.apiKey || !credentials.proxyUrl)
                )
                  throw messageError("请先配置 API 地址和密钥");
                const baseURL =
                  credentials?.proxyUrl.replace(/\/+$/, "") ||
                  DEFAULT_ROUTE_PROXY_URL;
                const response = await fetch(`${baseURL}/models`, {
                  headers: credentials
                    ? { Authorization: `Bearer ${credentials.apiKey}` }
                    : undefined,
                  signal: AbortSignal.timeout(10000),
                });
                if (!response.ok)
                  throw messageError(
                    route === "default" && response.status === 503
                      ? "站点API尚未配置，请联系管理员或使用私有API"
                      : "获取模型失败，请检查 API 配置后重试",
                  );
                const data = await response.json();
                if (!Array.isArray(data?.data))
                  throw messageError("模型列表格式不正确");
                models = data.data.flatMap((item: { id?: unknown }) =>
                  typeof item?.id === "string" && item.id.trim()
                    ? [{ value: item.id, label: item.id }]
                    : [],
                );
              }
              models = [
                ...new Map(
                  models.map((model) => [model.value, model]),
                ).values(),
              ];
              if (!isCurrent()) return;
              set((state) => ({
                [listKey]: models,
                [key]: {
                  ...state[key],
                  model: models.some((m) => m.value === state[key].model)
                    ? state[key].model
                    : models[0]?.value || "",
                },
              }));
              await persistConfig();
            } catch (error) {
              if (!isCurrent()) return;
              set((state) => ({
                [listKey]: [],
                [key]: { ...state[key], model: "" },
              }));
              throw error;
            }
          },

          // 获取当前线路的配置
          getCurrentRouteConfig: () => {
            const state = get();

            switch (state.routeType) {
              case "default":
                return state.defaultRoute;
              case "utools":
                return state.utoolsRoute;
              case "ssooai":
                return state.ssooaiRoute;
              case "custom":
                return state.customRoute;
              default:
                return state.defaultRoute;
            }
          },

          // 获取当前线路的 API Key
          getCurrentApiKey: () => {
            const state = get();

            switch (state.routeType) {
              case "default":
              case "utools":
                return "";
              case "ssooai":
                return state.ssooaiRoute.apiKey;
              case "custom":
                return state.customRoute.apiKey;
              default:
                return "";
            }
          },

          // 获取当前线路的 API 地址
          getCurrentProxyUrl: () => {
            const state = get();

            switch (state.routeType) {
              case "default":
                return DEFAULT_ROUTE_PROXY_URL;
              case "utools":
                return "";
              case "ssooai":
                return state.ssooaiRoute.proxyUrl;
              case "custom":
                return state.customRoute.proxyUrl;
              default:
                return DEFAULT_ROUTE_PROXY_URL;
            }
          },

          // 获取当前线路的模型
          getCurrentModel: () => {
            const config = get().getCurrentRouteConfig();

            return getAIModels(get(), get().routeType).some(
              (model) => model.value === config.model,
            )
              ? config.model
              : "";
          },
        };
      },
      {
        name: "OpenAIConfigStore",
        enabled: true,
      },
    ),
  ),
);

// 注意：所有的更新操作已经在各自的方法中包含了保存到存储的逻辑
// 不需要额外的订阅来保存，这可能导致序列化错误
