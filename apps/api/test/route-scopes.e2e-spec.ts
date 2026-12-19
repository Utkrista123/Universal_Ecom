import { Controller, Get, Module } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import {
  assertControllerRoutesHaveScopes,
  listControllerRoutes,
} from '../src/common/tenancy/route-inventory.check.js';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';
import { TestSupportModule } from './support/test-support.module.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from './support/store-fixtures.js';

@Controller('missing-scope')
class MissingScopeController {
  @Get('route')
  unscopedRoute(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [MissingScopeController] })
class MissingScopeModule {}

describe('route scopes', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
    prisma = app.get(PrismaService);
  });

  afterAll(async () => closeTestApp(app));

  it('passes staff scope to authentication and keeps platform scope closed', async () => {
    const stores: TestStoreFixture[] = [];
    try {
      stores.push(await createTestStoreFixture(prisma));
      const store = stores[0];
      if (!store) throw new Error('Expected a test store fixture.');
      const staff = await request(app.getHttpServer())
        .get('/v1/_test/staff-only')
        .set('X-Store-Key', store.key)
        .expect(401);
      expect(staff.body.error.code).toBe('AUTH_REQUIRED');
      for (const path of ['platform-only']) {
        const response = await request(app.getHttpServer())
          .get(`/v1/_test/${path}`)
          .set('X-Store-Key', store.key)
          .expect(401);
        expect(response.body.error.code).toBe('UNAUTHORIZED');
      }
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  });

  it('serves live and ready health routes without a store key', async () => {
    await request(app.getHttpServer()).get('/v1/health/live').expect(200);
    await request(app.getHttpServer()).get('/v1/health/ready').expect(200);
  });

  it('fails initialization and names any controller route without a scope', async () => {
    const testingModule = await Test.createTestingModule({
      imports: [AppModule, MissingScopeModule],
    }).compile();
    const unscopedApp = testingModule.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      bufferLogs: true,
      return503OnClosing: true,
    });
    configureApp(unscopedApp);

    try {
      await expect(unscopedApp.init()).rejects.toThrow(
        /MissingScopeController\.unscopedRoute \(GET \/v1\/missing-scope\/route\)/,
      );
    } finally {
      await unscopedApp.close();
    }
  });

  it('finds no undeclared routes in the real application and test support module', () => {
    const discovery = app.get(DiscoveryService);
    const scanner = app.get(MetadataScanner);
    const reflector = app.get(Reflector);
    const controllers = discovery
      .getControllers()
      .map((wrapper) => wrapper.metatype)
      .filter((controller): controller is Type<unknown> => typeof controller === 'function');
    const routes = listControllerRoutes(controllers, scanner, reflector);

    expect(() => assertControllerRoutesHaveScopes(routes)).not.toThrow();
  });
});
