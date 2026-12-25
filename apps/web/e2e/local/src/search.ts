/**
 * Stands in for the search server function, which the harness can't run.
 *
 * @rejects Always: the harness has no search server.
 */
export async function searchPublic(): Promise<never> {
  throw new Error("The local harness has no search server.");
}
