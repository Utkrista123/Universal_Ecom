import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  FULFILMENT_STATUSES,
  InvalidOrderTransition,
} from './order-state-machine.js';

const permitted = new Set([
  'PENDING:PROCESSING',
  'PENDING:CANCELLED',
  'PROCESSING:SHIPPED',
  'PROCESSING:CANCELLED',
  'SHIPPED:DELIVERED',
]);

describe('order fulfilment state machine', () => {
  it.each(
    FULFILMENT_STATUSES.flatMap((from) => FULFILMENT_STATUSES.map((to) => [from, to] as const)),
  )('%s to %s', (from, to) => {
    const change = () => assertTransition(from, to);
    if (permitted.has(`${from}:${to}`)) expect(change).not.toThrow();
    else expect(change).toThrow(InvalidOrderTransition);
  });
});
