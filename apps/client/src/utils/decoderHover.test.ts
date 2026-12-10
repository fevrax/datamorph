import assert from "node:assert/strict";
import test from "node:test";
import { setLocalePreference } from "@/i18n/locale";
import {
  buildDecoderHoverContents,
  buildSmartDisplayHoverContents,
} from "@/components/monacoEditor/decorations/hoverContent";

test("decoder hover places action links above decoded content and keeps decoded body untrusted", () => {
  try {
    setLocalePreference("zh-CN");
    const longDecoded = "*line*\n".repeat(2500);
    const contents = buildDecoderHoverContents(
      [
        {
          kind: "base64",
          start: 0,
          end: 20,
          raw: "KmxpbmUqCg==",
          decoded: longDecoded,
        },
      ],
      "UTC",
    );

    assert.equal(contents.length, 3);
    assert.equal(contents[0].value, "**Base64 解码**");
    assert.equal(contents[0].isTrusted, undefined);
    assert.match(contents[1].value, /command:datamorph\.copyDecoded\?/);
    assert.match(contents[1].value, /command:datamorph\.openDecoded\?/);
    assert.doesNotMatch(contents[1].value, /command:datamorph\.openLink\?/);
    assert.deepEqual(contents[1].isTrusted?.enabledCommands, [
      "datamorph.copyDecoded",
      "datamorph.openDecoded",
      "datamorph.openLink",
    ]);
    assert.equal(contents[2].isTrusted, undefined);
    assert.ok(contents[2].value.startsWith("\\*line\\*\n"));
    assert.ok(contents[2].value.length < longDecoded.length * 2);
  } finally {
    setLocalePreference(undefined);
  }
});

test("decoder hover includes open-link action above URL content and keeps timestamp/image actions at top", () => {
  try {
    setLocalePreference("zh-CN");
    const urlContents = buildDecoderHoverContents(
      [
        {
          kind: "url",
          start: 0,
          end: 30,
          raw: "https%3A%2F%2Fexample.com",
          decoded: "https://example.com/path?a=1",
        },
      ],
      "UTC",
    );
    assert.equal(urlContents.length, 3);
    assert.equal(urlContents[0].value, "**URL 解码**");
    assert.match(urlContents[1].value, /command:datamorph\.openLink\?/);
    assert.match(urlContents[2].value, /https:\/\/example\\\.com/);
    assert.equal(urlContents[2].isTrusted, undefined);

    const timestampContents = buildDecoderHoverContents(
      [
        {
          kind: "timestamp",
          start: 0,
          end: 13,
          raw: "1750563586000",
          decoded: "2025-06-22 03:39:46",
        },
      ],
      "UTC",
    );
    assert.equal(timestampContents.length, 3);
    assert.match(
      timestampContents[0].value,
      /command:datamorph\.selectTimeZone/,
    );
    assert.match(
      timestampContents[1].value,
      /command:datamorph\.copyDecoded\?/,
    );
    assert.equal(timestampContents[2].value, "2025-06-22 03:39:46");
    assert.equal(timestampContents[2].isTrusted, undefined);

    const imageContents = buildDecoderHoverContents(
      [
        {
          kind: "image",
          start: 0,
          end: 29,
          raw: "https://example.com/a.png",
          decoded: "https://example.com/a.png",
        },
      ],
      "UTC",
    );
    assert.equal(imageContents.length, 3);
    assert.equal(imageContents[0].value, "**图片预览**");
    assert.match(imageContents[1].value, /command:datamorph\.previewImage\?/);
    assert.match(imageContents[2].value, /command:datamorph\.copyDecoded\?/);
    assert.match(imageContents[2].value, /command:datamorph\.openLink\?/);
  } finally {
    setLocalePreference(undefined);
  }
});

test("smart display hover places action links and truncation notice above preview blocks", () => {
  try {
    setLocalePreference("zh-CN");
    const embedded = buildSmartDisplayHoverContents(
      [
        {
          start: 0,
          end: 20,
          kind: "embeddedJson",
          label: "JSON 字符串",
          preview: '{\n  "a": "```"\n}',
          content: '{\n  "a": "```"\n}',
          truncated: true,
        },
      ],
      "editor-1",
      7,
    );

    assert.equal(embedded.length, 4);
    assert.equal(embedded[0].value, "**JSON 字符串**");
    assert.match(
      embedded[1].value,
      /^\[复制 JSON\]\(command:datamorph\.smartCopy\?.*\) · \[新标签打开\]\(command:datamorph\.smartOpen\?.*\)$/,
    );
    assert.deepEqual(embedded[1].isTrusted?.enabledCommands, [
      "datamorph.smartCopy",
      "datamorph.smartOpen",
    ]);
    assert.equal(
      embedded[2].value,
      "预览已截断，复制或新标签打开可查看完整内容。",
    );
    assert.equal(embedded[2].isTrusted, undefined);
    assert.ok(embedded[3].value.startsWith("````json\n"));
    assert.equal(embedded[3].isTrusted, undefined);

    setLocalePreference("en");
    const color = buildSmartDisplayHoverContents(
      [
        {
          start: 0,
          end: 9,
          kind: "color",
          label: "颜色预览",
          preview: "#1677ff",
          content: "#1677ff",
          color: "#1677ff",
        },
      ],
      "editor-1",
      8,
    );

    assert.equal(color.length, 3);
    assert.equal(color[0].value, "**Color preview**");
    assert.match(
      color[1].value,
      /^\[Copy content\]\(command:datamorph\.smartCopy\?.*\)$/,
    );
    assert.doesNotMatch(color[1].value, /command:datamorph\.smartOpen/);
    assert.equal(color[2].value, "```text\n#1677ff\n```");
    assert.equal(color[2].isTrusted, undefined);
  } finally {
    setLocalePreference(undefined);
  }
});
