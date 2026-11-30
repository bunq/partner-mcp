import { test } from "node:test";
import assert from "node:assert/strict";
import { BunqClient } from "../src/bunq-client.ts";
import { handleTool } from "../src/handler.ts";
import { determineUserStatus } from "../src/user-status.ts";
import { createFakeBunq, PROVISIONED_USER_ID } from "./fake-bunq.ts";

const ADDRESS_MAIN = { id: 1, street: "Brinkstraat", country: "NL" };
const ACCOUNT_ONE = { MonetaryAccountBank: { id: 10 } };

function createUser(field: Record<string, unknown>) {
  return {
    UserPerson: {
      id: PROVISIONED_USER_ID,
      status: "ACTIVE",
      sub_status: "NONE",
      freeze_user: null,
      address_main: ADDRESS_MAIN,
      user_onboarding: { status: "COMPLETED", action_required: "NONE", waiting_time_message: null },
      ...field,
    },
  };
}

test("a user with nothing open is ready", () => {
  const status = determineUserStatus(createUser({}), ACCOUNT_ONE, null);

  assert.equal(status.is_ready, true);
  assert.deepEqual(status.all_blocking, []);
  assert.equal(status.monetary_account_count, 1);
});

test("a frozen user must be unfrozen", () => {
  const status = determineUserStatus(createUser({ freeze_user: { id: 3 } }), ACCOUNT_ONE, null);

  assert.equal(status.is_frozen, true);
  assert.deepEqual(status.all_blocking.map((s) => s.tool), ["unfreeze_user"]);
});

test("onboarding that waits for the user points to get_user_onboarding", () => {
  const user = createUser({ user_onboarding: { status: "FULFILLMENT_PENDING", action_required: "USER" } });
  const status = determineUserStatus(user, ACCOUNT_ONE, null);

  assert.deepEqual(status.all_blocking.map((s) => s.tool), ["get_user_onboarding"]);
  assert.match(status.all_blocking[0].reason, /FULFILLMENT_PENDING/);
});

test("onboarding that waits for bunq passes on the waiting message and names no tool", () => {
  const user = createUser({
    user_onboarding: { status: "IDENTITY_VERIFICATION_PENDING", action_required: "SYSTEM", waiting_time_message: "Sit tight." },
  });
  const status = determineUserStatus(user, ACCOUNT_ONE, null);

  assert.equal(status.all_blocking.length, 1);
  assert.equal(status.all_blocking[0].tool, null);
  assert.match(status.all_blocking[0].reason, /Sit tight\./);
});

test("a user in RECOVERY has overdue information and is not ready", () => {
  const status = determineUserStatus(createUser({ status: "RECOVERY" }), ACCOUNT_ONE, null);

  assert.equal(status.is_ready, false);
  assert.deepEqual(status.all_blocking.map((s) => s.tool), ["get_user_onboarding"]);
  assert.match(status.all_blocking[0].reason, /overdue/);
});

test("onboarding blocked by another user names no tool and the user is not ready", () => {
  const user = createUser({ user_onboarding: { status: "IDENTITY_VERIFICATION_PENDING", action_required: "BLOCKED" } });
  const status = determineUserStatus(user, ACCOUNT_ONE, null);

  assert.equal(status.is_ready, false);
  assert.equal(status.all_blocking.length, 1);
  assert.equal(status.all_blocking[0].tool, null);
  assert.match(status.all_blocking[0].reason, /another user/);
});

test("a user without address and account gets both next steps", () => {
  const status = determineUserStatus(createUser({ address_main: null }), {}, null);

  assert.deepEqual(status.all_blocking.map((s) => s.tool), ["set_address_main", "create_bank_account"]);
  assert.equal(status.is_ready, false);
});

test("get_user_status reads the user and the accounts in the user's session, and keeps a failed listing", async () => {
  const fake = createFakeBunq("sandbox_partner_key");
  const client = new BunqClient("sandbox_partner_key", "sandbox", { fetch: fake.fetch });
  fake.route((c) =>
    c.path === "/v1/partner-user-provision/7"
      ? { json: { Response: [{ PartnerUserProvision: { id: 7, status: "ACTIVE", credential: { token_value: "secret_cred" } } }] } }
      : undefined
  );
  fake.route((c) => (c.path === `/v1/user/${PROVISIONED_USER_ID}` ? { json: { Response: [createUser({})] } } : undefined));
  fake.route((c) =>
    c.path === `/v1/user/${PROVISIONED_USER_ID}/monetary-account`
      ? { status: 400, json: { Error: [{ error_description: "Listing failed." }] } }
      : undefined
  );
  await handleTool("create_user_session", { provision_id: 7 }, client);

  const status = (await handleTool("get_user_status", { user_id: PROVISIONED_USER_ID }, client)) as Record<string, unknown>;

  assert.equal(status.user_id, PROVISIONED_USER_ID);
  assert.equal(status.monetary_account_count, null);
  assert.match(String(status.monetary_account_error), /Listing failed\./);
  assert.equal(status.is_ready, false);
});
