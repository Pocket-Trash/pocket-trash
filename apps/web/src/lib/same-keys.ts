/**
 * Checks whether two lists hold the same records in the same order, so a data
 * reload that only renews image links keeps list position.
 *
 * @param left - Previous records.
 * @param right - Next records.
 * @param key - Returns a record's stable identity.
 * @returns Whether both lists have equal keys in order.
 * @template T - Record type.
 */
export function sameKeys<T>(
  left: readonly T[],
  right: readonly T[],
  key: (item: T) => unknown,
) {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((item, index) => {
        const other = right[index];
        return other !== undefined && key(item) === key(other);
      }))
  );
}
