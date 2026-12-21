export const MAX_TOTAL = 2_000_000_000;
export function calculateCartTotals(
  lines: readonly { unitPriceAmount: number; quantity: number }[],
  settings: { flatShippingAmount: number; freeShippingThreshold: number | null },
) {
  const subtotal = lines.reduce((sum, line) => sum + line.unitPriceAmount * line.quantity, 0);
  const threshold = settings.freeShippingThreshold;
  const shipping =
    lines.length === 0 || (threshold !== null && subtotal >= threshold)
      ? 0
      : settings.flatShippingAmount;
  const tax = 0;
  const total = subtotal + shipping + tax;
  // Even 20 lines of 10 units at the maximum database Int price fit in a JS safe integer.
  return {
    subtotal,
    shipping,
    tax,
    total,
    exceedsMaxTotal: !Number.isSafeInteger(total) || total > MAX_TOTAL,
  };
}
