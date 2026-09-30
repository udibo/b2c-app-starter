/**
 * After a list row is removed, focuses the action of the row that took its
 * place, or `heading` when that row has none or the list ended there. Pass the
 * removed row's index, or `-1` when several rows went at once.
 */
export function focusAfterRemoval(
  list: HTMLElement | null,
  heading: HTMLElement | null,
  index: number,
): void {
  const row = index >= 0 ? list?.children.item(index) : null;
  const action = row?.querySelector<HTMLElement>(
    "button:not([disabled]), a[href]",
  );
  (action ?? heading)?.focus();
}
