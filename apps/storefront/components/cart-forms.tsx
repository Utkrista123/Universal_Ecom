'use client';

import { useActionState, useState } from 'react';
import {
  addToCart,
  removeCartItem,
  updateCartQuantity,
  type CartActionState,
} from '../app/cart-actions';
import { Price } from '@repo/ui';
import { QuantityStepper } from './storefront-interactions';

const initial: CartActionState = { ok: false };
export function AddToCartForm({
  variantId,
  disabled,
  variants,
  locale,
}: {
  variantId: string;
  disabled: boolean;
  variants?: {
    id: string;
    title: string;
    price: { amount: number; currency: string };
    inStock: boolean;
  }[];
  locale?: string;
}) {
  const [state, action, pending] = useActionState(addToCart, initial);
  const [chosen, setChosen] = useState(variantId);
  const [quantity, setQuantity] = useState(1);
  const selected = variants?.find((variant) => variant.id === chosen);
  return (
    <form action={action} className="mt-5">
      <input type="hidden" name="variantId" value={chosen} />
      <label className="block text-sm font-semibold" htmlFor="quantity">
        Quantity
      </label>
      {variants && (
        <div className="mt-4 grid gap-2">
          {variants.map((variant) => (
            <button
              type="button"
              key={variant.id}
              aria-pressed={chosen === variant.id}
              disabled={!variant.inStock || pending}
              onClick={() => setChosen(variant.id)}
              className={`flex items-center justify-between rounded-lg border p-3 text-left ${chosen === variant.id ? 'border-primary bg-surface' : 'border-line'} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <span>
                {variant.title}
                {chosen === variant.id && (
                  <span className="ml-2 text-sm font-semibold">(Selected)</span>
                )}
                {!variant.inStock && <span className="ml-2 text-sm text-muted">(Sold out)</span>}
              </span>
              {locale && <Price {...variant.price} locale={locale} />}
            </button>
          ))}
        </div>
      )}
      <input type="hidden" name="quantity" value={quantity} />
      <QuantityStepper value={quantity} onChange={setQuantity} disabled={disabled || pending} />
      {state.message && (
        <p className={state.ok ? 'mt-3 text-sm text-green-700' : 'mt-3 text-sm text-red-700'}>
          {state.message}
          {state.viewCart && (
            <>
              {' '}
              <a className="font-semibold underline" href="/cart">
                View cart
              </a>
            </>
          )}
        </p>
      )}
      <button
        disabled={disabled || pending || !selected?.inStock}
        className="mt-4 block rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? 'Adding…' : disabled ? 'Sold out' : 'Add to cart'}
      </button>
    </form>
  );
}
export function CartQuantityForm({ itemId, quantity }: { itemId: string; quantity: number }) {
  const [state, action, pending] = useActionState(updateCartQuantity, initial);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="itemId" value={itemId} />
      <input
        name="quantity"
        type="number"
        min="1"
        max="10"
        defaultValue={quantity}
        disabled={pending}
        className="w-20 rounded border border-line bg-page px-2 py-2"
        aria-label="Quantity"
      />
      <button
        disabled={pending}
        className="rounded border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
      >
        {pending ? 'Saving…' : 'Update'}
      </button>
      {state.message && <span className="text-sm text-red-700">{state.message}</span>}
    </form>
  );
}
export function RemoveCartForm({ itemId }: { itemId: string }) {
  const [state, action, pending] = useActionState(removeCartItem, initial);
  return (
    <form action={action}>
      <input type="hidden" name="itemId" value={itemId} />
      <button disabled={pending} className="text-sm font-semibold underline disabled:opacity-50">
        {pending ? 'Removing…' : 'Remove'}
      </button>
      {state.message && <span className="ml-2 text-sm text-red-700">{state.message}</span>}
    </form>
  );
}
