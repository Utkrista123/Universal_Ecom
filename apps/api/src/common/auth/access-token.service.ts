import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { errors, SignJWT, decodeProtectedHeader, jwtVerify } from 'jose';
import { z } from 'zod';
import { AppConfigService } from '../../config/config.service.js';

const issuer = 'universal-ecom-api';
const customerAudience = 'customer';
const staffAudience = 'staff';
const roleSchema = z.enum(['OWNER', 'ADMIN', 'STAFF']);

const customerClaimsSchema = z
  .object({
    iss: z.literal(issuer),
    aud: z.literal(customerAudience),
    sub: z.string().uuid(),
    sid: z.string().uuid(),
    storeId: z.string().uuid(),
    jti: z.string().uuid(),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive(),
  })
  .strict();

const staffClaimsSchema = z
  .object({
    iss: z.literal(issuer),
    aud: z.literal(staffAudience),
    sub: z.string().uuid(),
    sid: z.string().uuid(),
    storeId: z.string().uuid().nullable(),
    role: roleSchema.nullable(),
    platform: z.boolean(),
    jti: z.string().uuid(),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive(),
  })
  .strict()
  // Platform tokens always omit role; non-platform store scope requires storeId and role together.
  .refine(
    (claims) =>
      claims.platform ? claims.role === null : (claims.storeId === null) === (claims.role === null),
    'Staff token scope claims are inconsistent.',
  );

export type AccessTokenReason =
  'EXPIRED' | 'INVALID' | 'WRONG_AUDIENCE' | 'WRONG_ISSUER' | 'MISSING_CLAIM';

export class AccessTokenError extends Error {
  constructor(readonly reason: AccessTokenReason) {
    super(`Access token rejected (${reason}).`);
    this.name = 'AccessTokenError';
  }
}

export interface CustomerAccessClaims {
  customerId: string;
  sessionId: string;
  storeId: string;
}

export interface StaffAccessClaims {
  userId: string;
  sessionId: string;
  storeId: string | null;
  role: 'OWNER' | 'ADMIN' | 'STAFF' | null;
  platform: boolean;
}

export interface SignedAccessToken {
  token: string;
  expiresAt: Date;
}

@Injectable()
export class AccessTokenService {
  constructor(private readonly config: AppConfigService) {}

  signCustomerAccessToken(claims: CustomerAccessClaims): Promise<SignedAccessToken> {
    return this.sign(
      { sub: claims.customerId, sid: claims.sessionId, storeId: claims.storeId },
      customerAudience,
      this.config.settings.JWT_ACCESS_SECRET_CUSTOMER,
    );
  }

  signStaffAccessToken(claims: StaffAccessClaims): Promise<SignedAccessToken> {
    const parsed = staffClaimsSchema.safeParse({
      iss: issuer,
      aud: staffAudience,
      sub: claims.userId,
      sid: claims.sessionId,
      storeId: claims.storeId,
      role: claims.role,
      platform: claims.platform,
      jti: '00000000-0000-4000-8000-000000000000',
      iat: 0,
      exp: 1,
    });
    if (!parsed.success) throw new AccessTokenError('INVALID');
    return this.sign(
      {
        sub: claims.userId,
        sid: claims.sessionId,
        storeId: claims.storeId,
        role: claims.role,
        platform: claims.platform,
      },
      staffAudience,
      this.config.settings.JWT_ACCESS_SECRET_STAFF,
    );
  }

  async verifyCustomerAccessToken(token: string): Promise<z.output<typeof customerClaimsSchema>> {
    const claims = await this.verify(
      token,
      customerAudience,
      this.config.settings.JWT_ACCESS_SECRET_CUSTOMER,
    );
    const parsed = customerClaimsSchema.safeParse(claims);
    if (!parsed.success) throw new AccessTokenError('MISSING_CLAIM');
    return parsed.data;
  }

  async verifyStaffAccessToken(token: string): Promise<z.output<typeof staffClaimsSchema>> {
    const claims = await this.verify(
      token,
      staffAudience,
      this.config.settings.JWT_ACCESS_SECRET_STAFF,
    );
    const parsed = staffClaimsSchema.safeParse(claims);
    if (!parsed.success) throw new AccessTokenError('MISSING_CLAIM');
    return parsed.data;
  }

  private async sign(
    payload: Record<string, unknown>,
    audience: string,
    secret: string,
  ): Promise<SignedAccessToken> {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt(now)
      .setExpirationTime(now + this.config.settings.ACCESS_TOKEN_TTL_MINUTES * 60)
      .setJti(randomUUID())
      .sign(new TextEncoder().encode(secret));
    return {
      token,
      expiresAt: new Date((now + this.config.settings.ACCESS_TOKEN_TTL_MINUTES * 60) * 1000),
    };
  }

  private async verify(
    token: string,
    audience: string,
    secret: string,
  ): Promise<Record<string, unknown>> {
    try {
      const header = decodeProtectedHeader(token);
      if (header.alg !== 'HS256' || header.typ !== 'JWT') throw new AccessTokenError('INVALID');
      const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
        algorithms: ['HS256'],
        issuer,
        audience,
        clockTolerance: 5,
        requiredClaims: ['iss', 'aud', 'sub', 'sid', 'storeId', 'jti', 'iat', 'exp'],
      });
      return payload;
    } catch (error) {
      if (error instanceof AccessTokenError) throw error;
      if (error instanceof errors.JWTExpired) throw new AccessTokenError('EXPIRED');
      if (error instanceof errors.JWTClaimValidationFailed) {
        const claim = error.claim;
        if (claim === 'aud') throw new AccessTokenError('WRONG_AUDIENCE');
        if (claim === 'iss') throw new AccessTokenError('WRONG_ISSUER');
        if (claim === 'sub' || claim === 'sid' || claim === 'storeId' || claim === 'jti') {
          throw new AccessTokenError('MISSING_CLAIM');
        }
      }
      throw new AccessTokenError('INVALID');
    }
  }
}
