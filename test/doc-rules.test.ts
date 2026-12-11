import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { parse } from "yaml";

// Keeps three house rules of partner-api-swagger.yaml true: the device signature on sensitive
// operations, the label of the {userId} path parameter, and the idempotency key on every write.

const SWAGGER_FILE = new URL("../partner-api-swagger.yaml", import.meta.url);
const METHODS = ["get", "post", "put", "delete", "patch"];
const METHODS_WRITE = ["post", "put"];
const PREFIX_REF_PARAMETER = "#/components/parameters/";

const PARAMETER_IDEMPOTENCY_KEY = "BunqClientIdempotencyKey";
const ALL_PARAMETER_DEVICE_SIGNATURE = ["BunqDeviceUuidSignature", "BunqDeviceTimestamp", "BunqDeviceSignature"];

const OPERATION_PAYMENT_CREATE = "POST /user/{userId}/monetary-account/{accountId}/payment";
const OPERATION_CHALLENGE_REQUEST_UPDATE = "PUT /user/{userId}/challenge-request/{challengeRequestId}";

/**
 * Operations that need the device signature of the user. These are the swagger operations that the
 * bunq API does not exempt from the device signature for a partner, plus the 3DS challenge approval:
 * an accepted challenge results in a payment, so the docs require the signature there too.
 */
const ALL_OPERATION_DEVICE_SIGNATURE = new Set([OPERATION_PAYMENT_CREATE, OPERATION_CHALLENGE_REQUEST_UPDATE]);

/** Writes of the auth handshake. They create the installation, device and session that the key belongs to. */
const ALL_OPERATION_WITHOUT_IDEMPOTENCY_KEY = new Set(["POST /installation", "POST /device-server", "POST /session-server"]);

/** The webhook subscription takes the UserApiKey.id of the session of a provisioned user as {userId}. */
const ALL_PATH_USER_ID_USER_API_KEY = new Set(["/user/{userId}/notification-filter-url"]);

const TEXT_USER_API_KEY = "UserApiKey";

interface SwaggerParameter {
  $ref?: string;
  name?: string;
  in?: string;
  required?: boolean;
  description?: string;
}

interface SwaggerOperation {
  parameters?: SwaggerParameter[];
  "x-codeSamples"?: Array<{ lang?: string; source?: string }>;
}

interface Swagger {
  paths: Record<string, Record<string, SwaggerOperation> & { parameters?: SwaggerParameter[] }>;
  components: { parameters: Record<string, SwaggerParameter> };
}

interface Operation {
  key: string;
  path: string;
  method: string;
  operation: SwaggerOperation;
  allParameter: SwaggerParameter[];
}

function readSwagger(): Swagger {
  return parse(fs.readFileSync(SWAGGER_FILE, "utf8"), { maxAliasCount: -1 }) as Swagger;
}

function determineParameterRefNameOrNull(parameter: SwaggerParameter): string | null {
  if (parameter.$ref?.startsWith(PREFIX_REF_PARAMETER)) {
    return parameter.$ref.slice(PREFIX_REF_PARAMETER.length);
  } else {
    return null;
  }
}

function readAllOperation(swagger: Swagger): Operation[] {
  const allOperation: Operation[] = [];
  for (const [path, item] of Object.entries(swagger.paths)) {
    for (const method of METHODS.filter((m) => m in item)) {
      const operation = item[method];
      const allParameter = [...(item.parameters ?? []), ...(operation.parameters ?? [])];
      allOperation.push({ key: `${method.toUpperCase()} ${path}`, path, method, operation, allParameter });
    }
  }
  return allOperation;
}

function determineAllParameterRefName(operation: Operation): string[] {
  return operation.allParameter.map(determineParameterRefNameOrNull).filter((name): name is string => name !== null);
}

function resolveParameter(swagger: Swagger, parameter: SwaggerParameter): SwaggerParameter {
  const name = determineParameterRefNameOrNull(parameter);

  if (name === null) {
    return parameter;
  } else {
    return swagger.components.parameters[name];
  }
}

test("every device-signature operation is in the swagger", () => {
  const allKey = new Set(readAllOperation(readSwagger()).map((o) => o.key));

  assert.deepEqual([...ALL_OPERATION_DEVICE_SIGNATURE].filter((key) => allKey.has(key) === false), [], "not in the swagger");
});

test("every device-signature operation has the three required headers and code samples with them", () => {
  const swagger = readSwagger();
  const allHeaderName = ALL_PARAMETER_DEVICE_SIGNATURE.map((name) => swagger.components.parameters[name]?.name);
  const allProblem: string[] = [];

  for (const name of ALL_PARAMETER_DEVICE_SIGNATURE) {
    const parameter = swagger.components.parameters[name];
    assert.ok(parameter, `components.parameters.${name} is missing`);
    assert.equal(parameter.in, "header", `${name} must be a header`);
    assert.equal(parameter.required, true, `${name} must be required: true`);
  }

  for (const operation of readAllOperation(swagger).filter((o) => ALL_OPERATION_DEVICE_SIGNATURE.has(o.key))) {
    const allRefName = determineAllParameterRefName(operation);
    for (const name of ALL_PARAMETER_DEVICE_SIGNATURE.filter((n) => allRefName.includes(n) === false)) {
      allProblem.push(`${operation.key}: no $ref to ${name}`);
    }

    const allSample = operation.operation["x-codeSamples"] ?? [];
    if (allSample.length === 0) {
      allProblem.push(`${operation.key}: no x-codeSamples`);
    } else {
      for (const sample of allSample) {
        for (const header of allHeaderName.filter((h) => (sample.source ?? "").includes(`${h}:`) === false)) {
          allProblem.push(`${operation.key}: code sample ${sample.lang} has no ${header} header`);
        }
      }
    }
  }

  assert.deepEqual(allProblem, [], "copy the device-signature parameters and x-codeSamples of Create Payment");
});

test("only the device-signature operations reference the device-signature headers", () => {
  const allExtra = readAllOperation(readSwagger())
    .filter((o) => ALL_OPERATION_DEVICE_SIGNATURE.has(o.key) === false)
    .filter((o) => determineAllParameterRefName(o).some((name) => ALL_PARAMETER_DEVICE_SIGNATURE.includes(name)))
    .map((o) => o.key);

  assert.deepEqual(allExtra, [], "add these to ALL_OPERATION_DEVICE_SIGNATURE, or remove the headers");
});

test("the {userId} label says UserApiKey only on the webhook subscription", () => {
  const swagger = readSwagger();
  const allProblem: string[] = [];

  for (const operation of readAllOperation(swagger).filter((o) => o.path.includes("{userId}"))) {
    const allUserId = operation.allParameter.map((p) => resolveParameter(swagger, p)).filter((p) => p.name === "userId" && p.in === "path");
    const isUserApiKeyExpected = ALL_PATH_USER_ID_USER_API_KEY.has(operation.path);

    for (const parameter of allUserId) {
      const isUserApiKeyMentioned = (parameter.description ?? "").includes(TEXT_USER_API_KEY);
      if (isUserApiKeyExpected && isUserApiKeyMentioned === false) {
        allProblem.push(`${operation.key}: userId must say it is the UserApiKey.id`);
      } else if (isUserApiKeyExpected === false && isUserApiKeyMentioned) {
        allProblem.push(`${operation.key}: userId is the ID of the provisioned user, not a UserApiKey`);
      } else {
        // The label matches the rule.
      }
    }
  }

  assert.deepEqual(allProblem, []);
});

test("every POST and PUT references the idempotency key header", () => {
  const swagger = readSwagger();
  assert.ok(swagger.components.parameters[PARAMETER_IDEMPOTENCY_KEY], `components.parameters.${PARAMETER_IDEMPOTENCY_KEY} is missing`);

  const allMissing = readAllOperation(swagger)
    .filter((o) => METHODS_WRITE.includes(o.method) && ALL_OPERATION_WITHOUT_IDEMPOTENCY_KEY.has(o.key) === false)
    .filter((o) => determineAllParameterRefName(o).includes(PARAMETER_IDEMPOTENCY_KEY) === false)
    .map((o) => o.key);

  assert.deepEqual(allMissing, [], `add $ref '${PREFIX_REF_PARAMETER}${PARAMETER_IDEMPOTENCY_KEY}' to these operations`);
});

test("the idempotency exceptions are real writes in the swagger without the key", () => {
  const swagger = readSwagger();
  const allByKey = new Map(readAllOperation(swagger).map((o) => [o.key, o]));
  const allStale = [...ALL_OPERATION_WITHOUT_IDEMPOTENCY_KEY].filter(
    (key) => allByKey.has(key) === false || determineAllParameterRefName(allByKey.get(key)!).includes(PARAMETER_IDEMPOTENCY_KEY)
  );

  assert.deepEqual(allStale, [], "remove these from ALL_OPERATION_WITHOUT_IDEMPOTENCY_KEY");
});
