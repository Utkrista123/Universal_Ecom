'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { randomUUID } from 'node:crypto';
import { storefrontClient } from '../lib/storefront-api';

function slug() {
  const value = process.env.STORE_SLUG;
  if (value !== 'store-a' && value !== 'store-b')
    throw new Error('STORE_SLUG must be store-a or store-b.');
  return value;
}
function cookieName() {
  return `cart_${slug()}`;
}
function idempotencyCookieName() {
  return `checkout_idempotency_${slug()}`;
}
function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    maxAge: 14 * 24 * 60 * 60,
    path: '/',
  };
}
function message(error: unknown) {
  const code =
    typeof error === 'object' &&
    error &&
    'error' in error &&
    typeof error.error === 'object' &&
    error.error &&
    'code' in error.error
      ? String(error.error.code)
      : '';
  if (code === 'CART_LINE_LIMIT') return 'Your cart can contain up to 20 different items.';
  if (code === 'CART_QUANTITY_LIMIT') return 'You can add up to 10 of one item.';
  if (code === 'OUT_OF_STOCK' || code === 'INSUFFICIENT_STOCK')
    return 'That quantity is no longer available.';
  if (code === 'RATE_LIMITED') return 'Too many requests. Please wait and try again.';
  return 'We could not update your cart. Please try again.';
}
async function token() {
  return (await cookies()).get(cookieName())?.value;
}
async function setToken(value: string) {
  (await cookies()).set(cookieName(), value, cookieOptions());
}

export type CartActionState = { ok: boolean; message?: string; viewCart?: boolean };
export async function startCheckout() {
  const cartToken = await token();
  if (!cartToken) redirect('/cart');
  const result = await storefrontClient().GET('/v1/cart', {
    params: { header: { 'X-Cart-Token': cartToken } },
  });
  if (result.error || !result.data || !result.data.canCheckout || result.data.items.length === 0)
    redirect('/cart');
  (await cookies()).set(
    idempotencyCookieName(),
    JSON.stringify({ cartId: result.data.id, key: randomUUID() }),
    cookieOptions(),
  );
  redirect('/checkout');
}
export async function addToCart(
  _previous: CartActionState,
  formData: FormData,
): Promise<CartActionState> {
  const variantId = String(formData.get('variantId') ?? '');
  const quantity = Number(formData.get('quantity') ?? 1);
  if (!variantId || !Number.isInteger(quantity) || quantity < 1 || quantity > 10)
    return { ok: false, message: 'Choose a quantity from 1 to 10.' };
  const client = storefrontClient();
  let cartToken = await token();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!cartToken) {
      const created = await client.POST('/v1/cart', { body: {} });
      if (created.error || !created.data) return { ok: false, message: message(created.error) };
      cartToken = created.data.cartToken;
    }
    const result = await client.POST('/v1/cart/items', {
      params: { header: { 'X-Cart-Token': cartToken } },
      body: { variantId, quantity },
    });
    if (!result.error) {
      await setToken(cartToken);
      revalidatePath('/cart');
      return { ok: true, message: 'Added to cart.', viewCart: true };
    }
    const code =
      'error' in result.error && result.error.error && 'code' in result.error.error
        ? String(result.error.error.code)
        : '';
    if (attempt === 0 && (code === 'CART_NOT_FOUND' || code === 'CART_ALREADY_CHECKED_OUT')) {
      cartToken = undefined;
      continue;
    }
    return { ok: false, message: message(result.error) };
  }
  return { ok: false, message: 'We could not update your cart. Please try again.' };
}
export async function updateCartQuantity(
  _previous: CartActionState,
  formData: FormData,
): Promise<CartActionState> {
  const itemId = String(formData.get('itemId') ?? '');
  const quantity = Number(formData.get('quantity') ?? 0);
  if (!itemId || !Number.isInteger(quantity) || quantity < 1 || quantity > 10)
    return { ok: false, message: 'Choose a quantity from 1 to 10.' };
  const cartToken = await token();
  if (!cartToken) return { ok: false, message: 'Your cart is empty.' };
  const result = await storefrontClient().PATCH('/v1/cart/items/{itemId}', {
    params: { path: { itemId }, header: { 'X-Cart-Token': cartToken } },
    body: { quantity },
  });
  if (result.error) return { ok: false, message: message(result.error) };
  await setToken(cartToken);
  revalidatePath('/cart');
  return { ok: true };
}
export async function removeCartItem(
  _previous: CartActionState,
  formData: FormData,
): Promise<CartActionState> {
  const itemId = String(formData.get('itemId') ?? '');
  const cartToken = await token();
  if (!itemId || !cartToken) return { ok: false, message: 'Your cart is empty.' };
  const result = await storefrontClient().DELETE('/v1/cart/items/{itemId}', {
    params: { path: { itemId }, header: { 'X-Cart-Token': cartToken } },
    body: {},
  });
  if (result.error) return { ok: false, message: message(result.error) };
  await setToken(cartToken);
  revalidatePath('/cart');
  return { ok: true };
}
