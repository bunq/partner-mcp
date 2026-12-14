// ─── MCP resources ───────────────────────────────────────────────────────────
// Read-only documents for the AI client: the partner guide, two device guides, the KYC requirements,
// and the OpenAPI spec of the partner API, read from the repository at request time.

import { readFileSync } from "fs";
import { INSTRUCTIONS } from "./knowledge.ts";

const MIME_TYPE_MARKDOWN = "text/markdown";
const MIME_TYPE_YAML = "application/yaml";
const PATH_SPEC = new URL("../partner-api-swagger.yaml", import.meta.url);
const PATH_ENUMS = new URL("../partner-enums.json", import.meta.url);

export const URI_GUIDE_PARTNER = "bunq://guide/partner";
export const URI_GUIDE_DEVICE_SIGNATURE = "bunq://guide/device-signature";
export const URI_GUIDE_DEVICE_ENCRYPTION = "bunq://guide/device-encryption";
export const URI_GUIDE_KYC_REQUIREMENTS = "bunq://guide/kyc-requirements";
export const URI_SPEC_PARTNER_API = "bunq://spec/partner-api";
export const URI_REFERENCE_ENUMS = "bunq://reference/enums";

export const GUIDE_DEVICE_SIGNATURE = `# Sign a request with the device of the user

Which calls need it
- A payment from a provisioned user to anyone other than your own bunq account: POST /user/{userId}/monetary-account/{accountId}/payment.
- Not needed for an internal transfer to your own account (create_internal_transfer), and not for a payment from your own company account.
- When you send the device headers on another call, bunq still checks them, and refuses a signature that is not valid.

Headers (in addition to the normal X-Bunq-Client-* headers)
- X-Bunq-Device-Uuid: the public_uuid of the device (register_device).
- X-Bunq-Device-Timestamp: the time of signing, whole Unix seconds. bunq accepts it from 15 seconds before to 5 seconds after the server time.
- X-Bunq-Device-Signature: the signature, standard base64 on one line.

The data to sign
- <X-Bunq-Device-Uuid>\\n<X-Bunq-Device-Timestamp>\\n<request body>, with one newline (0x0A) between the parts.
- Without a body, the data ends with the newline after the timestamp.
- The body must be byte-identical to the body you send. Changing spaces or key order after signing makes the signature not valid.
- The method, the path and X-Bunq-Client-Request-Id are not part of the signed data.

Algorithm
- RSA device key (2048 bits or more): SHA256withRSA (PKCS#1 v1.5).
- Elliptic curve device key (P-256, P-384, P-521): SHA256withECDSA, DER-encoded signature. Use SHA-256 for every curve.

Where to sign
- On the user's device, with the private key that never leaves it. This MCP has no device key, so it cannot send such a payment: send it from your backend.

Errors
- 401 "Request device signature is required for this operation." The call needs the headers above.
- 401 "The device signature is not valid." Wrong data, wrong key, a changed body, or a timestamp outside the window.
`;

export const GUIDE_DEVICE_ENCRYPTION = `# Read a device-encrypted response

Which calls
- The card read (GET /user/{userId}/card/{cardId}) and the card number (POST /user/{userId}/card/{cardId}/primary-account-number), when you act for a provisioned user.
- Send X-Bunq-Device-Uuid with the public_uuid of a device of the user. Without it, or with an unknown or deactivated device, bunq returns a 400.
- Only a device with an RSA key can read these calls. An elliptic curve device gets a 400 "This endpoint only accepts a call of a device with an RSA key."

What bunq returns
- The body is encrypted with AES-256-CBC.
- X-Bunq-Device-Encryption-Key: the AES key, RSA-encrypted (PKCS#1 v1.5) with the public key of the device, base64.
- X-Bunq-Device-Encryption-Iv: the 16-byte initialization vector, base64.
- X-Bunq-Device-Encryption-Hmac: HMAC-SHA256 of the IV followed by the ciphertext, keyed with the AES key, base64.

How to decrypt, on the device
1. Decrypt the AES key with the private key of the device (RSA, PKCS#1 v1.5).
2. Compute HMAC-SHA256(aesKey, iv + ciphertext) and compare it with the HMAC header. Stop when they differ.
3. Decrypt the body with AES-256-CBC, the AES key and the IV. The result is the normal JSON response.

Why on the device
- The card number must reach only the user's device, not your backend. Your backend passes the encrypted body to the device.
`;

export const GUIDE_KYC_REQUIREMENTS = `# KYC requirements for a provisioned person

Countries
- Sign-up is allowed for residents of NL, DE, FR, IT, BE, ES, IE, AT, PT, RO, MT, FI, SE, BG, EE, GR, HR, CZ, SI, HU, SK, CY, DK, LU, PL, LV and LT.
- The core markets are NL, DE, FR, IT, BE, ES, IE, AT, PT and PL.
- The main address must be in the EEA.

Items for every person
- To be verified: name and date of birth (update_user_person), email (create_provision), terms of service, main address (set_address_main), postal address (set_address_postal), and identity verification (start_identity_verification). The identity verification asks for the nationality; set_nationality sets it.
- To become active: a phone number as well (create_provision).

Accepted ID documents
- Issued in the EU: passport, ID card, driving license or residence permit.
- Issued outside the EU: a passport from one of about 34 listed countries, for example US, CA, CH, UK, NO, BR, IN, CN and UA. An ID card only from the UK or Ukraine. A driving license only from the UK.
- bunq rejects an Italian ID card with a number that starts with "A".

Tax number (TIN)
- A TIN of the country of residence is mandatory, unless the user has an exemption. Send it with set_tax_resident.
- The user has 90 days. Reminders start on day 60. When the deadline passes, the user goes to status RECOVERY.
- Local names: BSN (NL), Steuer-ID (DE), Codice Fiscale (IT), DNI (ES), NIF (PT), PPS (IE), PESEL (PL).

Extra items per country of residence
bunq can switch most of these on or off, so some are possibly not live now. get_user_onboarding shows the items that are open for the user.

| Country | Extra items |
|---|---|
| Spain | Employment status, the TIN directly after the identity verification, and a signed contract. Video identification is optional. |
| Italy | Source of income, employment status, and occupation (when employed or self-employed). Also a signed Italian contract and video identification. Only Italian nationals must give the TIN at this step. |
| Belgium | Place of birth (always on) and employment status. |
| Ireland | Employment status. |
| Germany | Place of birth and a scan of the ID chip with the phone (NFC). |
| Austria | A scan of the ID chip (NFC). |
| Portugal | Place of birth and a signed contract. |
| France | A signed contract. |
| Netherlands | No extra items. bunq checks the address against PostNL data. |
| Other sign-up countries | Only the items for every person. |

- ID renewal is mandatory for residents of Spain and France, and for Russian and Belarusian nationals.
- Employment status: set_employment_status. A user who moves to Spain, Belgium or Ireland must also give it.
- This MCP has no tool for the place of birth, the contract, the NFC scan or the video identification. When one of these is open, get_user_onboarding shows it.

Contract signing in Spain, Portugal and France
- An adult with a main address in one of these countries signs the bunq contract digitally. A business customer can also sign.
- All three countries use the same contract: the main bunq contract under Dutch law. There is no local contract per country.
- The user must have a confirmed phone number.
- Spain and Portugal use a Qualified Electronic Signature (QES), the highest legal level in the EU. France uses an Advanced Electronic Signature (AES), one level below QES.
`;

export interface ResourceDefinition {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

export const ALL_RESOURCE: readonly ResourceDefinition[] = [
  {
    uri: URI_GUIDE_PARTNER,
    name: "Partner guide",
    description: "Sessions and IDs, the order of the flow, which tool moves money where, and how to read errors.",
    mimeType: MIME_TYPE_MARKDOWN,
  },
  {
    uri: URI_GUIDE_DEVICE_SIGNATURE,
    name: "Device signature",
    description: "Which calls need the signature of the user's device, the headers, the signed data, and RSA and elliptic curve keys.",
    mimeType: MIME_TYPE_MARKDOWN,
  },
  {
    uri: URI_GUIDE_DEVICE_ENCRYPTION,
    name: "Device encryption",
    description: "How the device decrypts the card read and the card number: AES-256-CBC, the RSA-encrypted key, and the HMAC.",
    mimeType: MIME_TYPE_MARKDOWN,
  },
  {
    uri: URI_GUIDE_KYC_REQUIREMENTS,
    name: "KYC requirements",
    description: "Sign-up countries, accepted ID documents, the tax number, and the extra onboarding items per country of residence, such as employment status.",
    mimeType: MIME_TYPE_MARKDOWN,
  },
  {
    uri: URI_REFERENCE_ENUMS,
    name: "Enum values",
    description: "Every value of each status, type and sub-status field, per endpoint, from the bunq backend definitions.",
    mimeType: MIME_TYPE_MARKDOWN,
  },
  {
    uri: URI_SPEC_PARTNER_API,
    name: "Partner API OpenAPI spec",
    description: "The OpenAPI 3 spec of the partner API: every path, request body, response and error.",
    mimeType: MIME_TYPE_YAML,
  },
];

export class ResourceNotFoundError extends Error {}

/**
 * @return the text of the resource
 */
export function readResource(uri: string): { uri: string; mimeType: string; text: string } {
  const resource = ALL_RESOURCE.find((r) => r.uri === uri);

  if (resource === undefined) {
    throw new ResourceNotFoundError(`Resource not found: ${uri}`);
  } else {
    return { uri, mimeType: resource.mimeType, text: determineResourceText(uri) };
  }
}

function determineResourceText(uri: string): string {
  if (uri === URI_GUIDE_PARTNER) {
    return INSTRUCTIONS;
  } else if (uri === URI_GUIDE_DEVICE_SIGNATURE) {
    return GUIDE_DEVICE_SIGNATURE;
  } else if (uri === URI_GUIDE_DEVICE_ENCRYPTION) {
    return GUIDE_DEVICE_ENCRYPTION;
  } else if (uri === URI_GUIDE_KYC_REQUIREMENTS) {
    return GUIDE_KYC_REQUIREMENTS;
  } else if (uri === URI_REFERENCE_ENUMS) {
    return renderReferenceEnums(JSON.parse(readFileSync(PATH_ENUMS, "utf8")));
  } else if (uri === URI_SPEC_PARTNER_API) {
    return readFileSync(PATH_SPEC, "utf8");
  } else {
    throw new ResourceNotFoundError(`Resource not found: ${uri}`);
  }
}

interface EnumField {
  path: string;
  direction: string;
  field: string;
  values: { value: string; description?: string }[];
}

/**
 * @return the enum reference as markdown, grouped by path
 */
export function renderReferenceEnums(reference: { note: string; fields: EnumField[] }): string {
  const allLine = ["# Enum values of the partner API", "", reference.note, ""];
  let pathCurrent: string | null = null;

  for (const field of reference.fields) {
    if (field.path === pathCurrent) {
      // Same path as the field before.
    } else {
      allLine.push(`## ${field.path}`, "");
      pathCurrent = field.path;
    }
    const allValue = field.values.map((v) => (v.description ? `\`${v.value}\` (${v.description})` : `\`${v.value}\``));
    allLine.push(`- ${field.direction} \`${field.field}\`: ${allValue.join(", ")}`);
  }

  return allLine.join("\n") + "\n";
}
