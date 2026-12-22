'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { storefrontClient } from '../lib/storefront-api';

function slug() {
  const value = process.env.STORE_SLUG;
  if (value !== 'store-a' && value !== 'store-b')
    throw new Error('STORE_SLUG must be store-a or store-b.');
  return value;
}
const names = () => ({
  cart: `cart_${slug()}`,
  idempotency: `checkout_idempotency_${slug()}`,
  confirmation: `order_confirmation_${slug()}`,
});
type Values = {
  email: string;
  name: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  district: string;
  province: string;
  postalCode: string;
  countryCode: string;
  customerNote: string;
};
export type CheckoutState = {
  ok: boolean;
  message?: string;
  values: Values;
  stockDetails?: string[];
};
export const emptyValues: Values = {
  email: '',
  name: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  district: '',
  province: '',
  postalCode: '',
  countryCode: 'NP',
  customerNote: '',
};
function values(formData: FormData): Values {
  return Object.fromEntries(
    Object.keys(emptyValues).map((key) => [key, String(formData.get(key) ?? '')]),
  ) as Values;
}
function readable(error: unknown) {
  const code =
    typeof error === 'object' &&
    error &&
    'error' in error &&
    typeof error.error === 'object' &&
    error.error &&
    'code' in error.error
      ? String(error.error.code)
      : '';
  if (code === 'PAYMENT_METHOD_UNAVAILABLE')
    return 'Cash on Delivery is not available for this store.';
  if (code === 'IDEMPOTENCY_KEY_REUSED')
    return 'This checkout key was already used for a different request. Return to the cart and start again.';
  if (code === 'CART_ALREADY_CHECKED_OUT')
    return 'This cart has already been checked out. Return to the cart to start again.';
  if (code === 'RATE_LIMITED') return 'Too many requests. Please wait a moment and try again.';
  return 'We could not place the order. Please check the form and try again.';
}
export async function placeOrder(
  _previous: CheckoutState,
  formData: FormData,
): Promise<CheckoutState> {
  const submitted = values(formData);
  const jar = await cookies();
  const cookieNames = names();
  const cartToken = jar.get(cookieNames.cart)?.value;
  const rawKey = jar.get(cookieNames.idempotency)?.value;
  if (!cartToken || !rawKey)
    return {
      ok: false,
      message: 'Your checkout session expired. Return to the cart and try again.',
      values: submitted,
    };
  let checkoutKey: { cartId: string; key: string };
  try {
    checkoutKey = JSON.parse(rawKey) as { cartId: string; key: string };
  } catch {
    return {
      ok: false,
      message: 'Your checkout session is invalid. Return to the cart and try again.',
      values: submitted,
    };
  }
  const result = await storefrontClient().POST('/v1/checkout/orders', {
    params: { header: { 'X-Cart-Token': cartToken, 'Idempotency-Key': checkoutKey.key } },
    body: {
      contact: { email: submitted.email, name: submitted.name, phone: submitted.phone },
      shippingAddress: {
        line1: submitted.line1,
        ...(submitted.line2 ? { line2: submitted.line2 } : {}),
        city: submitted.city,
        ...(submitted.district ? { district: submitted.district } : {}),
        ...(submitted.province ? { province: submitted.province } : {}),
        ...(submitted.postalCode ? { postalCode: submitted.postalCode } : {}),
        countryCode: submitted.countryCode,
      },
      paymentMethod: 'CASH_ON_DELIVERY',
      ...(submitted.customerNote ? { customerNote: submitted.customerNote } : {}),
    },
  });
  if (result.error || !result.data) {
    const details =
      result.error &&
      'error' in result.error &&
      result.error.error &&
      'details' in result.error.error &&
      Array.isArray(result.error.error.details)
        ? result.error.error.details
            .filter((detail) => 'productTitle' in detail)
            .map((detail) => detail.productTitle)
        : undefined;
    return { ok: false, message: readable(result.error), values: submitted, stockDetails: details };
  }
  jar.set(
    cookieNames.confirmation,
    JSON.stringify({ orderId: result.data.id, confirmationToken: result.data.confirmationToken }),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 14 * 24 * 60 * 60,
      path: '/',
    },
  );
  jar.delete(cookieNames.cart);
  jar.delete(cookieNames.idempotency);
  revalidatePath('/cart');
  redirect('/checkout/confirmation');
}
