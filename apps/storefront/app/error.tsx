'use client';

import { Container } from '@repo/ui';

export default function Error({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Container className="py-16 text-center">
      <h1 className="font-heading text-3xl font-bold">We couldn’t load this store</h1>
      <p className="mt-3 text-muted">Please check the connection and try again.</p>
      <button
        className="mt-6 rounded-lg border border-line px-5 py-3 font-semibold"
        onClick={reset}
      >
        Try again
      </button>
    </Container>
  );
}
