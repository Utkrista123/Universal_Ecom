'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';

export function CategoryNav({ categories }: { categories: { slug: string; name: string }[] }) {
  const params = useSearchParams();
  const [current, setCurrent] = useState(params.get('category') ?? '');
  return (
    <>
      {categories.map((category) => (
        <a
          key={category.slug}
          href={`/products?category=${category.slug}`}
          onClick={() => setCurrent(category.slug)}
          aria-current={current === category.slug ? 'page' : undefined}
          className={`rounded px-2 py-2 hover:text-primary ${current === category.slug ? 'font-bold text-primary' : ''}`}
        >
          {category.name}
        </a>
      ))}
    </>
  );
}

export function ProductGallery({
  images,
  title,
}: {
  images: { url: string; altText: string | null }[];
  title: string;
}) {
  const [selected, setSelected] = useState(images[0]);
  if (!selected) return null;
  return (
    <div className="grid gap-3 md:grid-cols-[5rem_1fr]">
      <div className="order-2 flex gap-2 md:order-1 md:flex-col">
        {images.map((image) => (
          <button
            type="button"
            key={image.url}
            onClick={() => setSelected(image)}
            aria-label={`View ${image.altText ?? title}`}
            aria-pressed={selected.url === image.url}
            className={`overflow-hidden rounded border-2 ${selected.url === image.url ? 'border-primary' : 'border-line'}`}
          >
            <img src={image.url} alt="" className="aspect-square object-cover" />
          </button>
        ))}
      </div>
      <div className="order-1 aspect-[var(--product-image-ratio)] overflow-hidden rounded-lg bg-surface md:order-2">
        <img
          src={selected.url}
          alt={selected.altText ?? title}
          className="h-full w-full object-cover"
        />
      </div>
    </div>
  );
}

export function QuantityStepper({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mt-2 inline-flex items-center rounded border border-line bg-page">
      <button
        type="button"
        disabled={disabled || value <= 1}
        onClick={() => onChange(Math.max(1, value - 1))}
        aria-label="Decrease quantity"
        className="px-3 py-2 text-lg disabled:opacity-40"
      >
        −
      </button>
      <output className="min-w-10 text-center" aria-live="polite">
        {value}
      </output>
      <button
        type="button"
        disabled={disabled || value >= 10}
        onClick={() => onChange(Math.min(10, value + 1))}
        aria-label="Increase quantity"
        className="px-3 py-2 text-lg disabled:opacity-40"
      >
        +
      </button>
    </div>
  );
}
