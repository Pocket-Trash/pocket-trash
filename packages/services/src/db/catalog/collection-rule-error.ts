/** How a collection rule failed, for mapping to an HTTP status. */
export type CollectionRuleErrorKind = "not_found" | "invalid" | "conflict";

/** Error raised when a user's collection write breaks a collection rule. */
export class CollectionRuleError extends Error {
  /** Whether the target is missing, the input is invalid, or it conflicts with saved data. */
  readonly kind: CollectionRuleErrorKind;

  /**
   * Creates a collection rule error.
   *
   * @param kind - How the rule failed.
   * @param message - Message the web app maps to a localized error.
   */
  constructor(kind: CollectionRuleErrorKind, message: string) {
    super(message);
    this.name = "CollectionRuleError";
    this.kind = kind;
  }
}
