import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "child_process";
import { ALL_RESOURCE, ResourceNotFoundError, URI_GUIDE_KYC_REQUIREMENTS, URI_SPEC_PARTNER_API, readResource } from "../src/resources.ts";

test("every listed resource has text", () => {
  for (const resource of ALL_RESOURCE) {
    const content = readResource(resource.uri);

    assert.equal(content.mimeType, resource.mimeType);
    assert.ok(content.text.length > 0, resource.uri);
  }
});

test("the spec resource is the OpenAPI file of the repository", () => {
  assert.match(readResource(URI_SPEC_PARTNER_API).text, /^openapi: /m);
});

test("the KYC guide lists employment status for each country that needs it", () => {
  const allRowEmploymentStatus = readResource(URI_GUIDE_KYC_REQUIREMENTS)
    .text.split("\n")
    .filter((line) => line.startsWith("| ") && line.includes("mployment status"))
    .map((line) => line.split("|")[1].trim());

  assert.deepEqual(allRowEmploymentStatus, ["Spain", "Italy", "Belgium", "Ireland"]);
});

test("an unknown resource is not found", () => {
  assert.throws(() => readResource("bunq://guide/unknown"), ResourceNotFoundError);
});

test("the server lists and reads resources over stdio", () => {
  const allRequest = [
    { jsonrpc: "2.0", id: 1, method: "resources/list", params: {} },
    { jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri: "bunq://guide/device-signature" } },
    { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "bunq://guide/unknown" } },
  ];
  const run = spawnSync(process.execPath, ["--experimental-strip-types", "src/index.ts"], {
    input: allRequest.map((r) => JSON.stringify(r)).join("\n") + "\n",
    env: { ...process.env, BUNQ_API_KEY: "sandbox_dummy", BUNQ_ENV: "sandbox", BUNQ_PERSIST_STATE: "false" },
    timeout: 10000,
  });
  const allResponse = run.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
  const byId = new Map(allResponse.map((r) => [r.id, r]));

  assert.equal(byId.get(1).result.resources.length, ALL_RESOURCE.length);
  assert.match(byId.get(2).result.contents[0].text, /SHA256withECDSA/);
  assert.equal(byId.get(3).error.code, -32002);
});

test("a large reply is complete when the client closes its input at once", () => {
  const run = spawnSync(process.execPath, ["--experimental-strip-types", "src/index.ts"], {
    input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: URI_SPEC_PARTNER_API } }) + "\n",
    env: { ...process.env, BUNQ_API_KEY: "sandbox_dummy", BUNQ_ENV: "sandbox", BUNQ_PERSIST_STATE: "false" },
    timeout: 10000,
  });
  const response = JSON.parse(run.stdout.toString().trim());

  assert.equal(response.result.contents[0].text, readResource(URI_SPEC_PARTNER_API).text);
  assert.equal(run.status, 0);
});

test("the enum reference lists the onboarding values and keeps private catalogues out", () => {
  const text = readResource("bunq://reference/enums").text;

  assert.match(text, /`action_required`: `NONE` \([^)]*\), `USER` \([^)]*\), `SYSTEM` \([^)]*\), `BLOCKED` \(The onboarding waits for the verification of another user/);
  assert.doesNotMatch(text, /`oauth_request\.status`:[^\n]*provision/);
  assert.doesNotMatch(text, /## \/device-server\n\n[^\n]*Client is active/);
  for (const forbidden of [/GINMON/, /KRAKEN/, /HYROX/, /COMPLIANCE_TRANSACTION_FILTER/, /PAYMENT_INVESTIGATION/]) {
    assert.doesNotMatch(text, forbidden);
  }
});
