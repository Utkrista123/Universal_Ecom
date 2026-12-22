export const FULFILMENT_STATUSES = [
  'PENDING',
  'PROCESSING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
] as const;
export type FulfilmentStatus = (typeof FULFILMENT_STATUSES)[number];

export const allowedTransitions: Readonly<Record<FulfilmentStatus, readonly FulfilmentStatus[]>> = {
  PENDING: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export class InvalidOrderTransition extends Error {
  constructor() {
    super('The requested fulfilment transition is not allowed.');
  }
}

export function assertTransition(from: FulfilmentStatus, to: FulfilmentStatus): void {
  if (!allowedTransitions[from].includes(to)) throw new InvalidOrderTransition();
}
