import { Container } from '@repo/ui';

export default function NotFound() {
  return (
    <Container className="py-16 text-center">
      <h1 className="font-heading text-3xl font-bold">Page not found</h1>
      <p className="mt-3 text-muted">The page you requested does not exist.</p>
    </Container>
  );
}
