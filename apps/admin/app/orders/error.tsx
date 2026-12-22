'use client';
export default function Error({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-4xl p-8">
      <section className="rounded bg-amber-100 p-5">
        <h1 className="text-lg font-semibold">Orders could not be loaded</h1>
        <p className="mt-2">Please try again.</p>
        <button onClick={reset} className="mt-4 rounded bg-slate-900 px-3 py-2 text-white">
          Try again
        </button>
      </section>
    </main>
  );
}
