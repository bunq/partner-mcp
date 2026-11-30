import { test } from "node:test";
import assert from "node:assert/strict";
import { BunqClient, HEADER_CLIENT_IDEMPOTENCY_KEY } from "../src/bunq-client.ts";
import { handleTool } from "../src/handler.ts";
import { createFakeBunq, PARTNER_USER_ID, type FakeCall } from "./fake-bunq.ts";

const API_KEY = "sandbox_partner_key";
const PATH_PAYMENT = `/v1/user/${PARTNER_USER_ID}/monetary-account/1/payment`;
const RESPONSE_ID = { json: { Response: [{ Id: { id: 1 } }] } };

function determineHeaderOrNull(call: FakeCall, name: string): string | null {
  const entry = Object.entries(call.headers).find(([key]) => key.toLowerCase() === name.toLowerCase());

  if (entry === undefined) {
    return null;
  } else {
    return entry[1];
  }
}

function createClient() {
  const fake = createFakeBunq(API_KEY);
  return { fake, client: new BunqClient(API_KEY, "sandbox", { fetch: fake.fetch }) };
}

test("a POST and a PUT get an idempotency key, a GET gets none", async () => {
  const { fake, client } = createClient();
  fake.route((c) => (c.path.startsWith("/v1/user/100/") ? RESPONSE_ID : undefined));

  await client.call("POST", "/user/100/monetary-account/1/payment", { a: 1 });
  await client.call("PUT", "/user/100/monetary-account-bank/1", { a: 1 });
  await client.call("GET", "/user/100/monetary-account");

  const [post, put, get] = fake.allCall.filter((c) => c.path.startsWith("/v1/user/100/"));
  assert.match(String(determineHeaderOrNull(post, HEADER_CLIENT_IDEMPOTENCY_KEY)), /^[0-9a-f-]{36}$/);
  assert.notEqual(determineHeaderOrNull(put, HEADER_CLIENT_IDEMPOTENCY_KEY), null);
  assert.notEqual(determineHeaderOrNull(post, HEADER_CLIENT_IDEMPOTENCY_KEY), determineHeaderOrNull(put, HEADER_CLIENT_IDEMPOTENCY_KEY));
  assert.equal(determineHeaderOrNull(get, HEADER_CLIENT_IDEMPOTENCY_KEY), null);
});

test("the send after a new session keeps the same idempotency key", async () => {
  const { fake, client } = createClient();
  let countPayment = 0;
  fake.route((c) => {
    if (c.path === PATH_PAYMENT) {
      countPayment += 1;
      return countPayment === 1 ? { status: 401, json: { Error: [{ error_description: "expired" }] }, isSigned: false } : RESPONSE_ID;
    } else {
      return undefined;
    }
  });

  await client.call("POST", `/user/${PARTNER_USER_ID}/monetary-account/1/payment`, { a: 1 });

  const [first, second] = fake.callsTo(PATH_PAYMENT);
  assert.equal(countPayment, 2);
  assert.equal(determineHeaderOrNull(first, HEADER_CLIENT_IDEMPOTENCY_KEY), determineHeaderOrNull(second, HEADER_CLIENT_IDEMPOTENCY_KEY));
});

test("create_payment sends the idempotency_key of the caller", async () => {
  const { fake, client } = createClient();
  fake.route((c) => (c.path === PATH_PAYMENT ? RESPONSE_ID : undefined));

  await handleTool(
    "create_payment",
    { user_id: PARTNER_USER_ID, account_id: 1, amount: "10.00", description: "x", counterparty_iban: "NL00BUNQ0000000000", idempotency_key: "payment-42" },
    client
  );

  const [call] = fake.callsTo(PATH_PAYMENT);
  assert.equal(determineHeaderOrNull(call, HEADER_CLIENT_IDEMPOTENCY_KEY), "payment-42");
  assert.equal("idempotency_key" in JSON.parse(call.body.toString()), false);
});
