import { z } from 'zod';

export const CURRENCIES = ['NPR', 'USD', 'INR', 'EUR', 'GBP'] as const;
export const LOCALES = ['en', 'ne'] as const;
export const TIMEZONES = [
  'Asia/Kathmandu',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'America/New_York',
  'America/Los_Angeles',
  'UTC',
] as const;
export const RESERVED_STORE_SLUGS = [
  'www',
  'api',
  'admin',
  'media',
  'platform',
  'static',
  'mail',
  'app',
  'assets',
  'cdn',
  'support',
  'status',
  'help',
  'docs',
  'auth',
  'account',
  'checkout',
  'billing',
  'dashboard',
  'root',
] as const;

const slugSchema = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/)
  .refine((slug) => !RESERVED_STORE_SLUGS.includes(slug as never), 'Reserved store slug.');
export const normalizeDomainHost = (input: string): string => {
  const host = input.trim().toLowerCase();
  if (
    [...host].some((character) => character.charCodeAt(0) > 127) ||
    host.includes('://') ||
    /[/:?#\s]/.test(host) ||
    host.length > 253 ||
    !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
      host,
    )
  )
    throw new Error('Invalid domain host.');
  return host;
};
const domainSchema = z.string().transform((value, context) => {
  try {
    return normalizeDomainHost(value);
  } catch {
    context.addIssue({ code: 'custom', message: 'Invalid domain host.' });
    return z.NEVER;
  }
});
const uuid = z.string().uuid();
const page = z
  .object({
    cursor: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const createStoreSchema = z
  .object({
    slug: slugSchema,
    name: z.string().trim().min(1).max(120),
    currency: z.enum(CURRENCIES),
    timezone: z.enum(TIMEZONES),
    defaultLocale: z.enum(LOCALES),
    domain: domainSchema.optional(),
    keyName: z.string().trim().min(1).max(80),
  })
  .strict();
export const storeListSchema = page;
export const storeIdParamSchema = z.object({ storeId: uuid }).strict();
export const storeStatusSchema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) }).strict();
export const addDomainSchema = z.object({ host: domainSchema }).strict();
export const domainIdParamSchema = z.object({ storeId: uuid, domainId: uuid }).strict();
export const createKeySchema = z.object({ name: z.string().trim().min(1).max(80) }).strict();
export const keyIdParamSchema = z.object({ storeId: uuid, keyId: uuid }).strict();
export const auditListSchema = page
  .extend({
    storeId: uuid.optional(),
    actorUserId: uuid.optional(),
    action: z
      .enum([
        'PLATFORM_STORE_CREATED',
        'PLATFORM_STORE_STATUS_CHANGED',
        'PLATFORM_DOMAIN_ADDED',
        'PLATFORM_DOMAIN_REMOVED',
        'PLATFORM_DOMAIN_PRIMARY_CHANGED',
        'PLATFORM_API_KEY_CREATED',
        'PLATFORM_API_KEY_REVOKED',
        'PLATFORM_ADMIN_STORE_ACCESS',
      ])
      .optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
  })
  .strict()
  .superRefine((query, context) => {
    if (query.from && query.to && new Date(query.from) > new Date(query.to))
      context.addIssue({
        code: 'custom',
        path: ['from'],
        message: 'from must be before or equal to to.',
      });
    if (query.cursor) {
      try {
        const decoded: unknown = JSON.parse(
          Buffer.from(query.cursor, 'base64url').toString('utf8'),
        );
        if (
          !z.object({ createdAt: z.iso.datetime(), id: uuid }).strict().safeParse(decoded).success
        )
          throw new Error();
      } catch {
        context.addIssue({ code: 'custom', path: ['cursor'], message: 'Malformed cursor.' });
      }
    }
  });

export function decodeAuditCursor(
  cursor: string | undefined,
): { createdAt: Date; id: string } | undefined {
  if (!cursor) return undefined;
  const parsed = z
    .object({ createdAt: z.iso.datetime(), id: uuid })
    .strict()
    .parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  return { createdAt: new Date(parsed.createdAt), id: parsed.id };
}
