'use client';

import { useMemo, useState } from 'react';
import { Price } from '@repo/ui';
import { AddToCartForm } from './cart-forms';
import {
  matchingVariant,
  valueIsAvailable,
  type PickerOption,
  type PickerVariant,
} from '../lib/variant-picker';

type Variant = PickerVariant & {
  title: string;
  price: { amount: number; currency: string };
  compareAt: { amount: number; currency: string } | null;
};

export function VariantPicker({
  options,
  variants,
  locale,
}: {
  options: PickerOption[];
  variants: Variant[];
  locale: string;
}) {
  const optionVariants = variants.filter((variant) => variant.optionValueIds.length > 0);
  const legacyVariants = variants.filter((variant) => variant.optionValueIds.length === 0);
  const initial = optionVariants.find((variant) => variant.inStock) ?? optionVariants[0];
  const [selectedIds, setSelectedIds] = useState<string[]>(initial?.optionValueIds ?? []);
  const [legacyId, setLegacyId] = useState<string | undefined>(
    legacyVariants.find((variant) => variant.inStock)?.id ?? legacyVariants[0]?.id,
  );
  const selected = useMemo(
    () =>
      matchingVariant(optionVariants, selectedIds) ?? variants.find(({ id }) => id === legacyId),
    [legacyId, optionVariants, selectedIds, variants],
  );

  const choose = (option: PickerOption, valueId: string) => {
    setSelectedIds((current) => {
      const withoutOption = current.filter((id) => !option.values.some((value) => value.id === id));
      return [...withoutOption, valueId];
    });
    setLegacyId(undefined);
  };

  return (
    <div className="mt-5 space-y-5">
      {options.map((option) => (
        <fieldset key={option.id}>
          <legend className="mb-2 text-sm font-semibold">{option.name}</legend>
          <div className="flex flex-wrap gap-2">
            {option.values.map((value) => {
              const active = selectedIds.includes(value.id);
              const otherSelected = selectedIds.filter(
                (id) => !option.values.some((optionValue) => optionValue.id === id),
              );
              const available = valueIsAvailable(optionVariants, otherSelected, value.id);
              return (
                <button
                  key={value.id}
                  type="button"
                  aria-pressed={active}
                  disabled={!available}
                  onClick={() => choose(option, value.id)}
                  className={`rounded border px-3 py-2 text-sm ${active ? 'border-primary bg-surface' : 'border-line'} disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  {value.value}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      {legacyVariants.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Other variants</legend>
          <div className="grid gap-2">
            {legacyVariants.map((variant) => (
              <button
                key={variant.id}
                type="button"
                aria-pressed={legacyId === variant.id}
                disabled={!variant.inStock}
                onClick={() => {
                  setLegacyId(variant.id);
                  setSelectedIds([]);
                }}
                className="rounded border border-line p-3 text-left disabled:cursor-not-allowed disabled:opacity-40"
              >
                {variant.title} {!variant.inStock && <span className="text-muted">(Sold out)</span>}
                <Price {...variant.price} locale={locale} />
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {selected && (
        <AddToCartForm
          key={selected.id}
          variantId={selected.id}
          disabled={!selected.inStock}
          locale={locale}
        />
      )}
    </div>
  );
}
