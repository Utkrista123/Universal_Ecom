import { z } from 'zod';
import { assertPasswordAllowed, passwordSchema } from '../../common/auth/password-policy.js';
import { isWellFormedRefreshToken } from '../../common/auth/refresh-token.js';

export const emailSchema = z.string().trim().toLowerCase().max(254).email();
export const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) =>
    [...value].every((character) => {
      const code = character.codePointAt(0) ?? 0;
      return !(code <= 0x1f || (code >= 0x7f && code <= 0x9f));
    }),
  );
export const phoneSchema = z
  .string()
  .trim()
  .min(7)
  .max(20)
  .regex(/^[0-9+()\- ]+$/);
export const refreshTokenSchema = z.string().refine(isWellFormedRefreshToken);

export const registrationSchema = z
  .strictObject({
    email: emailSchema,
    password: passwordSchema,
    name: nameSchema,
    phone: phoneSchema.optional(),
  })
  .superRefine((value, context) => {
    try {
      assertPasswordAllowed(value.password, { email: value.email });
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['password'], message: (error as Error).message });
    }
  });

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export const refreshSchema = z.strictObject({ refreshToken: refreshTokenSchema });
export const logoutSchema = z.strictObject({ refreshToken: z.string() });
export const changePasswordSchema = z
  .strictObject({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema })
  .superRefine((value, context) => {
    try {
      assertPasswordAllowed(value.newPassword);
    } catch (error) {
      context.addIssue({
        code: 'custom',
        path: ['newPassword'],
        message: (error as Error).message,
      });
    }
  });

export const profilePatchSchema = z
  .strictObject({ name: nameSchema.optional(), phone: phoneSchema.nullable().optional() })
  .refine((value) => value.name !== undefined || value.phone !== undefined);
