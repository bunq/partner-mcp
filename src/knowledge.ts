// ─── Knowledge for the AI client ─────────────────────────────────────────────
// INSTRUCTIONS goes to the client in the initialize response, and the
// get_partner_guide tool returns it for clients that do not read instructions.
// The error hints add the next step to a bunq error, matched on its text.

export const INSTRUCTIONS = `bunq Partner API — rules for using these tools

Sessions and IDs
- Tools without a user_id act for you, the partner, in your own session.
- Tools with a user_id act for one provisioned user, in that user's session. Call create_user_session for the user first; the MCP keeps the session and uses it for every tool with that user_id.
- user_id is the ID of the provisioned user (the UserPerson id that create_user_session returns), not the provision id and not a UserApiKey id. Your own partner user id also works on these tools.
- A per-user call in the wrong session gives a 404 ("... not found"), not a 401.

Order of the flow
1. create_provision, then get_provision until the status is ACTIVE.
2. create_user_session for the provisioned user.
3. Onboarding: set_address_main, set_address_postal, update_user_person, set_tax_resident, set_nationality, set_employment_status, start_identity_verification. Read list_user_onboardings to see what is still open: action_required USER means the user or you must act, SYSTEM means bunq is busy, BLOCKED means another user (for example a director) must finish verification first, NONE means no action is open.
   Employment status is mandatory for a user who lives in Spain, Italy, Belgium or Ireland: call set_employment_status before start_identity_verification. A user who moves to one of these countries must also give it. For the other extra items per country, read bunq://guide/kyc-requirements.
   A user with status RECOVERY has overdue mandatory information: complete the open onboarding steps to get the user out of it.
   When a user seems stuck, call get_user_status: it says what blocks the user and which tool to call next.
   get_user shows the user with its onboarding, addresses and freeze state in one call.
4. create_bank_account (EUR) or create_external_account (local currency).
5. Payments, payment links (bunq.me tabs) and cards.

Money movement
- From the user to your own bunq account: create_internal_transfer. It needs no device signature.
- From the user to anyone else: create_payment. It needs the signature of the user's device (X-Bunq-Device-Signature), made on the device. This MCP has no device key, so such a payment gets a 401 here; send it from your backend.
- From your company to the user: create_payment with your own partner user_id and one of your own accounts.
- Every create and update carries X-Bunq-Client-Idempotency-Key. When create_payment or create_internal_transfer times out or fails with a 5xx, call it again with the same idempotency_key: bunq then never runs the payment twice. Use a new value for a new payment.

Devices
- register_device stores the device key of the user's phone (RSA 2048+ or elliptic curve P-256/P-384/P-521). bunq encrypts card data for that device; only an RSA device can read the card and the card number.

Compliance
- list_user_inquiries and get_user_inquiry show what compliance asks; answer each entry with respond_to_inquiry_entry, and attach files with upload_attachment.

Webhooks
- set_notification_filters sets the webhook URLs of a user. It replaces the full list: call list_notification_filters first and send every filter that you want to keep.
- For the webhooks of a provisioned user, user_id is the user_api_key_id that create_user_session returns. For your own webhooks, for example PARTNER_USER_PROVISION, user_id is your partner user id.
- Each filter has one category. The webhooks section of bunq://spec/partner-api has the payload of each category. The payload holds the object with its status at the time of the event.
- list_notification_failures with the id of your UserCompany lists the failed deliveries for all your users. retry_notification_failures sends up to 100 of them again.

More detail
- Read bunq://guide/kyc-requirements for the countries where a user can sign up, the accepted ID documents, the tax number, and the extra items per country of residence.
- Read the resources bunq://guide/device-signature and bunq://guide/device-encryption for the device rules, bunq://reference/enums for every status and type value, and bunq://spec/partner-api for every request and response shape.

Errors
- An error from bunq has the HTTP status and the bunq error text. When a hint follows "Next step:", do that before you retry. Do not retry a 400 unchanged.
`;

export interface ErrorHint {
  readonly pattern: RegExp;
  readonly hint: string;
}

/** Hints for common bunq errors. The pattern matches the error_description of bunq. */
export const ALL_ERROR_HINT: readonly ErrorHint[] = [
  {
    pattern: /Request device signature is required/,
    hint:
      "This payment needs the signature of the user's device (X-Bunq-Device-Uuid, X-Bunq-Device-Timestamp, " +
      "X-Bunq-Device-Signature), made on the device. This MCP cannot sign it: send the payment from your backend. " +
      "To move money to your own bunq account, use create_internal_transfer.",
  },
  {
    pattern: /The device signature is not valid/,
    hint:
      "Sign exactly <device uuid>\\n<timestamp>\\n<body> with the private key of that device, send the same " +
      "timestamp in X-Bunq-Device-Timestamp, and send the body byte-identical. The timestamp must be within 15 s " +
      "before and 5 s after the server time.",
  },
  {
    pattern: /only has access to session and unfreeze endpoints/,
    hint: "The user is frozen. Call unfreeze_user for this user_id, then retry.",
  },
  {
    pattern: /The partner user provision is not active/,
    hint: "Read the provision with get_provision. Only an ACTIVE provision works; a closed provision cannot be used again.",
  },
  {
    pattern: /is not provisioned by this partner/,
    hint: "This user or account does not belong to a user you provisioned. Use the user_id that create_user_session returned.",
  },
  {
    pattern: /The API key of the provisioned user is not active/,
    hint: "The user's API key is not active (for example the user is blocked). Read get_provision and get_user to see the status.",
  },
  {
    pattern: /Insufficient authorisation/,
    hint:
      "The call ran in the wrong session. Tools with a user_id need create_user_session for that user first; " +
      "tools without a user_id use your own partner session.",
  },
  {
    pattern: /with id "\d+" not found/,
    hint:
      "The ID does not exist for this user, or the call ran in the wrong session. Check the ID and the user_id, " +
      "and call create_user_session for the user first.",
  },
  {
    pattern: /The device public key is not valid/,
    hint: "Send the device public key as PEM: RSA of at least 2048 bits, or elliptic curve on P-256, P-384 or P-521.",
  },
  {
    pattern: /only accepts a call of a device with an RSA key/,
    hint: "Card and card number reads need a device with an RSA key. Register an RSA device with register_device and use its public_uuid.",
  },
  {
    pattern: /not enough money/,
    hint: "The balance of the account is too low. Fund the account first, then retry.",
  },
  {
    pattern: /receives the internal transfer is not of the partner/,
    hint:
      "counterparty_iban must be the IBAN of one of your own bunq accounts. To pay anyone else for the user, " +
      "use create_payment with the user's device signature.",
  },
  {
    pattern: /X-Bunq-Client-Idempotency-Key header value was already used/,
    hint:
      "bunq already ran a request with this idempotency key, or its outcome is unknown after a 5xx. Do not send " +
      "the payment again: read the payments of the account first. For a new payment, use a new idempotency_key.",
  },
  {
    pattern: /Incorrect API key/,
    hint: "The API key is not valid for this environment. Check BUNQ_API_KEY, and that BUNQ_ENV (sandbox or production) matches the key.",
  },
];

/**
 * @return the hint for the first pattern that matches the error message, or null.
 */
export function determineErrorHintOrNull(message: string): string | null {
  const errorHint = ALL_ERROR_HINT.find((h) => h.pattern.test(message));

  if (errorHint === undefined) {
    return null;
  } else {
    return errorHint.hint;
  }
}

/**
 * @return the message with the hint appended as "Next step: ...", or the message unchanged.
 */
export function appendErrorHint(message: string): string {
  const hint = determineErrorHintOrNull(message);

  if (hint === null) {
    return message;
  } else {
    return `${message}\nNext step: ${hint}`;
  }
}
