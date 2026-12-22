import { Container } from '@repo/ui';

export default function HomePage() {
  return (
    <main>
      <Container className="py-16">
        <p className="text-muted">Welcome</p>
        <h1 className="mt-3 font-heading text-4xl font-bold">Discover something you’ll love.</h1>
      </Container>
    </main>
  );
}
