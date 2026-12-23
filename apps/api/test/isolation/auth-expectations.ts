export type TokenKind =
  'none' | 'customerA' | 'customerB' | 'staffOwnerA' | 'platformNull' | 'platformStoreA';
export type KeyKind = 'none' | 'own' | 'other' | 'malformed' | 'revoked'; // own = store A key, other = store B key
export type Cell = { ok: true } | { status: number; code: string } | { notApplicable: string };
export type Group =
  | 'global-open' // compatibility alias for the untracked Stage 2 matrix; no route uses this group
  | 'global-health'
  | 'global-staff-login'
  | 'global-staff-refresh'
  | 'global-staff-logout'
  | 'storefront-optional'
  | 'storefront-public'
  | 'storefront-register'
  | 'storefront-login'
  | 'storefront-refresh'
  | 'storefront-logout'
  | 'storefront-customer'
  | 'staff-any-store'
  | 'staff-store-required'
  | 'test-staff-store-required'
  | 'platform';

export const ROUTE_GROUPS: Record<string, Group> = {
  'GET /v1/customer/orders': 'storefront-customer',
  'GET /v1/customer/orders/:orderId': 'storefront-customer',
  'GET /v1/checkout/orders/:orderId': 'storefront-public',
  'GET /v1/staff/orders': 'staff-store-required',
  'GET /v1/staff/orders/:orderId': 'staff-store-required',
  'PATCH /v1/staff/orders/:orderId/fulfilment': 'staff-store-required',
  'GET /v1/health/live': 'global-health',
  'GET /v1/health/ready': 'global-health',
  'POST /v1/staff/auth/login': 'global-staff-login',
  'POST /v1/staff/auth/refresh': 'global-staff-refresh',
  'POST /v1/staff/auth/logout': 'global-staff-logout',
  'POST /v1/checkout/orders': 'storefront-optional',
  'POST /v1/cart': 'storefront-optional',
  'GET /v1/cart': 'storefront-optional',
  'POST /v1/cart/items': 'storefront-optional',
  'PATCH /v1/cart/items/:itemId': 'storefront-optional',
  'DELETE /v1/cart/items/:itemId': 'storefront-optional',
  'GET /v1/store': 'storefront-public',
  'GET /v1/storefront/categories': 'storefront-public',
  'GET /v1/storefront/products': 'storefront-public',
  'GET /v1/storefront/products/:slug': 'storefront-public',
  'POST /v1/customer/auth/register': 'storefront-register',
  'POST /v1/customer/auth/login': 'storefront-login',
  'POST /v1/customer/auth/refresh': 'storefront-refresh',
  'POST /v1/customer/auth/logout': 'storefront-logout',
  'POST /v1/customer/auth/logout-all': 'storefront-customer',
  'POST /v1/customer/auth/change-password': 'storefront-customer',
  'GET /v1/customer/me': 'storefront-customer',
  'PATCH /v1/customer/me': 'storefront-customer',
  'POST /v1/staff/auth/switch-store': 'staff-any-store',
  'GET /v1/staff/auth/me': 'staff-any-store',
  'GET /v1/staff/example': 'test-staff-store-required',
  'GET /v1/staff/catalog/categories': 'staff-store-required',
  'POST /v1/staff/catalog/categories': 'staff-store-required',
  'PATCH /v1/staff/catalog/categories/:categoryId': 'staff-store-required',
  'PATCH /v1/staff/catalog/categories/:categoryId/parent': 'staff-store-required',
  'DELETE /v1/staff/catalog/categories/:categoryId': 'staff-store-required',
  'POST /v1/staff/catalog/products': 'staff-store-required',
  'GET /v1/staff/catalog/products': 'staff-store-required',
  'GET /v1/staff/catalog/products/:productId': 'staff-store-required',
  'PATCH /v1/staff/catalog/products/:productId': 'staff-store-required',
  'GET /v1/staff/catalog/products/:productId/options': 'staff-store-required',
  'POST /v1/staff/catalog/products/:productId/options': 'staff-store-required',
  'PATCH /v1/staff/catalog/options/:optionId': 'staff-store-required',
  'DELETE /v1/staff/catalog/options/:optionId': 'staff-store-required',
  'POST /v1/staff/catalog/options/:optionId/values': 'staff-store-required',
  'PATCH /v1/staff/catalog/option-values/:valueId': 'staff-store-required',
  'DELETE /v1/staff/catalog/option-values/:valueId': 'staff-store-required',
  'POST /v1/staff/catalog/products/:productId/publish': 'staff-store-required',
  'POST /v1/staff/catalog/products/:productId/unpublish': 'staff-store-required',
  'POST /v1/staff/catalog/products/:productId/archive': 'staff-store-required',
  'POST /v1/staff/catalog/products/:productId/unarchive': 'staff-store-required',
  'POST /v1/staff/catalog/products/:productId/variants': 'staff-store-required',
  'PATCH /v1/staff/catalog/variants/:variantId': 'staff-store-required',
  'POST /v1/staff/catalog/variants/:variantId/deactivate': 'staff-store-required',
  'PUT /v1/staff/catalog/variants/:variantId/stock': 'staff-store-required',
  'POST /v1/staff/catalog/products/:productId/images': 'staff-store-required',
  'DELETE /v1/staff/catalog/products/:productId/images/:imageId': 'staff-store-required',
  'PATCH /v1/staff/catalog/products/:productId/images/order': 'staff-store-required',
  'GET /v1/platform/stores': 'platform',
  'GET /v1/platform/stores/:storeId': 'platform',
  'POST /v1/platform/stores': 'platform',
  'PATCH /v1/platform/stores/:storeId/status': 'platform',
  'POST /v1/platform/stores/:storeId/domains': 'platform',
  'DELETE /v1/platform/stores/:storeId/domains/:domainId': 'platform',
  'PATCH /v1/platform/stores/:storeId/domains/:domainId/primary': 'platform',
  'GET /v1/platform/stores/:storeId/api-keys': 'platform',
  'POST /v1/platform/stores/:storeId/api-keys': 'platform',
  'DELETE /v1/platform/stores/:storeId/api-keys/:keyId': 'platform',
  'GET /v1/platform/audit-logs': 'platform',
};

const OK: Cell = { ok: true }; // the route's baseline status; the handler principal is asserted separately

// RouteScopeGuard resolves the key before any auth guard runs, on STOREFRONT routes only.
const keyError = (key: KeyKind): Cell | null =>
  key === 'none'
    ? { status: 401, code: 'STORE_KEY_REQUIRED' }
    : key === 'malformed' || key === 'revoked'
      ? { status: 401, code: 'INVALID_STORE_KEY' }
      : null;

export function expected(group: Group, token: TokenKind, key: KeyKind): Cell {
  const isCustomer = token === 'customerA' || token === 'customerB';
  switch (group) {
    case 'global-health': // no guard acts: tokens and keys are ignored
    case 'global-open':
    case 'global-staff-login':
    case 'global-staff-refresh':
    case 'global-staff-logout':
      return OK;
    case 'storefront-public':
    case 'storefront-register':
    case 'storefront-login':
    case 'storefront-refresh':
    case 'storefront-logout': // key required; Authorization header ignored
      return keyError(key) ?? OK;
    case 'storefront-optional':
    case 'storefront-customer': {
      const e = keyError(key);
      if (e) return e;
      if (token === 'none')
        return group === 'storefront-optional' ? OK : { status: 401, code: 'AUTH_REQUIRED' };
      const keyStore = key === 'own' ? 'A' : 'B';
      const tokenStore = token === 'customerA' ? 'A' : token === 'customerB' ? 'B' : null;
      return tokenStore === keyStore ? OK : { status: 401, code: 'INVALID_ACCESS_TOKEN' };
    }
    case 'staff-any-store':
    case 'staff-store-required':
    case 'test-staff-store-required': // X-Store-Key is ignored in every variant
      if (token === 'none') return { status: 401, code: 'AUTH_REQUIRED' };
      if (isCustomer) return { status: 401, code: 'INVALID_ACCESS_TOKEN' };
      if (token === 'platformNull' && group !== 'staff-any-store')
        return { status: 403, code: 'NO_ACTIVE_STORE' };
      return OK;
    case 'platform': // X-Store-Key is ignored in every variant
      if (token === 'none') return { status: 401, code: 'AUTH_REQUIRED' };
      if (isCustomer) return { status: 401, code: 'INVALID_ACCESS_TOKEN' };
      if (token === 'staffOwnerA') return { status: 403, code: 'FORBIDDEN' };
      return OK;
  }
}
