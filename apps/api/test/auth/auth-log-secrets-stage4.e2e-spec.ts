import { Writable } from 'node:stream';
import request from 'supertest';
import type { DestinationStream } from 'pino';
import type { NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { PasswordService } from '../../src/common/auth/password.service.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  uniqueEmail,
  uniqueMarker,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { TestSupportModule } from '../support/test-support.module.js';
import { startAuthTestApplication, type AuthTestApplication } from './auth-e2e-setup.js';

interface CapturedLog {
  msg?: string;
  req?: { id?: string; url?: string; headers?: Record<string, unknown> };
  res?: { headers?: Record<string, unknown>; statusCode?: number };
  err?: { name?: string; message?: string; stack?: string };
}

function requestId(log: CapturedLog): string | undefined {
  return log.req?.id;
}

describe('Stage 4 auth log secret redaction over HTTP', () => {
  vi.setConfig({ testTimeout: 20_000 });
  let running: AuthTestApplication | undefined;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let passwords: PasswordService;
  const lines: string[] = [];
  const oldLogLevel = process.env.LOG_LEVEL;

  beforeAll(async () => {
    process.env.LOG_LEVEL = 'info';
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    }) as DestinationStream;
    running = await startAuthTestApplication({
      imports: [TestSupportModule],
      loggerDestination: destination,
      beforeInit: (testApp) => {
        testApp.use((_request: Request, response: Response, next: NextFunction) => {
          response.setHeader('Set-Cookie', 'stage4-response-cookie-secret=never-log-this');
          next();
        });
      },
    });
    app = running.app;
    prisma = running.prisma;
    passwords = app.get(PasswordService);
  });

  afterAll(async () => {
    await running?.close();
    if (oldLogLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = oldLogLevel;
  });

  it('captures logs, redacts request and response secrets, and records the actual path', async () => {
    const stores: AuthStoreFixture[] = [];
    let staffUserId: string | undefined;
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const email = uniqueEmail();
      const initialPassword = `Stage4-Initial-${uniqueMarker()}-Aa9!`;
      const replacementPassword = `Stage4-Replacement-${uniqueMarker()}-Bb8!`;
      const wrongPassword = `Stage4-Wrong-${uniqueMarker()}-Cc7!`;
      const staffPassword = `Stage4-Staff-${uniqueMarker()}-Dd6!`;
      const cookieSecret = `stage4-cookie-secret-${uniqueMarker()}`;
      const registerId = `stage4-register-${uniqueMarker()}`;
      const loginId = `stage4-login-${uniqueMarker()}`;
      const failedLoginId = `stage4-failed-login-${uniqueMarker()}`;
      const changePasswordErrorId = `stage4-change-password-error-${uniqueMarker()}`;
      const changePasswordId = `stage4-change-password-${uniqueMarker()}`;
      const staffLoginId = `stage4-staff-login-${uniqueMarker()}`;
      const staffFailedLoginId = `stage4-staff-failed-login-${uniqueMarker()}`;
      const customerRefreshId = `stage4-customer-refresh-${uniqueMarker()}`;
      const customerRefreshErrorId = `stage4-customer-refresh-error-${uniqueMarker()}`;
      const customerLogoutId = `stage4-customer-logout-${uniqueMarker()}`;
      const validationErrorId = `stage4-validation-error-${uniqueMarker()}`;
      const exceptionErrorId = `stage4-exception-error-${uniqueMarker()}`;
      const staffRefreshId = `stage4-staff-refresh-${uniqueMarker()}`;
      const staffRefreshErrorId = `stage4-staff-refresh-error-${uniqueMarker()}`;
      const staffLogoutId = `stage4-staff-logout-${uniqueMarker()}`;
      const malformedRefreshToken = `stage4-malformed-refresh-${uniqueMarker()}`;
      const validationSentinel = `stage4-validation-secret-${uniqueMarker()}`;

      const registered = await request(app.getHttpServer())
        .post('/v1/customer/auth/register')
        .set('X-Store-Key', store.key)
        .set('Cookie', `session=${cookieSecret}`)
        .set('X-Request-Id', registerId)
        .send({ email, password: initialPassword, name: 'Stage 4 logger check' })
        .expect(201);
      const accessToken = registered.body.accessToken as string;
      const refreshToken = registered.body.refreshToken as string;
      const authorization = `Bearer ${accessToken}`;

      const staff = await prisma.user.create({
        data: {
          email: `stage4-${uniqueMarker()}@example.test`,
          passwordHash: await passwords.hash(staffPassword),
          name: 'Stage 4 logger staff',
          status: 'ACTIVE',
        },
        select: { id: true, email: true, passwordHash: true },
      });
      staffUserId = staff.id;
      await prisma.membership.create({
        data: { userId: staff.id, storeId: store.id, role: 'OWNER' },
      });

      await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .set('Cookie', `session=${cookieSecret}`)
        .set('X-Request-Id', loginId)
        .send({ email, password: initialPassword })
        .expect(200);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .set('Cookie', `session=${cookieSecret}`)
        .set('X-Request-Id', failedLoginId)
        .send({ email, password: wrongPassword })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/change-password')
        .set('X-Store-Key', store.key)
        .set('Authorization', authorization)
        .set('Cookie', `session=${cookieSecret}`)
        .set('X-Request-Id', changePasswordErrorId)
        .send({ currentPassword: wrongPassword, newPassword: replacementPassword })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/change-password')
        .set('X-Store-Key', store.key)
        .set('Authorization', authorization)
        .set('Cookie', `session=${cookieSecret}`)
        .set('X-Request-Id', changePasswordId)
        .send({ currentPassword: initialPassword, newPassword: replacementPassword })
        .expect(204);
      const staffLogin = await request(app.getHttpServer())
        .post('/v1/staff/auth/login')
        .set('Cookie', `session=${cookieSecret}`)
        .set('X-Request-Id', staffLoginId)
        .send({ email: staff.email, password: staffPassword })
        .expect(200);
      const staffAccessToken = staffLogin.body.accessToken as string;
      const staffRefreshToken = staffLogin.body.refreshToken as string;
      await request(app.getHttpServer())
        .post('/v1/staff/auth/login')
        .set('Cookie', `session=${cookieSecret}`)
        .set('X-Request-Id', staffFailedLoginId)
        .send({ email: staff.email, password: wrongPassword })
        .expect(401);

      const customerRefresh = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', customerRefreshId)
        .send({ refreshToken })
        .expect(200);
      const rotatedCustomerAccessToken = customerRefresh.body.accessToken as string;
      const rotatedCustomerRefreshToken = customerRefresh.body.refreshToken as string;
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', customerRefreshErrorId)
        .send({ refreshToken: malformedRefreshToken })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/logout')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', customerLogoutId)
        .send({ refreshToken: rotatedCustomerRefreshToken })
        .expect(204);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', validationErrorId)
        .send({ email, password: initialPassword, unexpectedSecret: validationSentinel })
        .expect(400);

      const staffRefresh = await request(app.getHttpServer())
        .post('/v1/staff/auth/refresh')
        .set('X-Request-Id', staffRefreshId)
        .send({ refreshToken: staffRefreshToken })
        .expect(200);
      const rotatedStaffAccessToken = staffRefresh.body.accessToken as string;
      const rotatedStaffRefreshToken = staffRefresh.body.refreshToken as string;
      await request(app.getHttpServer())
        .post('/v1/staff/auth/refresh')
        .set('X-Request-Id', staffRefreshErrorId)
        .send({ refreshToken: malformedRefreshToken })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/staff/auth/logout')
        .set('X-Request-Id', staffLogoutId)
        .send({ refreshToken: rotatedStaffRefreshToken })
        .expect(204);
      await request(app.getHttpServer())
        .get('/v1/_test/boom')
        .set('X-Request-Id', exceptionErrorId)
        .expect(500)
        .expect({
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Something went wrong.',
            requestId: exceptionErrorId,
          },
        });

      const allLogs = lines
        .flatMap((chunk) => chunk.split('\n'))
        .filter(Boolean)
        .map((line) => JSON.parse(line) as CapturedLog);
      const completedLogs = allLogs.filter((log) => log.msg === 'request completed');
      const exceptionEndLog = allLogs.find(
        (log) => log.msg === 'request errored' && requestId(log) === exceptionErrorId,
      );
      const requiredIds = [
        registerId,
        loginId,
        failedLoginId,
        changePasswordErrorId,
        changePasswordId,
        staffLoginId,
        staffFailedLoginId,
        customerRefreshId,
        customerRefreshErrorId,
        customerLogoutId,
        validationErrorId,
        staffRefreshId,
        staffRefreshErrorId,
        staffLogoutId,
        exceptionErrorId,
      ];
      const requestLogs = new Map(completedLogs.map((log) => [requestId(log), log] as const));
      for (const id of requiredIds) {
        const hasRequestEndLog =
          requestLogs.has(id) || (id === exceptionErrorId && exceptionEndLog !== undefined);
        expect(hasRequestEndLog, `no request-end log for ${id}`).toBe(true);
      }
      expect(requestLogs.get(failedLoginId)?.res?.statusCode).toBe(401);
      expect(requestLogs.get(changePasswordErrorId)?.res?.statusCode).toBe(401);
      expect(requestLogs.get(staffFailedLoginId)?.res?.statusCode).toBe(401);
      expect(requestLogs.get(customerRefreshErrorId)?.res?.statusCode).toBe(401);
      expect(requestLogs.get(staffRefreshErrorId)?.res?.statusCode).toBe(401);
      expect(requestLogs.get(validationErrorId)?.res?.statusCode).toBe(400);
      const exceptionRequestEndLog = requestLogs.get(exceptionErrorId) ?? exceptionEndLog;
      expect(exceptionRequestEndLog?.res?.statusCode).toBe(500);
      const exceptionLog = allLogs.find((log) => log.msg === 'Unhandled request error');
      expect(exceptionLog).toBeDefined();
      expect(JSON.stringify(exceptionLog)).toContain(exceptionErrorId);
      expect((exceptionLog?.err as { name?: string } | undefined)?.name).toBe('Error');

      const loginLog = requestLogs.get(loginId);
      expect(loginLog?.req?.url).toBe('/v1/customer/auth/login');
      expect(loginLog?.req?.url).not.toBe('/v1/customer/auth/:action');
      const registerHeaders = requestLogs.get(registerId)?.req?.headers ?? {};
      expect(registerHeaders.cookie).toBe('[REDACTED]');
      expect(registerHeaders['x-store-key']).toBe('[REDACTED]');
      expect(requestLogs.get(changePasswordId)?.req?.headers?.authorization).toBe('[REDACTED]');

      const responseHeaders = requestLogs.get(registerId)?.res?.headers ?? {};
      expect(responseHeaders['set-cookie']).toBe('[REDACTED]');

      const databaseCustomer = await prisma.customer.findFirstOrThrow({
        where: { email },
        select: { passwordHash: true },
      });
      const sessionRows = await prisma.customerSession.findMany({
        where: { storeId: store.id },
        select: { tokenHash: true },
      });
      const staffSessionRows = staffUserId
        ? await prisma.staffSession.findMany({
            where: { userId: staffUserId },
            select: { tokenHash: true },
          })
        : [];
      const secretValues = [
        store.key,
        initialPassword,
        replacementPassword,
        wrongPassword,
        staffPassword,
        staff.passwordHash,
        validationSentinel,
        malformedRefreshToken,
        'hunter2',
        'password=secret',
        cookieSecret,
        'stage4-response-cookie-secret=never-log-this',
        accessToken,
        refreshToken,
        staffAccessToken,
        staffRefreshToken,
        rotatedCustomerAccessToken,
        rotatedCustomerRefreshToken,
        rotatedStaffAccessToken,
        rotatedStaffRefreshToken,
        authorization,
        databaseCustomer.passwordHash,
        ...sessionRows.map((row) => row.tokenHash),
        ...staffSessionRows.map((row) => row.tokenHash),
      ];
      const serializedLogs = allLogs.map((log) => JSON.stringify(log));
      expect(
        serializedLogs.some((line) => secretValues.some((secret) => line.includes(secret))),
      ).toBe(false);
    } finally {
      if (staffUserId) {
        await prisma.staffSession.deleteMany({ where: { userId: staffUserId } });
        await prisma.membership.deleteMany({ where: { userId: staffUserId } });
        await prisma.user.deleteMany({ where: { id: staffUserId } });
      }
      await cleanupAuthStores(prisma, stores);
    }
  });
});
