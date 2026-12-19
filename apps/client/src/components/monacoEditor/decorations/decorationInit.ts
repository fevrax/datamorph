import "../localMonacoWorkers";
import * as monaco from "monaco-editor";
import { registerFormatProviders } from "../formatDocument";
import { dataLanguageDefinitions } from "../dataLanguageDefinitions";
import { DATA_FORMATS } from "@/utils/dataFormats";
import { registerDecoderProviders } from "./decoderEngine";
import { registerEditorTheme } from "../editorTheme";
let baseProviderRegistered = false;
let initPromise: Promise<typeof monaco> | null = null;

/** 所有编辑器共享打包的 Monaco，不使用 AMD loader 或 CDN。 */
export const initMonacoGlobally = () => {
  return (initPromise ??= Promise.resolve()
    .then(() => {
      registerEditorTheme(monaco);

      for (const { id, highlighter } of DATA_FORMATS) {
        if (highlighter === "builtin") continue;
        const definition = dataLanguageDefinitions[highlighter];
        if (!monaco.languages.getLanguages().some((lang) => lang.id === id)) {
          monaco.languages.register({ id });
        }
        monaco.languages.setMonarchTokensProvider(id, definition);
        monaco.languages.setLanguageConfiguration(id, {
          brackets: [
            ["{", "}"],
            ["[", "]"],
          ],
          autoClosingPairs: [
            { open: '"', close: '"' },
            { open: "[", close: "]" },
            { open: "{", close: "}" },
          ],
        });
      }

      registerFormatProviders();
      return monaco;
    })
    .catch((error) => {
      initPromise = null;
      throw error;
    }));
};

/**
 * 注册Base64、Unicode、URL全局悬停提供者
 * 这些提供者将在 JSON、JSON5 和普通文本编辑器中共享使用
 */
export const registerGlobalBase64Provider = () => {
  if (baseProviderRegistered) return;
  registerDecoderProviders();
  baseProviderRegistered = true;
};
