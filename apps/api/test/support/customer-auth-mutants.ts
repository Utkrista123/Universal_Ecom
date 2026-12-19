import { UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TestingModule } from '@nestjs/testing';
import type { Request } from 'express';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { parseBearerHeader } from '../../src/common/auth/bearer.js';
import { CUSTOMER_AUTH_METADATA } from '../../src/common/tenancy/route-scope.decorators.js';
import { TenantContextService } from '../../src/common/tenancy/tenant-context.js';
import { TenantDbService } from '../../src/infra/database/tenant-db.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';

export type CustomerAuthMutation = 'skipStoreClaim' | 'skipRevokedSession' | 'trustCustomerHeader';

class BrokenCustomerAuthGuard implements CanActivate {
  constructor(
    private readonly mutation: CustomerAuthMutation,
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly tenantDb: TenantDbService,
    private readonly prisma: PrismaService,
    private readonly context: TenantContextService,
  ) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    if (
      !this.reflector.getAllAndOverride<boolean>(CUSTOMER_AUTH_METADATA, [
        execution.getHandler(),
        execution.getClass(),
      ])
    )
      return true;

    const request = execution.switchToHttp().getRequest<Request>();
    const parsed = parseBearerHeader(request.headers.authorization);
    if (parsed.kind !== 'token') throw this.invalidToken();
    let claims;
    try {
      claims = await this.tokens.verifyCustomerAccessToken(parsed.token);
    } catch {
      throw this.invalidToken();
    }

    const store = this.context.requireStore();
    if (this.mutation !== 'skipStoreClaim' && claims.storeId !== store.id) {
      throw this.invalidToken();
    }
    const session =
      this.mutation === 'skipStoreClaim'
        ? await this.prisma.customerSession.findUnique({ where: { id: claims.sid } })
        : await this.tenantDb.db.customerSession.findUnique({ where: { id: claims.sid } });
    if (!session || session.customerId !== claims.sub) throw this.invalidToken();
    if (this.mutation !== 'skipRevokedSession' && session.revokedAt !== null) {
      throw this.invalidToken();
    }
    const customer =
      this.mutation === 'skipStoreClaim'
        ? await this.prisma.customer.findUnique({ where: { id: claims.sub } })
        : await this.tenantDb.db.customer.findUnique({ where: { id: claims.sub } });
    if (!customer || customer.status !== 'ACTIVE') throw this.invalidToken();

    const requestedCustomerId = request.headers['x-customer-id'];
    this.context.setCustomer({
      customerId:
        this.mutation === 'trustCustomerHeader' && typeof requestedCustomerId === 'string'
          ? requestedCustomerId
          : customer.id,
      sessionId: session.id,
      familyId: session.familyId,
    });
    return true;
  }

  private invalidToken(): UnauthorizedException {
    return new UnauthorizedException('The access token is not valid.', {
      errorCode: 'INVALID_ACCESS_TOKEN',
    });
  }
}

export function replaceCustomerAuthGuard(
  guards: CanActivate[],
  module: TestingModule,
  mutation: CustomerAuthMutation,
): CanActivate[] {
  const index = guards.findIndex((guard) => guard.constructor.name === 'CustomerAuthGuard');
  if (index < 0) throw new Error('Nest did not register CustomerAuthGuard in APP_GUARD providers.');
  const replacement = new BrokenCustomerAuthGuard(
    mutation,
    module.get(Reflector),
    module.get(AccessTokenService),
    module.get(TenantDbService),
    module.get(PrismaService),
    module.get(TenantContextService),
  );
  return guards.map((guard, currentIndex) => (currentIndex === index ? replacement : guard));
}
