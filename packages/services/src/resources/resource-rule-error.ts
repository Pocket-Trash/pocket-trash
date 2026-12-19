/** How a resource rule failed, for mapping to an HTTP status. */
export type ResourceRuleErrorKind = "not_found" | "invalid";

/** Error raised when a user's resource request breaks a resource rule. */
export class ResourceRuleError extends Error {
  /** Whether the resource is missing or not the caller's, or the input is invalid. */
  readonly kind: ResourceRuleErrorKind;

  /**
   * Creates a resource rule error.
   *
   * @param kind - How the rule failed.
   * @param message - Service message, kept for logs and callers.
   */
  constructor(kind: ResourceRuleErrorKind, message: string) {
    super(message);
    this.name = "ResourceRuleError";
    this.kind = kind;
  }
}
