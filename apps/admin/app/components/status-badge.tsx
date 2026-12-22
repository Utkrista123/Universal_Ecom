const symbols: Record<string, string> = {
  PENDING: '○',
  PROCESSING: '◐',
  SHIPPED: '→',
  DELIVERED: '✓',
  CANCELLED: '×',
  UNPAID: '○',
  PAID: '✓',
  REFUNDED: '↩',
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-2 py-1 text-xs font-semibold">
      <span aria-hidden="true">{symbols[status] ?? '•'}</span>
      <span>{status}</span>
    </span>
  );
}
