ALTER TABLE "carts" ADD CONSTRAINT "carts_converted_check"
  CHECK ((status = 'CONVERTED') = (converted_at IS NOT NULL));
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_status_change_check"
  CHECK (type <> 'STATUS_CHANGED' OR (from_fulfilment_status IS NOT NULL
    AND to_fulfilment_status IS NOT NULL
    AND from_fulfilment_status <> to_fulfilment_status));
