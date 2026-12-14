import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_ERROR_HINT, INSTRUCTIONS, appendErrorHint, determineErrorHintOrNull } from "../src/knowledge.ts";
import { TOOLS } from "../src/tools.ts";

const TOOL_NAME_PATTERN = /\b(?:[a-z]+_)+[a-z]+\b/g;

test("every tool name in the instructions and the hints is a real tool", () => {
  const allToolName = new Set(TOOLS.map((t) => t.name));
  const allText = [INSTRUCTIONS, ...ALL_ERROR_HINT.map((h) => h.hint)].join("\n");
  const allCandidate = [...allText.matchAll(TOOL_NAME_PATTERN)].map((m) => m[0]);
  const allUnknown = allCandidate.filter((name) => name.includes("_") && allToolName.has(name) === false && /^(create|get|list|set|update|start|register|respond|upload|unfreeze|freeze|refresh|retry)_/.test(name));

  assert.deepEqual([...new Set(allUnknown)], []);
});

test("a bunq error with a known text gets its next step", () => {
  const message =
    "bunq API error 401: Request device signature is required for this operation. For more information, visit the following documentation pages.";

  assert.match(appendErrorHint(message), /\nNext step: .*create_internal_transfer/);
});

test("the not found pattern matches the bunq text with a number", () => {
  assert.notEqual(determineErrorHintOrNull('bunq API error 404: MonetaryAccount with id "2706" not found.'), null);
});

test("an unknown error stays unchanged", () => {
  const message = "bunq API error 500: Something else.";

  assert.equal(appendErrorHint(message), message);
});

test("the instructions explain the webhooks and name every webhook tool", () => {
  const allToolWebhook = TOOLS.map((t) => t.name).filter((name) => name.includes("notification"));

  assert.match(INSTRUCTIONS, /\nWebhooks\n/);
  assert.match(INSTRUCTIONS, /webhooks section of bunq:\/\/spec\/partner-api/);
  for (const name of allToolWebhook) {
    assert.ok(INSTRUCTIONS.includes(name), `${name} is missing in the instructions`);
  }
});

test("the instructions and the tool say where employment status is mandatory", () => {
  const toolEmploymentStatusSet = TOOLS.find((t) => t.name === "set_employment_status");

  assert.match(INSTRUCTIONS, /Employment status is mandatory for a user who lives in Spain, Italy, Belgium or Ireland/);
  assert.match(INSTRUCTIONS, /bunq:\/\/guide\/kyc-requirements/);
  assert.match(toolEmploymentStatusSet?.description ?? "", /Spain, Italy, Belgium or Ireland/);
});
