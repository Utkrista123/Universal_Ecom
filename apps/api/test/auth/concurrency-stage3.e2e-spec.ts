import { request as httpRequest } from 'node:http';
import { Client } from 'pg';
import type { NextFunction, Request, Response } from 'express';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { hashRefreshToken } from '../../src/common/auth/refresh-token.js';
import {
  createAuthStoreFixture,
  cleanupAuthStores,
  STRONG_PASSWORD,
  uniqueEmail,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication } from './auth-e2e-setup.js';

const N = 10;
const ROUNDS = 20;
const INVALID_REFRESH = 'INVALID_REFRESH_TOKEN';
const INVALID_ACCESS = 'INVALID_ACCESS_TOKEN';
const PASSWORD = 'Next-Strong-Passphrase-481!';

interface HttpResult {
  status: number;
  body: Record<string, unknown>;
}
let sourceAddress = 2;

function nextAddress(): string {
  const value = sourceAddress++;
  return `127.${(value >>> 16) & 255}.${(value >>> 8) & 255}.${value & 255}`;
}

function send(
  base: AddressInfo,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<HttpResult> {
  const payload = method === 'POST' ? JSON.stringify(body) : '';
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: base.port,
        method,
        path,
        localAddress: nextAddress(),
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode ?? 0,
            body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
          });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

const post = (
  base: AddressInfo,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) => send(base, 'POST', path, body, headers);
const get = (base: AddressInfo, path: string, headers: Record<string, string> = {}) =>
  send(base, 'GET', path, {}, headers);

function errorCode(result: HttpResult): unknown {
  return (result.body.error as { code?: unknown } | undefined)?.code;
}

function dumpRaceEvidence(label: string, rows: unknown, responses: HttpResult[]): void {
  console.error('refresh concurrency invariant failed', {
    label,
    familyRows: rows,
    responses: responses.map((response) => ({
      status: response.status,
      code: errorCode(response) ?? null,
    })),
  });
}

describe('Stage 3 refresh concurrency over real HTTP', () => {
  vi.setConfig({ testTimeout: 180_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let close: (() => Promise<void>) | undefined;
  let store: AuthStoreFixture;
  let base: AddressInfo;
  let monitor: Client;
  let peakConnections = 0;
  let inFlight = 0;
  let peakInFlight = 0;
  let activeBarrier: { entered: number; release: () => void; ready: Promise<void> } | undefined;
  // pg-pool's documented-in-source default is 10 (pg-pool/index.js); PrismaPg uses that pool.
  const poolMax = 10;
  const monitorErrors: unknown[] = [];

  beforeEach(async () => {
    sourceAddress = 2;
    const started = await startAuthTestApplication({
      beforeInit: (testApp) => {
        testApp.use((_request: Request, response: Response, next: NextFunction) => {
          inFlight++;
          peakInFlight = Math.max(peakInFlight, inFlight);
          let completed = false;
          const complete = () => {
            if (completed) return;
            completed = true;
            inFlight--;
          };
          response.once('finish', complete);
          response.once('close', complete);
          const barrier = activeBarrier;
          if (!barrier) {
            next();
            return;
          }
          barrier.entered++;
          if (barrier.entered >= N) barrier.release();
          void barrier.ready.then(next);
        });
      },
    });
    app = started.app;
    prisma = started.prisma;
    close = started.close;
    store = await createAuthStoreFixture(prisma);
    const server = app.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = server.address() as AddressInfo;
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString)
      throw new Error('DATABASE_URL is required for pg_stat_activity monitoring.');
    monitor = new Client({ connectionString });
    await monitor.connect();
  });

  afterEach(async () => {
    try {
      await monitor?.end();
      if (store) await cleanupAuthStores(prisma, [store]);
    } finally {
      await close?.();
      close = undefined;
    }
  });

  async function customer(email = uniqueEmail()) {
    const registered = await post(
      base,
      '/v1/customer/auth/register',
      {
        email,
        password: STRONG_PASSWORD,
        name: 'Concurrency customer',
      },
      { 'X-Store-Key': store.key },
    );
    expect(registered.status).toBe(201);
    return {
      id: (registered.body.customer as { id: string }).id,
      email,
      accessToken: registered.body.accessToken as string,
      refreshToken: registered.body.refreshToken as string,
    };
  }

  async function login(email: string) {
    const result = await post(
      base,
      '/v1/customer/auth/login',
      { email, password: STRONG_PASSWORD },
      { 'X-Store-Key': store.key },
    );
    expect(result.status).toBe(200);
    return {
      accessToken: result.body.accessToken as string,
      refreshToken: result.body.refreshToken as string,
    };
  }

  async function measured<T>(run: () => Promise<T>): Promise<T> {
    peakConnections = 0;
    peakInFlight = 0;
    let releaseBarrier!: () => void;
    const ready = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    activeBarrier = { entered: 0, release: releaseBarrier, ready };
    let sampleInProgress: Promise<void> | undefined;
    const sample = () => {
      if (sampleInProgress) return sampleInProgress;
      sampleInProgress = (async () => {
        try {
          const result = await monitor.query<{ connections: string }>(
            'select count(*)::text as connections from pg_stat_activity where datname = current_database()',
          );
          peakConnections = Math.max(peakConnections, Number(result.rows[0]?.connections ?? 0));
        } catch (error) {
          monitorErrors.push(error);
        } finally {
          sampleInProgress = undefined;
        }
      })();
      return sampleInProgress;
    };
    await sample();
    const timer = setInterval(() => {
      void sample();
    }, 1);
    try {
      const result = await run();
      expect(peakInFlight).toBeGreaterThanOrEqual(N);
      return result;
    } finally {
      activeBarrier = undefined;
      clearInterval(timer);
      await sampleInProgress;
      await sample();
      await sampleInProgress;
    }
  }

  function expectGenericInvalid(result: HttpResult) {
    expect(result.status).toBe(401);
    expect(errorCode(result)).toBe(INVALID_REFRESH);
  }

  it('same-token batches have one winner and keep that winner usable', async () => {
    const peaks: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const principal = await customer();
      const results = await measured(() =>
        Promise.all(
          Array.from({ length: N }, () =>
            post(
              base,
              '/v1/customer/auth/refresh',
              { refreshToken: principal.refreshToken },
              { 'X-Store-Key': store.key },
            ),
          ),
        ),
      );
      peaks.push(peakInFlight);
      const winners = results.filter((result) => result.status === 200);
      if (winners.length !== 1) {
        const rows = await prisma.customerSession.findMany({
          where: { customerId: principal.id },
          select: { familyId: true, createdAt: true, usedAt: true, revokedAt: true },
        });
        dumpRaceEvidence('same token must have exactly one winner', rows, results);
      }
      expect(winners).toHaveLength(1);
      for (const result of results.filter((item) => item.status !== 200))
        expectGenericInvalid(result);
      const winner = winners[0]!;
      const refreshed = await post(
        base,
        '/v1/customer/auth/refresh',
        { refreshToken: winner.body.refreshToken },
        { 'X-Store-Key': store.key },
      );
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.customer).toMatchObject({ id: principal.id });
    }
    console.info(
      `same-token in-flight HTTP peak per round: ${peaks.join(',')}; PostgreSQL connections peak=${peakConnections}; PrismaPg pool max=${poolMax}`,
    );
    expect(monitorErrors).toEqual([]);
  });

  it('different valid tokens all rotate without interference', async () => {
    const peaks: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const principal = await customer();
      const tokens = [
        principal,
        ...(await Promise.all(Array.from({ length: N - 1 }, () => login(principal.email)))),
      ];
      const results = await measured(() =>
        Promise.all(
          tokens.map((token) =>
            post(
              base,
              '/v1/customer/auth/refresh',
              { refreshToken: token.refreshToken },
              { 'X-Store-Key': store.key },
            ),
          ),
        ),
      );
      peaks.push(peakInFlight);
      if (results.some((result) => result.status !== 200)) {
        const rows = await prisma.customerSession.findMany({
          where: { customerId: principal.id },
          select: { familyId: true, createdAt: true, usedAt: true, revokedAt: true },
        });
        dumpRaceEvidence('different tokens must all rotate', rows, results);
      }
      expect(results.map((result) => result.status)).toEqual(Array(N).fill(200));
      for (const result of results)
        expect(result.body.customer).toMatchObject({ id: principal.id });
    }
    console.info(
      `different-token in-flight HTTP peak per round: ${peaks.join(',')}; PostgreSQL connections peak=${peakConnections}; PrismaPg pool max=${poolMax}`,
    );
    expect(monitorErrors).toEqual([]);
  });

  it('logout and refresh leave no active session in the family', async () => {
    const peaks: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const principal = await customer();
      const results = await measured(() =>
        Promise.all([
          ...Array.from({ length: N / 2 }, () =>
            post(
              base,
              '/v1/customer/auth/logout',
              { refreshToken: principal.refreshToken },
              { 'X-Store-Key': store.key },
            ),
          ),
          ...Array.from({ length: N / 2 }, () =>
            post(
              base,
              '/v1/customer/auth/refresh',
              { refreshToken: principal.refreshToken },
              { 'X-Store-Key': store.key },
            ),
          ),
        ]),
      );
      peaks.push(peakInFlight);
      const logouts = results.slice(0, N / 2);
      const refreshes = results.slice(N / 2);
      expect(logouts.map((result) => result.status)).toEqual(Array(N / 2).fill(204));
      for (const refresh of refreshes) if (refresh.status !== 200) expectGenericInvalid(refresh);
      const sessions = await prisma.customerSession.findMany({
        where: { customerId: principal.id },
        select: { familyId: true, createdAt: true, usedAt: true, revokedAt: true },
      });
      const familyIds = [...new Set(sessions.map((session) => session.familyId))];
      if (familyIds.length !== 1 || sessions.some((session) => session.revokedAt === null))
        dumpRaceEvidence(
          'logout and refresh must leave no active family session',
          sessions,
          results,
        );
      expect(familyIds).toHaveLength(1);
      expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
      for (const refresh of refreshes.filter((result) => result.status === 200)) {
        const response = await post(
          base,
          '/v1/customer/auth/refresh',
          { refreshToken: refresh.body.refreshToken },
          { 'X-Store-Key': store.key },
        );
        expectGenericInvalid(response);
        const access = await get(base, '/v1/customer/me', {
          'X-Store-Key': store.key,
          Authorization: `Bearer ${refresh.body.accessToken as string}`,
        });
        expect(access.status).toBe(401);
        expect(errorCode(access)).toBe(INVALID_ACCESS);
      }
    }
    console.info(
      `logout/refresh in-flight HTTP peak per round: ${peaks.join(',')}; PostgreSQL connections peak=${peakConnections}; PrismaPg pool max=${poolMax}`,
    );
    expect(monitorErrors).toEqual([]);
  });

  it('password change and refresh leave no active non-current family', async () => {
    const peaks: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const principal = await customer();
      const others = await Promise.all(Array.from({ length: N - 1 }, () => login(principal.email)));
      const results = await measured(() =>
        Promise.all([
          post(
            base,
            '/v1/customer/auth/change-password',
            { currentPassword: STRONG_PASSWORD, newPassword: PASSWORD },
            {
              'X-Store-Key': store.key,
              Authorization: `Bearer ${principal.accessToken}`,
            },
          ),
          ...others.map((other) =>
            post(
              base,
              '/v1/customer/auth/refresh',
              { refreshToken: other.refreshToken },
              { 'X-Store-Key': store.key },
            ),
          ),
        ]),
      );
      peaks.push(peakInFlight);
      const [changed, ...refreshed] = results;
      expect(changed.status).toBe(204);
      for (const result of refreshed) if (result.status !== 200) expectGenericInvalid(result);
      const sessions = await prisma.customerSession.findMany({
        where: { customerId: principal.id },
        select: { familyId: true, createdAt: true, usedAt: true, revokedAt: true },
      });
      const currentSession = await prisma.customerSession.findUniqueOrThrow({
        where: {
          tokenHash: hashRefreshToken(principal.refreshToken, process.env.REFRESH_TOKEN_PEPPER!),
        },
        select: { familyId: true },
      });
      const current = currentSession;
      if (
        sessions.some(
          (session) => session.familyId !== current.familyId && session.revokedAt === null,
        )
      )
        dumpRaceEvidence(
          'password change and refresh must leave no active non-current family',
          sessions,
          results,
        );
      expect(
        sessions.filter(
          (session) => session.familyId !== current.familyId && session.revokedAt === null,
        ),
      ).toEqual([]);
      for (const result of refreshed.filter((item) => item.status === 200)) {
        const response = await post(
          base,
          '/v1/customer/auth/refresh',
          { refreshToken: result.body.refreshToken },
          { 'X-Store-Key': store.key },
        );
        expectGenericInvalid(response);
        const access = await get(base, '/v1/customer/me', {
          'X-Store-Key': store.key,
          Authorization: `Bearer ${result.body.accessToken as string}`,
        });
        expect(access.status).toBe(401);
        expect(errorCode(access)).toBe(INVALID_ACCESS);
      }
      expect(new Set(sessions.map((session) => session.familyId)).size).toBe(N);
    }
    console.info(
      `password-change/refresh in-flight HTTP peak per round: ${peaks.join(',')}; PostgreSQL connections peak=${peakConnections}; PrismaPg pool max=${poolMax}`,
    );
    expect(monitorErrors).toEqual([]);
  });
});
