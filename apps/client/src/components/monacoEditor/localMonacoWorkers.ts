import type { Environment } from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import CssWorker from "monaco-editor/language/css/css.worker.js?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker.js?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";

// Vite resolves each worker against the same installed Monaco version as
// the editor, including when desktop and uTools use a relative asset base.
const workerConstructors: Partial<
  Record<string, new (options?: WorkerOptions) => Worker>
> = {
  json: JsonWorker,
  css: CssWorker,
  scss: CssWorker,
  less: CssWorker,
  html: HtmlWorker,
  handlebars: HtmlWorker,
  razor: HtmlWorker,
  javascript: TypeScriptWorker,
  typescript: TypeScriptWorker,
};

const environment: Environment = {
  getWorker(_workerId, label) {
    const WorkerConstructor = workerConstructors[label] ?? EditorWorker;
    return new WorkerConstructor({ name: `datamorph-monaco-${label}` });
  },
};

(
  globalThis as typeof globalThis & { MonacoEnvironment: Environment }
).MonacoEnvironment = environment;
