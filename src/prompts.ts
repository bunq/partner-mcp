// ─── MCP prompts ─────────────────────────────────────────────────────────────
// Workflow prompts that chain the tools in the order the backend enforces.

export interface PromptArgument {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
}

export interface PromptDefinition {
  readonly name: string;
  readonly description: string;
  readonly arguments: readonly PromptArgument[];
}

export class PromptArgumentError extends Error {}

const CARD_TYPE_DEBIT = "debit";
const CARD_TYPE_CREDIT = "credit";

export const ALL_PROMPT: readonly PromptDefinition[] = [
  {
    name: "onboard_user",
    description: "Provision a new user and take the user through onboarding until the user has an account.",
    arguments: [
      { name: "external_uuid", description: "Your own unique ID for the user.", required: true },
      { name: "email", description: "Email address of the user.", required: false },
      { name: "phone_number", description: "Phone number of the user, with country code.", required: false },
    ],
  },
  {
    name: "issue_card",
    description: "Check that a provisioned user is ready, and order a virtual card.",
    arguments: [
      { name: "user_id", description: "ID of the provisioned user.", required: true },
      { name: "card_type", description: `"${CARD_TYPE_DEBIT}" or "${CARD_TYPE_CREDIT}". Default ${CARD_TYPE_DEBIT}.`, required: false },
    ],
  },
  {
    name: "answer_inquiry",
    description: "Find the open compliance inquiries of a user and answer each open entry, with answers from you.",
    arguments: [{ name: "user_id", description: "ID of the provisioned user.", required: true }],
  },
];

/**
 * @return the prompt messages for the client
 */
export function getPrompt(name: string, args: Record<string, unknown>): { description: string; messages: unknown[] } {
  const prompt = ALL_PROMPT.find((p) => p.name === name);

  if (prompt === undefined) {
    throw new PromptArgumentError(`Unknown prompt: ${name}`);
  } else {
    assertArgumentRequiredPresent(prompt, args);
    return {
      description: prompt.description,
      messages: [{ role: "user", content: { type: "text", text: determinePromptText(name, args) } }],
    };
  }
}

function assertArgumentRequiredPresent(prompt: PromptDefinition, args: Record<string, unknown>): void {
  const allMissing = prompt.arguments.filter((a) => a.required && isArgumentPresent(args[a.name]) === false).map((a) => a.name);

  if (allMissing.length > 0) {
    throw new PromptArgumentError(`Missing argument for prompt ${prompt.name}: ${allMissing.join(", ")}`);
  } else {
    // All required arguments are present.
  }
}

function determinePromptText(name: string, args: Record<string, unknown>): string {
  if (name === "onboard_user") {
    return determineTextOnboardUser(args);
  } else if (name === "issue_card") {
    return determineTextIssueCard(args);
  } else if (name === "answer_inquiry") {
    return determineTextAnswerInquiry(args);
  } else {
    throw new PromptArgumentError(`Unknown prompt: ${name}`);
  }
}

function determineTextOnboardUser(args: Record<string, unknown>): string {
  const contact = [
    isArgumentPresent(args.email) ? `email ${String(args.email)}` : null,
    isArgumentPresent(args.phone_number) ? `phone number ${String(args.phone_number)}` : null,
  ].filter((part) => part !== null);
  const contactText = contact.length > 0 ? ` with ${contact.join(" and ")}` : "";

  return `Onboard a new bunq user for me with external_uuid ${String(args.external_uuid)}${contactText}. Follow these steps in order, and tell me after each step what happened.

1. Call create_provision with this external_uuid${contactText}. Keep the provision_id.
2. Call get_provision until the status is ACTIVE. The sub-status shows the progress. Do not wait longer than needed: the credential expires 1 hour (sandbox) or 4 hours (production) after ACTIVE.
3. As soon as it is ACTIVE, call create_user_session with the provision_id. Keep the user_id that it returns; use it for every next step.
4. Call get_user_status. For each blocking step, do what it says:
   - Ask me for the address, the personal details, the tax residence, the nationality and the employment status. Do not make up any of these.
   - The employment status is mandatory when the user lives in Spain, Italy, Belgium or Ireland. Read bunq://guide/kyc-requirements for the other extra items of the country of residence.
   - Then call set_address_main, set_address_postal (only when it differs), update_user_person, set_tax_resident, set_nationality and set_employment_status.
   - Call start_identity_verification. The identity check runs in the user's app with the Incode SDK; tell me what to pass to the app.
5. Call get_user_status again. action_required SYSTEM means bunq is checking: tell me the waiting message and stop until I ask again. action_required BLOCKED means another user, for example a director, must finish verification first: tell me, and stop. action_required USER means a step is still open.
6. When onboarding no longer waits, call create_bank_account for a EUR account.
7. Call get_user_status a last time and tell me whether is_ready is true.

If a call fails, read the "Next step" in the error before you try anything else.`;
}

function determineTextIssueCard(args: Record<string, unknown>): string {
  const cardType = isArgumentPresent(args.card_type) ? String(args.card_type) : CARD_TYPE_DEBIT;
  const toolCard = cardType === CARD_TYPE_CREDIT ? "create_credit_card" : "create_debit_card";

  return `Order a virtual ${cardType} card for the provisioned user ${String(args.user_id)}. Follow these steps in order.

1. Call get_user_status for user_id ${String(args.user_id)}. When is_ready is false, tell me what blocks the user and stop.
2. Ask me whether the user's phone already has a registered device with an RSA key (bunq has no device listing, so I must know the device id). When there is none, ask me for the RSA public key (PEM) that the app created, and call register_device with it. An elliptic curve device cannot read the card later.
3. Ask me for the name on the card and the second line, and for the product_type and product_sub_type of our card program. Do not make them up.
4. Call ${toolCard} with order_status VIRTUAL_DELIVERY.
5. Tell me the card id.

Do not call get_card or create_card_pan here. bunq encrypts the card and the card number for the user's device, and this MCP has no device key, so these calls fail. Our backend reads them and passes the encrypted response to the app; read the resource bunq://guide/device-encryption for how the app decrypts it.`;
}

function determineTextAnswerInquiry(args: Record<string, unknown>): string {
  return `Help me answer the open compliance inquiries of the provisioned user ${String(args.user_id)}.

1. Call list_user_inquiries for user_id ${String(args.user_id)} with status EXPECTING_REPLY_FROM_USER.
2. For each inquiry, call get_user_inquiry and show me every entry with status PENDING: what bunq asks, and whether it needs a text answer, a document, or both.
3. For each PENDING entry, ask me for the answer and the files. Never write an answer yourself and never guess a document: compliance answers must come from the user or from me.
4. For a file, call upload_attachment with the file bytes as base64, and keep the attachment id.
5. Call respond_to_inquiry_entry with the answer and the attachment ids. The entry then moves to WAITING_FOR_REVIEW.
6. When all entries are answered, call list_user_inquiries again and tell me what is still open.`;
}

function isArgumentPresent(value: unknown): boolean {
  return value !== undefined && value !== null && String(value).trim() !== "";
}
