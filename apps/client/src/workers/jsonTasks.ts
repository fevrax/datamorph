import { messageError } from "@/i18n/diagnostics";
import type { TaskResult } from "./client";
import { parseDataFormat } from "@/utils/dataFormatConverter";
import { supportsJsonOperations } from "../utils/dataFormats";
import { jsonrepair } from "jsonrepair";
import { format as jsonFormattingEdits } from "jsonc-parser";
import { queryJsonPath } from "@/utils/jsonPath";
import {
  parseJson,
  stringifyJson,
  sortJson,
  removeJsonComments,
  escapeJson,
  jsonParseError,
  json5ParseError,
} from "@/utils/json";
export type JsonTask =
  | "parse"
  | "validate"
  | "format"
  | "format-first-paste"
  | "compress"
  | "sort"
  | "repair"
  | "query"
  | "escape"
  | "unescape"
  | "comments";
export interface JsonTaskInput {
  action: JsonTask;
  content: string;
  language?: string;
  indent?: number;
  insertSpaces?: boolean;
  direction?: "asc" | "desc";
  query?: string;
}
export function executeJsonTask(input: JsonTaskInput): TaskResult {
  const { content, action, indent = 2, language = "json" } = input;
  const space = input.insertSpaces === false ? "\t" : indent;
  if (action !== "validate" && !supportsJsonOperations(language))
    throw messageError("{0} 暂不支持 JSON 专用操作，请使用数据格式转换工具", {
      0: language.toUpperCase(),
    });
  if (action === "format-first-paste") {
    // Validate strictly, but never reserialize the parsed value: duplicates,
    // number spellings, escaped strings and key order belong to the user.
    try {
      JSON.parse(content);
    } catch {
      return {};
    }
    const edits = jsonFormattingEdits(content, undefined, {
      tabSize: indent,
      insertSpaces: input.insertSpaces !== false,
    });
    if (!edits.length) return {};
    // The formatter emits whitespace edits in document order. Join once so a
    // large, minified paste doesn't repeatedly copy the entire document.
    const pieces: string[] = [];
    let offset = 0;
    for (const edit of edits) {
      pieces.push(content.slice(offset, edit.offset), edit.content);
      offset = edit.offset + edit.length;
    }
    pieces.push(content.slice(offset));
    return { content: pieces.join("") };
  }
  if (action === "parse") return { data: parseJson(content) };
  if (action === "validate") {
    if (!content.trim() || !["json", "json5"].includes(language)) return {};
    const error =
      language === "json5" ? json5ParseError(content) : jsonParseError(content);
    return error
      ? {
          error: {
            message: error.message,
            diagnostic: error.diagnostic,
            detail: error.error?.message,
            line: error.line,
            column: error.column,
          },
        }
      : {};
  }
  if (action === "repair") return { content: jsonrepair(content) };
  if (action === "comments") return { content: removeJsonComments(content) };
  if (action === "escape") return { content: escapeJson(content) };
  if (action === "unescape") {
    try {
      const decoded = JSON.parse('"' + content + '"');
      return { content: typeof decoded === "string" ? decoded : content };
    } catch {
      const decoded = JSON.parse(content);
      if (typeof decoded !== "string") throw messageError("内容不是转义字符串");
      return { content: decoded };
    }
  }
  if (action === "sort")
    return {
      content: stringifyJson(
        parseJson(sortJson(parseJson(content), input.direction || "asc")),
        space,
      ),
    };
  const value =
    language === "json5"
      ? parseDataFormat(content, "json5")
      : parseJson(content);
  if (action === "query") {
    const matches = queryJsonPath(value, input.query || "");
    return {
      content: stringifyJson(matches, space),
      matchCount: matches.length,
    };
  }
  return {
    content: stringifyJson(value, action === "compress" ? undefined : space),
  };
}
