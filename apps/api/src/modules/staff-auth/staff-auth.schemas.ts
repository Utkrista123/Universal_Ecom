import { z } from 'zod';

export const staffLoginSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(320).email(),
  password: z.string().min(1).max(128),
});

export const staffRefreshSchema = z.strictObject({ refreshToken: z.string().min(1).max(512) });
// Logout accepts any token string and treats malformed values as a successful no-op.
export const staffLogoutSchema = z.strictObject({ refreshToken: z.string() });
export const staffSwitchStoreSchema = z.strictObject({ storeId: z.string().uuid() });
