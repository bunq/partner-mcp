import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "child_process";
import { ALL_PROMPT, PromptArgumentError, getPrompt } from "../src/prompts.ts";
import { TOOLS } from "../src/tools.ts";

const TOOL_NAME_PATTERN = /\b(?:create|get|list|set|update|start|register|respond|upload|unfreeze|freeze|submit)_[a-z_]+\b/g;
const ARGS_SAMPLE: Record<string, Record<string, unknown>> = {
  onboard_user: { external_uuid: "partner-user-1", email: "eva@example.com" },
  issue_card: { user_id: 500 },
  answer_inquiry: { user_id: 500 },
};

function determineText(name: string, args: Record<string, unknown>): string {
  const message = getPrompt(name, args).messages[0] as { content: { text: string } };
  return message.content.text;
}

test("every tool name in every prompt is a real tool", () => {
  const allToolName = new Set(TOOLS.map((t) => t.name));

  for (const prompt of ALL_PROMPT) {
    const allName = [...determineText(prompt.name, ARGS_SAMPLE[prompt.name]).matchAll(TOOL_NAME_PATTERN)].map((m) => m[0]);
    assert.deepEqual(allName.filter((n) => allToolName.has(n) === false), [], prompt.name);
  }
});

test("a prompt fills in its arguments", () => {
  const text = determineText("onboard_user", ARGS_SAMPLE.onboard_user);

  assert.match(text, /external_uuid partner-user-1 with email eva@example\.com/);
});

test("issue_card picks the tool of the card type and never reads the card", () => {
  assert.match(determineText("issue_card", { user_id: 500, card_type: "credit" }), /Call create_credit_card/);
  assert.match(determineText("issue_card", { user_id: 500 }), /Call create_debit_card/);
  assert.match(determineText("issue_card", { user_id: 500 }), /Do not call get_card or create_card_pan/);
});

test("answer_inquiry forbids made-up compliance answers", () => {
  assert.match(determineText("answer_inquiry", { user_id: 500 }), /Never write an answer yourself/);
});

test("a missing required argument and an unknown prompt are refused", () => {
  assert.throws(() => getPrompt("issue_card", {}), PromptArgumentError);
  assert.throws(() => getPrompt("unknown", {}), PromptArgumentError);
});

test("the server lists and returns prompts over stdio", () => {
  const allRequest = [
    { jsonrpc: "2.0", id: 1, method: "prompts/list", params: {} },
    { jsonrpc: "2.0", id: 2, method: "prompts/get", params: { name: "answer_inquiry", arguments: { user_id: "500" } } },
    { jsonrpc: "2.0", id: 3, method: "prompts/get", params: { name: "issue_card", arguments: {} } },
  ];
  const run = spawnSync(process.execPath, ["--experimental-strip-types", "src/index.ts"], {
    input: allRequest.map((r) => JSON.stringify(r)).join("\n") + "\n",
    env: { ...process.env, BUNQ_API_KEY: "sandbox_dummy", BUNQ_ENV: "sandbox", BUNQ_PERSIST_STATE: "false" },
    timeout: 10000,
  });
  const byId = new Map(run.stdout.toString().trim().split("\n").map((line) => JSON.parse(line)).map((r) => [r.id, r]));

  assert.equal(byId.get(1).result.prompts.length, ALL_PROMPT.length);
  assert.match(byId.get(2).result.messages[0].content.text, /user 500/);
  assert.equal(byId.get(3).error.code, -32602);
});
