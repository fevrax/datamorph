import { t } from "@/i18n";
import type { DecoderKind, DecodedToken } from "./detectors";
import type { SmartHint } from "@/workers/smartDisplay";

export interface HoverMarkdownString {
  value: string;
  isTrusted?: {
    readonly enabledCommands: readonly string[];
  };
}

const DECODER_TITLES: Record<DecoderKind, () => string> = {
  timestamp: () => t("时间戳"),
  base64: () => t("Base64 解码"),
  unicode: () => t("Unicode 解码"),
  url: () => t("URL 解码"),
  image: () => t("图片预览"),
};

const MAX_DECODER_HOVER_CHARS = 12000;

export function escapeHoverMarkdown(text: string): string {
  return text.replace(/[\\`*_{}\[\]()<>#+.!|]/g, "\\$&");
}

export function formatHoverCodeBlock(value: string, language: string): string {
  const fence = "`".repeat(
    Math.max(
      3,
      ...[...value.matchAll(/`+/g)].map((match) => match[0].length + 1),
    ),
  );
  return `${fence}${language}\n${value}\n${fence}`;
}

export function buildDecoderHoverContents(
  tokens: readonly DecodedToken[],
  timeZone: string,
): HoverMarkdownString[] {
  return tokens.flatMap((token): HoverMarkdownString[] => {
    const args = encodeURIComponent(JSON.stringify([token.decoded]));
    const header: HoverMarkdownString =
      token.kind === "timestamp"
        ? {
            value:
              `**${DECODER_TITLES.timestamp()}**` +
              t(" · {0} · [切换时区](command:datamorph.selectTimeZone)", {
                0: escapeHoverMarkdown(timeZone),
              }),
            isTrusted: { enabledCommands: ["datamorph.selectTimeZone"] },
          }
        : { value: `**${DECODER_TITLES[token.kind]()}**` };

    const actions: HoverMarkdownString = {
      value:
        t(
          "[复制](command:datamorph.copyDecoded?{0}) · [新标签打开](command:datamorph.openDecoded?{1})",
          { 0: args, 1: args },
        ) +
        (/^https?:\/\//i.test(token.decoded)
          ? t(" · [打开链接](command:datamorph.openLink?{0})", {
              0: args,
            })
          : ""),
      isTrusted: {
        enabledCommands: [
          "datamorph.copyDecoded",
          "datamorph.openDecoded",
          "datamorph.openLink",
        ],
      },
    };

    if (token.kind === "image") {
      return [
        header,
        {
          value: t("[打开图片预览](command:datamorph.previewImage?{0})", {
            0: args,
          }),
          isTrusted: { enabledCommands: ["datamorph.previewImage"] },
        },
        actions,
      ];
    }

    return [
      header,
      actions,
      {
        value: escapeHoverMarkdown(
          token.decoded.slice(0, MAX_DECODER_HOVER_CHARS),
        ),
      },
    ];
  });
}

export function buildSmartDisplayHoverContents(
  hints: readonly SmartHint[],
  editorId: string,
  actionId: number,
): HoverMarkdownString[] {
  const contents: HoverMarkdownString[] = [];
  hints.forEach((hint, index) => {
    const label =
      hint.kind === "color"
        ? t("颜色预览")
        : hint.kind === "embeddedJson"
          ? t("JSON 字符串")
          : hint.label;
    contents.push({ value: `**${escapeHoverMarkdown(label)}**` });

    if (hint.content !== undefined) {
      const args = encodeURIComponent(
        JSON.stringify([editorId, actionId, index]),
      );
      const copyLabel =
        hint.kind === "embeddedJson" ? t("复制 JSON") : t("复制内容");
      const openLink =
        hint.kind === "color"
          ? ""
          : t(" · [新标签打开](command:datamorph.smartOpen?{0})", {
              0: args,
            });
      contents.push({
        value: `[${copyLabel}](command:datamorph.smartCopy?${args})${openLink}`,
        isTrusted: {
          enabledCommands: ["datamorph.smartCopy", "datamorph.smartOpen"],
        },
      });
    }

    if (hint.truncated) {
      contents.push({
        value: t("预览已截断，复制或新标签打开可查看完整内容。"),
      });
    }

    if (hint.preview) {
      contents.push({
        value: formatHoverCodeBlock(
          hint.preview,
          hint.kind === "embeddedJson" ? "json" : "text",
        ),
      });
    }
  });
  return contents;
}
