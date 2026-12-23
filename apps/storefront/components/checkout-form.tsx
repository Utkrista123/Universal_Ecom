'use client';
import { useActionState } from 'react';
import { placeOrder, type CheckoutState } from '../app/checkout-actions';
import { Price } from '@repo/ui';
const fields = [
  ['email', 'Email', 'email'],
  ['name', 'Name', 'text'],
  ['phone', 'Phone', 'tel'],
  ['line1', 'Address line 1', 'text'],
  ['line2', 'Address line 2', 'text'],
  ['city', 'City', 'text'],
  ['district', 'District', 'text'],
  ['province', 'Province', 'text'],
  ['postalCode', 'Postal code', 'text'],
] as const;
const emptyValues = {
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
export function CheckoutForm({
  summary,
  locale,
}: {
  summary: {
    subtotal: { amount: number; currency: string };
    shipping: { amount: number; currency: string };
    total: { amount: number; currency: string };
  };
  locale: string;
}) {
  const [state, action, pending] = useActionState<CheckoutState, FormData>(placeOrder, {
    ok: false,
    values: emptyValues,
  });
  const current = state.values;
  return (
    <form action={action} className="checkout-form grid gap-8 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-4">
        {fields.map(([name, label, type]) => (
          <label key={name} className="block text-sm font-semibold">
            {label}
            <input
              name={name}
              type={type}
              defaultValue={current[name]}
              required={!['line2', 'district', 'province', 'postalCode'].includes(name)}
              className="mt-2 block w-full rounded border border-line bg-page px-3 py-3"
            />
          </label>
        ))}
        <label className="block text-sm font-semibold">
          Country code
          <input
            name="countryCode"
            defaultValue={current.countryCode || 'NP'}
            maxLength={2}
            required
            className="mt-2 block w-full rounded border border-line bg-page px-3 py-3"
          />
        </label>
        <label className="block text-sm font-semibold">
          Order note
          <textarea
            name="customerNote"
            defaultValue={current.customerNote}
            maxLength={500}
            className="mt-2 block min-h-24 w-full rounded border border-line bg-page px-3 py-3"
          />
        </label>
        {state.message && (
          <div className="rounded-lg bg-surface p-4 text-sm text-danger">
            {state.message}
            {state.stockDetails?.map((name) => (
              <p key={name} className="mt-1">
                {name}{' '}
                <a className="font-semibold underline" href="/cart">
                  Review cart
                </a>
              </p>
            ))}
          </div>
        )}
      </div>
      <aside className="h-fit rounded-lg bg-surface p-5">
        <h2 className="font-heading text-xl font-bold">Cash on Delivery</h2>
        <dl className="mt-5 space-y-2 text-sm">
          <div className="flex justify-between">
            <dt>Subtotal</dt>
            <dd>
              <Price {...summary.subtotal} locale={locale} />
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>Shipping</dt>
            <dd>
              <Price {...summary.shipping} locale={locale} />
            </dd>
          </div>
          <div className="flex justify-between border-t border-line pt-2 font-bold">
            <dt>Total</dt>
            <dd>
              <Price {...summary.total} locale={locale} />
            </dd>
          </div>
        </dl>
        <button
          disabled={pending}
          className="mt-6 w-full rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? 'Placing order…' : 'Place order'}
        </button>
      </aside>
    </form>
  );
}
