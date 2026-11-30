// ─── Status of a provisioned user ────────────────────────────────────────────
// Turns GET /user/{id} and GET /user/{id}/monetary-account into what blocks the
// user and the next tool to call. Pure function, so every case is testable.

const ACTION_REQUIRED_USER = "USER";
const ACTION_REQUIRED_SYSTEM = "SYSTEM";
const ACTION_REQUIRED_BLOCKED = "BLOCKED";
const USER_STATUS_RECOVERY = "RECOVERY";
const ALL_MONETARY_ACCOUNT_TYPE = ["MonetaryAccountBank", "MonetaryAccountExternal", "MonetaryAccountSavings", "MonetaryAccountJoint"];

export interface UserStatusStep {
  readonly reason: string;
  readonly tool: string | null;
}

export interface UserStatus {
  readonly user_id: number | null;
  readonly status: string | null;
  readonly sub_status: string | null;
  readonly onboarding: {
    readonly status: string | null;
    readonly action_required: string | null;
    readonly waiting_time_message: string | null;
  } | null;
  readonly is_frozen: boolean;
  readonly has_address_main: boolean;
  readonly monetary_account_count: number | null;
  readonly monetary_account_error: string | null;
  readonly all_blocking: readonly UserStatusStep[];
  readonly is_ready: boolean;
}

type Json = Record<string, unknown>;

/**
 * @param userResponse      the parsed response of GET /user/{id}
 * @param accountResponse   the parsed response of GET /user/{id}/monetary-account, or null when it failed
 * @param accountError      the error text of that listing, or null
 */
export function determineUserStatus(userResponse: Json, accountResponse: Json | null, accountError: string | null): UserStatus {
  const user = determineUserObjectOrNull(userResponse);
  const onboarding = asJsonOrNull(user?.user_onboarding);
  const isFrozen = isPresentValue(user?.freeze_user);
  const hasAddressMain = isPresentValue(user?.address_main);
  const accountCount = accountResponse === null ? null : countMonetaryAccount(accountResponse);
  const allBlocking: UserStatusStep[] = [];

  if (isFrozen) {
    allBlocking.push({ reason: "The user is frozen.", tool: "unfreeze_user" });
  } else {
    // Not frozen.
  }

  if (asStringOrNull(user?.status) === USER_STATUS_RECOVERY) {
    allBlocking.push({
      reason: "Mandatory information is overdue: a fulfillment passed its deadline. The user stays in RECOVERY until the information is provided.",
      tool: "get_user_onboarding",
    });
  } else {
    // The user status does not wait for overdue information.
  }

  const actionRequired = asStringOrNull(onboarding?.action_required);
  if (actionRequired === ACTION_REQUIRED_USER) {
    allBlocking.push({
      reason: `Onboarding waits for the user or for you (status ${asStringOrNull(onboarding?.status)}). Read get_user_onboarding for the open steps.`,
      tool: "get_user_onboarding",
    });
  } else if (actionRequired === ACTION_REQUIRED_SYSTEM) {
    allBlocking.push({
      reason: `bunq is checking the onboarding (status ${asStringOrNull(onboarding?.status)}). ${asStringOrNull(onboarding?.waiting_time_message) ?? ""}`.trim(),
      tool: null,
    });
  } else if (actionRequired === ACTION_REQUIRED_BLOCKED) {
    allBlocking.push({
      reason: `Onboarding waits for the verification of another user, for example a director or a related person (status ${asStringOrNull(onboarding?.status)}). That user must finish first.`,
      tool: null,
    });
  } else {
    // NONE or absent: onboarding does not wait for anyone.
  }

  if (hasAddressMain) {
    // The main address is set.
  } else {
    allBlocking.push({ reason: "The user has no main address.", tool: "set_address_main" });
  }

  if (accountCount === 0) {
    allBlocking.push({ reason: "The user has no monetary account.", tool: "create_bank_account" });
  } else {
    // The user has an account, or the listing failed (see monetary_account_error).
  }

  return {
    user_id: typeof user?.id === "number" ? user.id : null,
    status: asStringOrNull(user?.status),
    sub_status: asStringOrNull(user?.sub_status),
    onboarding:
      onboarding === null
        ? null
        : {
            status: asStringOrNull(onboarding.status),
            action_required: actionRequired,
            waiting_time_message: asStringOrNull(onboarding.waiting_time_message),
          },
    is_frozen: isFrozen,
    has_address_main: hasAddressMain,
    monetary_account_count: accountCount,
    monetary_account_error: accountError,
    all_blocking: allBlocking,
    is_ready: allBlocking.length === 0 && accountError === null,
  };
}

function determineUserObjectOrNull(userResponse: Json): Json | null {
  const key = ["UserPerson", "UserCompany"].find((k) => k in userResponse);

  if (key === undefined) {
    return null;
  } else {
    return asJsonOrNull(userResponse[key]);
  }
}

function countMonetaryAccount(accountResponse: Json): number {
  return ALL_MONETARY_ACCOUNT_TYPE.reduce((count, type) => {
    const value = accountResponse[type];
    if (Array.isArray(value)) {
      return count + value.length;
    } else if (value !== undefined && value !== null) {
      return count + 1;
    } else {
      return count;
    }
  }, 0);
}

function asJsonOrNull(value: unknown): Json | null {
  if (value !== null && typeof value === "object" && Array.isArray(value) === false) {
    return value as Json;
  } else {
    return null;
  }
}

function asStringOrNull(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  } else {
    return null;
  }
}

function isPresentValue(value: unknown): boolean {
  return value !== null && value !== undefined;
}
