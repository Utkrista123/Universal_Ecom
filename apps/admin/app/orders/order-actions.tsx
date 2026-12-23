'use client';

import { useState, useTransition } from 'react';
import { changeFulfilment } from '../actions';

const nextStatuses: Record<string, string[]> = {
  PENDING: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export function OrderActions({ orderId, status }: { orderId: string; status: string }) {
  const [isPending, startTransition] = useTransition();
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const statuses = nextStatuses[status] ?? [];
  function submit(next: string) {
    if (next === 'CANCELLED' && !window.confirm('Cancel this order and restore tracked stock?'))
      return;
    startTransition(async () => {
      const result = await changeFulfilment(orderId, next, note || undefined);
      if (result.ok) window.location.reload();
      else if (result.code === 'ORDER_STATE_CHANGED' || result.code === 'INVALID_ORDER_TRANSITION')
        window.location.reload();
      else
        setMessage(
          result.code === 'RATE_LIMITED'
            ? 'Too many requests. Wait a minute and try again.'
            : result.code === 'RESTOCK_FAILED'
              ? 'Stock could not be restored. The order was not cancelled.'
              : result.code === 'ORDER_NOT_FOUND'
                ? 'Order not found.'
                : 'Could not update the order. Please try again.',
        );
    });
  }
  if (!statuses.length)
    return <p className="text-sm text-slate-500">No further fulfilment actions.</p>;
  return (
    <div className="grid gap-3">
      <label className="text-sm">
        Optional note
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={500}
          className="mt-1 w-full rounded border p-2"
        />
      </label>
      {message && <p className="rounded bg-amber-100 p-3">{message}</p>}
      <div className="flex flex-wrap gap-2">
        {statuses.map((next) => (
          <button
            key={next}
            type="button"
            disabled={isPending}
            onClick={() => submit(next)}
            className={next === 'CANCELLED' ? 'admin-action-cancel' : 'admin-action-primary'}
          >
            {isPending
              ? 'Saving…'
              : next === 'CANCELLED'
                ? 'Cancel order'
                : `Mark ${next.toLowerCase()}`}
          </button>
        ))}
      </div>
    </div>
  );
}
