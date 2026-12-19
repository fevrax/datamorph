import { test } from "node:test";
import assert from "node:assert/strict";
import { executeJsonTask } from "./jsonTasks";

const format = (content: string) =>
  executeJsonTask({
    action: "format-first-paste",
    content,
    indent: 4,
    insertSpaces: false,
  }).content;

test("first-paste formatting only changes whitespace outside JSON tokens", () => {
  const source = String.raw`{"z":9007199254740993,"1":123456789012345678901234567890,"z":1.200e+02,"s":"{\"name\":\"\u0061\"}","a":[null,false]}`;
  assert.equal(
    format(source),
    String.raw`{
	"z": 9007199254740993,
	"1": 123456789012345678901234567890,
	"z": 1.200e+02,
	"s": "{\"name\":\"\u0061\"}",
	"a": [
		null,
		false
	]
}`,
  );
});
test("invalid or already formatted input is left untouched", () => {
  for (const text of [
    '{"bad":}',
    '{"trailing":1,}',
    "{/*comment*/}",
    "yaml: true",
    "{}",
    "  ",
  ])
    assert.equal(format(text), undefined);
});
