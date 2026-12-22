export function assertOrderConsistency(
  lines: readonly { lineTotalAmount: number; taxAmount: number }[],
  totals: { subtotal: number; tax: number },
) {
  if (
    lines.reduce((sum, l) => sum + l.lineTotalAmount, 0) !== totals.subtotal ||
    lines.reduce((sum, l) => sum + l.taxAmount, 0) !== totals.tax
  )
    throw new Error('Inconsistent order totals');
}
