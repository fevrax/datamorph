import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GENERATE_DB_MODEL_QUICK_PROMPT,
  JSON_TO_CSV_QUICK_PROMPT,
  buildDataFormatConvertPrompt,
  buildJsonAIRepairPrompt,
  buildJsonTypeConvertPrompt,
  exceedsAIToolPromptLimit,
} from "./aiToolPrompts";

test("database model quick prompt requires both MySQL DDL and ORM model output", () => {
  assert.match(GENERATE_DB_MODEL_QUICK_PROMPT, /MySQL/);
  assert.match(GENERATE_DB_MODEL_QUICK_PROMPT, /CREATE TABLE/);
  assert.match(GENERATE_DB_MODEL_QUICK_PROMPT, /ORM/);
});

test("prompt length limit reserves space for fixed prompt templates and built-in quick prompts", () => {
  const maxTokens = 10_000;
  const nearLimitJson = "x".repeat(9_812);
  const exactLimitJson = "x".repeat(10_000);
  const overLimitJson = "x".repeat(10_001);

  const repairTemplate = buildJsonAIRepairPrompt("");
  assert.equal(
    exceedsAIToolPromptLimit({
      promptText: buildJsonAIRepairPrompt(nearLimitJson),
      fixedTemplateText: repairTemplate,
      maxTokens,
    }),
    false,
  );
  assert.equal(
    exceedsAIToolPromptLimit({
      promptText: buildJsonAIRepairPrompt(exactLimitJson),
      fixedTemplateText: repairTemplate,
      maxTokens,
    }),
    false,
  );
  assert.equal(
    exceedsAIToolPromptLimit({
      promptText: buildJsonAIRepairPrompt(overLimitJson),
      fixedTemplateText: repairTemplate,
      maxTokens,
    }),
    true,
  );

  const formatTemplate = buildDataFormatConvertPrompt({
    prompt: "",
    inputFormat: "json",
    inputFormatLabel: "JSON",
    inputValue: "",
  });
  assert.equal(
    exceedsAIToolPromptLimit({
      promptText: buildDataFormatConvertPrompt({
        prompt: JSON_TO_CSV_QUICK_PROMPT,
        inputFormat: "json",
        inputFormatLabel: "JSON",
        inputValue: exactLimitJson,
      }),
      fixedTemplateText: formatTemplate,
      maxTokens,
      userPrompt: JSON_TO_CSV_QUICK_PROMPT,
      builtInQuickPrompts: [JSON_TO_CSV_QUICK_PROMPT],
    }),
    false,
  );
  assert.equal(
    exceedsAIToolPromptLimit({
      promptText: buildDataFormatConvertPrompt({
        prompt: "custom prompt",
        inputFormat: "json",
        inputFormatLabel: "JSON",
        inputValue: exactLimitJson,
      }),
      fixedTemplateText: formatTemplate,
      maxTokens,
      userPrompt: "custom prompt",
      builtInQuickPrompts: [JSON_TO_CSV_QUICK_PROMPT],
    }),
    true,
  );

  const typeTemplate = buildJsonTypeConvertPrompt({
    prompt: "",
    inputValue: "",
  });
  assert.equal(
    exceedsAIToolPromptLimit({
      promptText: buildJsonTypeConvertPrompt({
        prompt: GENERATE_DB_MODEL_QUICK_PROMPT,
        inputValue: exactLimitJson,
      }),
      fixedTemplateText: typeTemplate,
      maxTokens,
      userPrompt: GENERATE_DB_MODEL_QUICK_PROMPT,
      builtInQuickPrompts: [GENERATE_DB_MODEL_QUICK_PROMPT],
    }),
    false,
  );
  assert.equal(
    exceedsAIToolPromptLimit({
      promptText: buildJsonTypeConvertPrompt({
        prompt: GENERATE_DB_MODEL_QUICK_PROMPT,
        inputValue: overLimitJson,
      }),
      fixedTemplateText: typeTemplate,
      maxTokens,
      userPrompt: GENERATE_DB_MODEL_QUICK_PROMPT,
      builtInQuickPrompts: [GENERATE_DB_MODEL_QUICK_PROMPT],
    }),
    true,
  );
});

test("JSON to CSV prompt allows structural flattening without conflicting with general constraints", () => {
  const promptText = buildDataFormatConvertPrompt({
    prompt: JSON_TO_CSV_QUICK_PROMPT,
    inputFormat: "json",
    inputFormatLabel: "JSON",
    inputValue: JSON.stringify([{ id: 1, user: { name: "Alice" } }]),
  });

  assert.match(promptText, /user\.name/);
  assert.match(promptText, /展平/);
  assert.match(promptText, /除非目标格式或用户需求明确要求进行结构变换/);
  assert.doesNotMatch(promptText, /完整保留所有原始字段名、字段顺序、嵌套层级/);
});
