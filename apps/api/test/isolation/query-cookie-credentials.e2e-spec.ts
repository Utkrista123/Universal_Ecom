import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import request, { type Response, type Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ROUTE_GROUPS, type Group } from './auth-expectations.js';

type Method = 'GET' | 'POST' | 'PATCH';
type RouteName =
  | 'store'
  | 'customerLogin'
  | 'customerMe'
  | 'customerPatch'
  | 'customerRefresh'
  | 'customerLogout'
  | 'staffLogin'
  | 'staffRefresh'
  | 'staffLogout'
  | 'staffExample'
  | 'staffMe'
  | 'platformStores'
  | 'platformStore';
type CredentialChannel = 'query' | 'cookie';
type RequestSpec = {
  method: Method;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string | string[]>;
  body?: object;
};
type IgnoredCell = {
  name: string;
  candidate: () => Promise<Response>;
  baseline: () => Promise<Response>;
};

const ACCESS_FIELD_NAMES = ['token', 'access_token', 'Authorization'] as const;
const STORE_KEY_FIELD_NAMES = ['storeKey', 'store_key'] as const;
const STORE_SELECTOR_NAMES = ['storeId', 'store_id', 'slug'] as const;
const CUSTOMER_LOGIN_BODY = {
  email: 'query-cookie-nonexistent-customer@example.test',
  password: 'Wrong-Password-For-Ignored-Credential-782!',
};
const STAFF_LOGIN_BODY = {
  email: 'query-cookie-nonexistent-staff@example.test',
  password: 'Wrong-Password-For-Ignored-Credential-782!',
};

describe('query and cookie credentials are ignored outside their declared channels', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let app: NestExpressApplication;
  let fixture!: Awaited<ReturnType<(typeof import('./matrix-fixtures.js'))['buildMatrixFixtures']>>;
  let closeTestApp: typeof import('../support/create-test-app.js').closeTestApp;
  const previousEnv = new Map<string, string | undefined>();
  const logChunks: string[] = [];

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      STAFF_AUTH_RATE_LIMIT_MAX: '1000',
      STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: '60',
      PLATFORM_READ_RATE_LIMIT_MAX: '1000',
      PLATFORM_WRITE_RATE_LIMIT_MAX: '1000',
      PLATFORM_RATE_LIMIT_TTL_SECONDS: '60',
      AUTH_RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_TTL_SECONDS: '60',
      RATE_LIMIT_MAX: '10000',
      LOG_LEVEL: 'info',
    })) {
      previousEnv.set(name, process.env[name]);
      process.env[name] = value;
    }
    const support = await import('../support/create-test-app.js');
    closeTestApp = support.closeTestApp;
    const { TestSupportModule } = await import('../support/test-support.module.js');
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(String(chunk));
        callback();
      },
    });
    app = await support.createTestApp({
      imports: [TestSupportModule],
      loggerDestination: destination as never,
    });
    const { buildMatrixFixtures } = await import('./matrix-fixtures.js');
    fixture = await buildMatrixFixtures(app);
  });

  afterAll(async () => {
    try {
      if (fixture) await fixture.cleanup();
      if (app) await closeTestApp(app);
    } finally {
      for (const [name, value] of previousEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  const pathFor = (method: Method, path: string, group: Group): string => {
    const key = `${method} ${path}`;
    if (ROUTE_GROUPS[key] !== group)
      throw new Error(`Route registry does not declare ${key} as ${group}.`);
    return path;
  };
  const routes: Record<RouteName, string> = {
    store: pathFor('GET', '/v1/store', 'storefront-public'),
    customerLogin: pathFor('POST', '/v1/customer/auth/login', 'storefront-login'),
    customerMe: pathFor('GET', '/v1/customer/me', 'storefront-customer'),
    customerPatch: pathFor('PATCH', '/v1/customer/me', 'storefront-customer'),
    customerRefresh: pathFor('POST', '/v1/customer/auth/refresh', 'storefront-refresh'),
    customerLogout: pathFor('POST', '/v1/customer/auth/logout', 'storefront-logout'),
    staffLogin: pathFor('POST', '/v1/staff/auth/login', 'global-staff-login'),
    staffRefresh: pathFor('POST', '/v1/staff/auth/refresh', 'global-staff-refresh'),
    staffLogout: pathFor('POST', '/v1/staff/auth/logout', 'global-staff-logout'),
    staffExample: pathFor('GET', '/v1/staff/example', 'test-staff-store-required'),
    staffMe: pathFor('GET', '/v1/staff/auth/me', 'staff-any-store'),
    platformStores: pathFor('GET', '/v1/platform/stores', 'platform'),
    platformStore: pathFor('GET', '/v1/platform/stores/:storeId', 'platform'),
  };
  const resolvedRoute = (route: RouteName): string =>
    route === 'platformStore'
      ? routes.platformStore.replace(':storeId', fixture.ids.stores[0]!)
      : routes[route];

  const ignoredCells: IgnoredCell[] = [];
  const addIgnoredCell = (
    name: string,
    baselineSpec: () => RequestSpec,
    candidateSpec: () => RequestSpec,
  ) => {
    ignoredCells.push({
      name,
      baseline: () => send(baselineSpec()),
      candidate: () => send(candidateSpec()),
    });
  };

  function tokenFor(audience: 'customer' | 'staff'): string {
    const token = fixture.tokens[audience === 'customer' ? 'customerA' : 'staffOwnerA'];
    if (!token) throw new Error(`Missing ${audience} fixture token.`);
    return token;
  }

  function cookie(name: string, value: string): string {
    return `${name}=${encodeURIComponent(value)}`;
  }

  function channelInput(
    channel: CredentialChannel,
    field: string,
    value: string,
  ): Pick<RequestSpec, 'query' | 'headers'> {
    return channel === 'query'
      ? { query: { [field]: value } }
      : { headers: { Cookie: cookie(field, value) } };
  }

  function channelWithHeaders(
    baseHeaders: Record<string, string>,
    channel: CredentialChannel,
    field: string,
    value: string,
  ): Pick<RequestSpec, 'query' | 'headers'> {
    const extra = channelInput(channel, field, value);
    return { query: extra.query, headers: { ...baseHeaders, ...extra.headers } };
  }

  const protectedRoutes: Array<{
    name: string;
    path: string;
    audience: 'customer' | 'staff';
    headers: () => Record<string, string>;
  }> = [
    {
      name: 'storefront-customer',
      path: routes.customerMe,
      audience: 'customer',
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
    },
    { name: 'staff-store', path: routes.staffExample, audience: 'staff', headers: () => ({}) },
    { name: 'platform', path: routes.platformStores, audience: 'staff', headers: () => ({}) },
  ];

  for (const route of protectedRoutes) {
    for (const channel of ['query', 'cookie'] as const) {
      for (const field of ACCESS_FIELD_NAMES) {
        addIgnoredCell(
          `ignores ${channel} ${field} on ${route.name}`,
          () => ({ method: 'GET', path: route.path, headers: route.headers() }),
          () => ({
            method: 'GET',
            path: route.path,
            headers: route.headers(),
            ...channelWithHeaders(route.headers(), channel, field, tokenFor(route.audience)),
          }),
        );
      }
    }
  }

  const publicCredentialRoutes: Array<{
    name: string;
    method: Method;
    path: string;
    headers: () => Record<string, string>;
    body?: object;
  }> = [
    { name: 'storefront-public', method: 'GET', path: routes.store, headers: () => ({}) },
    {
      name: 'storefront-login',
      method: 'POST',
      path: routes.customerLogin,
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
      body: CUSTOMER_LOGIN_BODY,
    },
    {
      name: 'global-staff-login',
      method: 'POST',
      path: routes.staffLogin,
      headers: () => ({}),
      body: STAFF_LOGIN_BODY,
    },
  ];

  for (const route of publicCredentialRoutes) {
    for (const channel of ['query', 'cookie'] as const) {
      for (const field of ACCESS_FIELD_NAMES) {
        addIgnoredCell(
          `ignores ${channel} ${field} on ${route.name}`,
          () => ({
            method: route.method,
            path: route.path,
            headers: route.headers(),
            body: route.body,
          }),
          () => ({
            method: route.method,
            path: route.path,
            headers: route.headers(),
            body: route.body,
            ...channelWithHeaders(
              route.headers(),
              channel,
              field,
              tokenFor(route.name === 'storefront-login' ? 'customer' : 'staff'),
            ),
          }),
        );
      }
    }
  }

  const refreshAndLogoutRoutes: Array<{
    name: string;
    path: string;
    headers: () => Record<string, string>;
  }> = [
    {
      name: 'customer refresh',
      path: routes.customerRefresh,
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
    },
    { name: 'staff refresh', path: routes.staffRefresh, headers: () => ({}) },
    {
      name: 'customer logout',
      path: routes.customerLogout,
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
    },
    { name: 'staff logout', path: routes.staffLogout, headers: () => ({}) },
  ];
  for (const route of refreshAndLogoutRoutes) {
    for (const channel of ['query', 'cookie'] as const) {
      for (const field of ACCESS_FIELD_NAMES) {
        addIgnoredCell(
          `ignores ${channel} ${field} on ${route.name}`,
          () => ({ method: 'POST', path: route.path, headers: route.headers() }),
          () => ({
            method: 'POST',
            path: route.path,
            headers: route.headers(),
            ...channelWithHeaders(
              route.headers(),
              channel,
              field,
              tokenFor(route.name.startsWith('customer') ? 'customer' : 'staff'),
            ),
          }),
        );
      }
    }
  }

  const refreshCookieElsewhere: Array<{
    name: string;
    method: Method;
    path: string;
    headers: () => Record<string, string>;
    body?: object;
  }> = [
    { name: 'storefront-public', method: 'GET', path: routes.store, headers: () => ({}) },
    {
      name: 'storefront-customer',
      method: 'GET',
      path: routes.customerMe,
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
    },
    { name: 'staff-store', method: 'GET', path: routes.staffExample, headers: () => ({}) },
    { name: 'platform', method: 'GET', path: routes.platformStores, headers: () => ({}) },
    {
      name: 'storefront-login',
      method: 'POST',
      path: routes.customerLogin,
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
      body: CUSTOMER_LOGIN_BODY,
    },
    {
      name: 'global-staff-login',
      method: 'POST',
      path: routes.staffLogin,
      headers: () => ({}),
      body: STAFF_LOGIN_BODY,
    },
    {
      name: 'storefront-logout',
      method: 'POST',
      path: routes.customerLogout,
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
    },
    { name: 'global-staff-logout', method: 'POST', path: routes.staffLogout, headers: () => ({}) },
  ];
  for (const route of refreshCookieElsewhere) {
    addIgnoredCell(
      `ignores refreshToken cookie on ${route.name}`,
      () => ({
        method: route.method,
        path: route.path,
        headers: route.headers(),
        body: route.body,
      }),
      () => ({
        method: route.method,
        path: route.path,
        body: route.body,
        headers: { ...route.headers(), Cookie: cookie('refreshToken', `rt_${'x'.repeat(32)}`) },
      }),
    );
  }

  for (const route of [
    {
      name: 'customer refresh',
      path: routes.customerRefresh,
      headers: () => ({ 'X-Store-Key': fixture.keys.own! }),
    },
    { name: 'staff refresh', path: routes.staffRefresh, headers: () => ({}) },
  ]) {
    addIgnoredCell(
      `ignores cookie-only refreshToken with no body on ${route.name}`,
      () => ({ method: 'POST', path: route.path, headers: route.headers() }),
      () => ({
        method: 'POST',
        path: route.path,
        headers: { ...route.headers(), Cookie: cookie('refreshToken', `rt_${'x'.repeat(32)}`) },
      }),
    );
  }

  for (const path of [routes.store, routes.customerMe]) {
    const routeName = path === routes.store ? 'storefront-public' : 'storefront-customer';
    const baseHeaders = (): Record<string, string> =>
      path === routes.store ? {} : { 'X-Store-Key': fixture.keys.own! };
    for (const channel of ['query', 'cookie'] as const) {
      for (const field of STORE_KEY_FIELD_NAMES) {
        addIgnoredCell(
          `ignores ${channel} ${field} on ${routeName}`,
          () => ({ method: 'GET', path, headers: baseHeaders() }),
          () => ({
            method: 'GET',
            path,
            headers: baseHeaders(),
            ...channelWithHeaders(baseHeaders(), channel, field, fixture.keys.other!),
          }),
        );
      }
    }
  }

  for (const path of [routes.store, routes.customerMe]) {
    const routeName = path === routes.store ? 'storefront-public' : 'storefront-customer';
    const baseHeaders = (): Record<string, string> =>
      path === routes.store
        ? { 'X-Store-Key': fixture.keys.own! }
        : { 'X-Store-Key': fixture.keys.own!, Authorization: `Bearer ${tokenFor('customer')}` };
    for (const field of STORE_SELECTOR_NAMES) {
      addIgnoredCell(
        `ignores ${field} query on ${routeName}`,
        () => ({ method: 'GET', path, headers: baseHeaders() }),
        () => ({
          method: 'GET',
          path,
          headers: baseHeaders(),
          query: { [field]: fixture.ids.stores[1]! },
        }),
      );
    }
  }

  const ignoredBodyCells = STORE_SELECTOR_NAMES.map((field) => ({
    field,
    name: `rejects ${field} in customer profile body`,
  }));

  for (const path of [routes.store, routes.customerMe]) {
    const routeName = path === routes.store ? 'storefront-public' : 'storefront-customer';
    const baseHeaders = (): Record<string, string> =>
      path === routes.store
        ? { 'X-Store-Key': fixture.keys.own! }
        : { 'X-Store-Key': fixture.keys.own!, Authorization: `Bearer ${tokenFor('customer')}` };
    for (const headerName of ['Host', 'Origin', 'X-Forwarded-Host']) {
      addIgnoredCell(
        `ignores Store B ${headerName} on ${routeName}`,
        () => ({ method: 'GET', path, headers: baseHeaders() }),
        () => ({
          method: 'GET',
          path,
          headers: { ...baseHeaders(), [headerName]: 'store-b.localhost' },
        }),
      );
    }
  }

  const staffHeader = () => ({ Authorization: `Bearer ${fixture.tokens.staffOwnerA!}` });
  for (const field of ['storeId', 'store_id']) {
    addIgnoredCell(
      `keeps Store A principal for staff ${field} query selector`,
      () => ({ method: 'GET', path: routes.staffExample, headers: staffHeader() }),
      () => ({
        method: 'GET',
        path: routes.staffExample,
        headers: staffHeader(),
        query: { [field]: fixture.ids.stores[1]! },
      }),
    );
  }
  addIgnoredCell(
    'keeps Store A principal for staff X-Store-Id header',
    () => ({ method: 'GET', path: routes.staffExample, headers: staffHeader() }),
    () => ({
      method: 'GET',
      path: routes.staffExample,
      headers: { ...staffHeader(), 'X-Store-Id': fixture.ids.stores[1]! },
    }),
  );
  for (const headerName of ['Host', 'Origin', 'X-Forwarded-Host']) {
    addIgnoredCell(
      `keeps Store A principal for staff Store B ${headerName}`,
      () => ({ method: 'GET', path: routes.staffExample, headers: staffHeader() }),
      () => ({
        method: 'GET',
        path: routes.staffExample,
        headers: { ...staffHeader(), [headerName]: 'store-b.localhost' },
      }),
    );
  }

  const precedenceCells: Array<{
    name: string;
    route: RouteName;
    baseline: () => RequestSpec;
    candidate: () => RequestSpec;
    principal: 'customerA' | 'staffOwnerA' | 'platformStoreA';
  }> = [];
  const precedenceRoutes: Array<{
    name: string;
    route: RouteName;
    audience: 'customer' | 'staff';
    headerToken: 'customerA' | 'staffOwnerA' | 'platformStoreA';
    conflictingToken: 'customerB' | 'platformStoreA' | 'staffOwnerA';
    keyHeader: boolean;
  }> = [
    {
      name: 'storefront-customer',
      route: 'customerMe',
      audience: 'customer',
      headerToken: 'customerA',
      conflictingToken: 'customerB',
      keyHeader: true,
    },
    {
      name: 'staff-store',
      route: 'staffExample',
      audience: 'staff',
      headerToken: 'staffOwnerA',
      conflictingToken: 'platformStoreA',
      keyHeader: false,
    },
    {
      name: 'platform',
      route: 'platformStore',
      audience: 'staff',
      headerToken: 'platformStoreA',
      conflictingToken: 'staffOwnerA',
      keyHeader: false,
    },
  ];
  for (const route of precedenceRoutes) {
    for (const channel of ['query', 'cookie'] as const) {
      for (const field of ACCESS_FIELD_NAMES) {
        precedenceCells.push({
          name: `header principal wins over ${channel} ${field} on ${route.name}`,
          route: route.route,
          principal: route.headerToken,
          baseline: () => ({
            method: 'GET',
            path: resolvedRoute(route.route),
            headers: {
              ...(route.keyHeader ? { 'X-Store-Key': fixture.keys.own! } : {}),
              Authorization: `Bearer ${fixture.tokens[route.headerToken]!}`,
            },
          }),
          candidate: () => ({
            method: 'GET',
            path: resolvedRoute(route.route),
            headers: {
              ...(route.keyHeader ? { 'X-Store-Key': fixture.keys.own! } : {}),
              Authorization: `Bearer ${fixture.tokens[route.headerToken]!}`,
              ...channelInput(channel, field, fixture.tokens[route.conflictingToken]!).headers,
            },
            query: channelInput(channel, field, fixture.tokens[route.conflictingToken]!).query,
          }),
        });
      }
    }
  }

  const keyPrecedenceCells: Array<{
    name: string;
    path: string;
    customer: boolean;
    baseline: () => RequestSpec;
    candidate: () => RequestSpec;
  }> = [];
  for (const path of [routes.store, routes.customerMe]) {
    const routeName = path === routes.store ? 'storefront-public' : 'storefront-customer';
    for (const channel of ['query', 'cookie'] as const) {
      for (const field of STORE_KEY_FIELD_NAMES) {
        keyPrecedenceCells.push({
          name: `X-Store-Key A wins over ${channel} ${field} on ${routeName}`,
          path,
          customer: path === routes.customerMe,
          baseline: () => ({
            method: 'GET',
            path,
            headers: {
              'X-Store-Key': fixture.keys.own!,
              ...(path === routes.customerMe
                ? { Authorization: `Bearer ${tokenFor('customer')}` }
                : {}),
            },
          }),
          candidate: () => ({
            method: 'GET',
            path,
            headers: {
              'X-Store-Key': fixture.keys.own!,
              ...(path === routes.customerMe
                ? { Authorization: `Bearer ${tokenFor('customer')}` }
                : {}),
              ...channelInput(channel, field, fixture.keys.other!).headers,
            },
            query: channelInput(channel, field, fixture.keys.other!).query,
          }),
        });
      }
    }
  }

  it.each(ignoredCells)('$name', async ({ baseline, candidate }) => {
    expectEquivalent(await candidate(), await baseline());
  });

  it.each(ignoredBodyCells)('$name', async ({ field }) => {
    const response = await send({
      method: 'PATCH',
      path: routes.customerPatch,
      headers: {
        'X-Store-Key': fixture.keys.own!,
        Authorization: `Bearer ${tokenFor('customer')}`,
      },
      body: { name: 'Matrix A', [field]: fixture.ids.stores[1]! },
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each(precedenceCells)('$name', async ({ route, baseline, candidate, principal }) => {
    const candidateRequest = candidate();
    const baselineRequest = baseline();
    const response = await send(candidateRequest);
    expectEquivalent(response, await send(baselineRequest));
    expect(response.status).toBe(200);
    if (route === 'customerMe') {
      expect(response.body.id).toBe(fixture.ids.customers[0]);
    } else if (route === 'staffExample') {
      expect(response.body.storeId).toBe(fixture.ids.stores[0]);
      expect(response.body.role).toBe('OWNER');
      expect(response.body.isPlatformAdmin).toBe(false);
      expect(principal).toBe('staffOwnerA');
    } else {
      expect(response.body.id).toBe(fixture.ids.stores[0]);
      expect(principal).toBe('platformStoreA');
    }
  });

  it.each(keyPrecedenceCells)('$name', async ({ baseline, candidate, customer }) => {
    const response = await send(candidate());
    expectEquivalent(response, await send(baseline()));
    expect(response.status).toBe(200);
    if (customer) expect(response.body.id).toBe(fixture.ids.customers[0]);
    else expect(response.body.slug).toContain('matrix-');
  });

  it.each([
    { name: 'A then B', keys: () => [fixture.keys.own!, fixture.keys.other!] },
    { name: 'B then A', keys: () => [fixture.keys.other!, fixture.keys.own!] },
  ])('rejects duplicate X-Store-Key headers ($name)', async ({ keys }) => {
    const response = await request(app.getHttpServer())
      .get(routes.store)
      .set({ 'X-Store-Key': keys() } as unknown as Record<string, string>);
    expect(response.status).toBe(401);
    expect(response.body.error).toMatchObject({
      code: 'INVALID_STORE_KEY',
      message: 'The store key is not valid.',
    });
  });

  it('uses the platform route storeId path parameter as the declared store target', async () => {
    const path = routes.platformStore.replace(':storeId', fixture.ids.stores[0]!);
    const response = await send({
      method: 'GET',
      path,
      headers: { Authorization: `Bearer ${fixture.tokens.platformStoreA!}` },
    });
    expect(response.status).toBe(200);
    expect(response.body.id).toBe(fixture.ids.stores[0]);
  });

  it.each([
    {
      name: 'query token',
      url: (): RequestSpec => ({
        method: 'GET',
        path: routes.customerMe,
        headers: { 'X-Store-Key': fixture.keys.own! },
        query: { token: tokenFor('customer') },
      }),
      secret: () => tokenFor('customer'),
    },
    {
      name: 'cookie token',
      url: (): RequestSpec => ({
        method: 'GET',
        path: routes.customerMe,
        headers: {
          'X-Store-Key': fixture.keys.own!,
          Cookie: cookie('token', tokenFor('customer')),
        },
      }),
      secret: () => tokenFor('customer'),
    },
    {
      name: 'query store key',
      url: (): RequestSpec => ({
        method: 'GET',
        path: routes.store,
        query: { storeKey: fixture.keys.own! },
      }),
      secret: () => fixture.keys.own!,
    },
  ] as Array<{ name: string; url: () => RequestSpec; secret: () => string }>)(
    'does not log the $name after proving request log capture',
    async ({ url, secret }) => {
      const marker = `query-cookie-log-probe-${randomUUID()}`;
      const start = logChunks.length;
      await request(app.getHttpServer()).get(routes.store).set('X-Request-Id', marker).expect(401);
      const captured = logChunks.slice(start).join('');
      expect(captured).toContain(marker);

      const beforeCredential = logChunks.length;
      const spec = url();
      await send({ ...spec, headers: { ...spec.headers, 'X-Request-Id': randomUUID() } });
      const requestLogs = logChunks.slice(beforeCredential).join('');
      expect(requestLogs).not.toContain(secret());
    },
  );

  async function send(spec: RequestSpec): Promise<Response> {
    let test: Test;
    const server = request(app.getHttpServer());
    if (spec.method === 'GET') test = server.get(spec.path);
    else if (spec.method === 'POST') test = server.post(spec.path);
    else test = server.patch(spec.path);
    if (spec.query) test = test.query(spec.query);
    for (const [name, value] of Object.entries(spec.headers ?? {})) {
      if (Array.isArray(value))
        test = test.set({ [name]: value } as unknown as Record<string, string>);
      else test = test.set(name, value);
    }
    if (spec.body !== undefined) test = test.send(spec.body);
    return test;
  }

  function expectEquivalent(candidate: Response, baseline: Response): void {
    expect(candidate.status).toBe(baseline.status);
    expect(withoutRequestId(candidate.body)).toEqual(withoutRequestId(baseline.body));
  }

  function withoutRequestId(body: unknown): unknown {
    if (!body || typeof body !== 'object' || !('error' in body)) return body;
    const outer = body as { error?: Record<string, unknown> };
    if (!outer.error) return body;
    const { requestId: _requestId, ...error } = outer.error;
    return { error };
  }
});
