export type TokenKind =
  'none' | 'customerA' | 'customerB' | 'staffOwnerA' | 'platformNull' | 'platformStoreA';
export type KeyKind = 'none' | 'own' | 'other' | 'malformed' | 'revoked'; // own = store A key, other = store B key
export type Cell = { ok: true } | { status: number; code: string } | { notApplicable: string };
export type Group =
  | 'global-open'
  | 'storefront-public'
  | 'storefront-open'
  | 'storefront-customer'
  | 'staff-any-store'
  | 'staff-store-required'
  | 'platform';

export const ROUTE_GROUPS: Record<string, Group> = {
  'GET /v1/health/live': 'global-open',
  'GET /v1/health/ready': 'global-open',
  'POST /v1/staff/auth/login': 'global-open',
  'POST /v1/staff/auth/refresh': 'global-open',
  'POST /v1/staff/auth/logout': 'global-open',
  'GET /v1/store': 'storefront-public',
  'POST /v1/customer/auth/register': 'storefront-open',
  'POST /v1/customer/auth/login': 'storefront-open',
  'POST /v1/customer/auth/refresh': 'storefront-open',
  'POST /v1/customer/auth/logout': 'storefront-open',
  'POST /v1/customer/auth/logout-all': 'storefront-customer',
  'POST /v1/customer/auth/change-password': 'storefront-customer',
  'GET /v1/customer/me': 'storefront-customer',
  'PATCH /v1/customer/me': 'storefront-customer',
  'POST /v1/staff/auth/switch-store': 'staff-any-store',
  'GET /v1/staff/auth/me': 'staff-any-store',
  'GET /v1/staff/example': 'staff-store-required',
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
    ? { status: 401, code: 'STORE_KEY_REQUIRED' } // VERIFY status
    : key === 'malformed' || key === 'revoked'
      ? { status: 401, code: 'INVALID_STORE_KEY' } // VERIFY status
      : null;

export function expected(group: Group, token: TokenKind, key: KeyKind): Cell {
  const isCustomer = token === 'customerA' || token === 'customerB';
  switch (group) {
    case 'global-open': // no guard acts: tokens and keys are ignored
      return OK; // VERIFY malformed Authorization header is ignored here
    case 'storefront-public':
    case 'storefront-open': // key required; Authorization header ignored
      return keyError(key) ?? OK;
    case 'storefront-customer': {
      const e = keyError(key);
      if (e) return e;
      if (token === 'none') return { status: 401, code: 'AUTH_REQUIRED' };
      const keyStore = key === 'own' ? 'A' : 'B';
      const tokenStore = token === 'customerA' ? 'A' : token === 'customerB' ? 'B' : null;
      return tokenStore === keyStore ? OK : { status: 401, code: 'INVALID_ACCESS_TOKEN' }; // VERIFY for staff tokens
    }
    case 'staff-any-store':
    case 'staff-store-required': // X-Store-Key is ignored in every variant
      if (token === 'none') return { status: 401, code: 'AUTH_REQUIRED' };
      if (isCustomer) return { status: 401, code: 'INVALID_ACCESS_TOKEN' };
      if (token === 'platformNull' && group === 'staff-store-required')
        return { status: 403, code: 'NO_ACTIVE_STORE' };
      return OK;
    case 'platform': // X-Store-Key is ignored in every variant
      if (token === 'none') return { status: 401, code: 'AUTH_REQUIRED' };
      if (isCustomer) return { status: 401, code: 'INVALID_ACCESS_TOKEN' };
      if (token === 'staffOwnerA') return { status: 403, code: 'FORBIDDEN' };
      return OK;
  }
}
