/** firewalld's error codes (firewall/errors.py, 1.3.4). firewall-cmd exits with the code. */
export const CODES = {
  ALREADY_ENABLED: 11,
  NOT_ENABLED: 12,
  COMMAND_FAILED: 13,
  PANIC_MODE: 15,
  ZONE_ALREADY_SET: 16,
  UNKNOWN_INTERFACE: 17,
  ZONE_CONFLICT: 18,
  BUILTIN_CHAIN: 19,
  NO_DEFAULTS: 22,
  BUILTIN_ZONE: 23,
  NAME_CONFLICT: 26,
  UNKNOWN_SOURCE: 30,
  ALREADY_SET: 34,
  INVALID_ACTION: 100,
  INVALID_SERVICE: 101,
  INVALID_PORT: 102,
  INVALID_PROTOCOL: 103,
  INVALID_INTERFACE: 104,
  INVALID_ADDR: 105,
  INVALID_FORWARD: 106,
  INVALID_ICMPTYPE: 107,
  INVALID_TABLE: 108,
  INVALID_CHAIN: 109,
  INVALID_TARGET: 110,
  INVALID_IPV: 111,
  INVALID_ZONE: 112,
  INVALID_VALUE: 114,
  INVALID_NAME: 116,
  INVALID_DESTINATION: 121,
  INVALID_RULE: 122,
  INVALID_LIMIT: 123,
  INVALID_FAMILY: 124,
  INVALID_LOG_LEVEL: 125,
  INVALID_AUDIT_TYPE: 126,
  INVALID_MARK: 127,
  INVALID_MAC: 134,
  INVALID_IPSET: 135,
  INVALID_PRIORITY: 139,
  INVALID_POLICY: 140,
  INVALID_LOG_PREFIX: 141,
  INVALID_NFLOG_GROUP: 142,
  INVALID_NFLOG_QUEUE: 143,
  MISSING_FAMILY: 207,
  RUNNING_BUT_FAILED: 251,
  NOT_RUNNING: 252,
  NOT_AUTHORIZED: 253,
  UNKNOWN_ERROR: 254,
} as const;

export type Code = keyof typeof CODES;

/** Warnings, not errors: firewall-cmd prints them and still says success. */
export const SOFT: readonly Code[] = [
  'ALREADY_ENABLED',
  'NOT_ENABLED',
  'ZONE_ALREADY_SET',
  'ALREADY_SET',
];

/**
 * A FirewallError, printed as `CODE: message` or just `CODE`. A Python exception that isn't
 * one (the 1.3.4 reload bug's RuntimeError) has no code: `detail` is its text, and it exits 254.
 */
export class FwError extends Error {
  constructor(
    readonly code: Code | null,
    readonly detail = '',
  ) {
    super(code === null ? detail : detail ? `${code}: ${detail}` : code);
  }
  get exit(): number {
    return this.code === null ? CODES.UNKNOWN_ERROR : CODES[this.code];
  }
  get soft(): boolean {
    return this.code !== null && SOFT.includes(this.code);
  }
}
