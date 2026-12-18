import { z } from 'zod';

const blockedPasswords = new Set([
  '1234567890',
  '12345678901',
  '123456789012',
  'password123',
  'password1234',
  'password12345',
  'qwerty12345',
  'qwertyuiop1',
  'iloveyou123',
  'letmein1234',
  'admin123456',
  'welcome1234',
  'monkey12345',
  'dragon12345',
  'football1234',
  'baseball1234',
  'sunshine1234',
  'princess1234',
  'trustno1234',
  'whatever1234',
  'freedom12345',
  'master12345',
  'hello123456',
  'charlie1234',
  'shadow12345',
  'michael1234',
  'jennifer123',
  'computer123',
  'internet123',
  'starwars1234',
  'superman123',
  'pokemon1234',
  'changeme123',
  'passw0rd123',
  'abc123456789',
  '1q2w3e4r5t6y',
  'qazwsxedc123',
  'asdfghjkl123',
  'zaq12wsx34ed',
  'lovely123456',
  'hottie123456',
  'loveme123456',
  'batman12345',
  'access123456',
  'flower123456',
  'secret123456',
  'killer123456',
  'nicole123456',
  'summer123456',
]);

export const passwordSchema = z
  .string()
  .min(10)
  .max(128)
  .refine((password) => !password.includes('\0'), 'Password cannot contain a null character.');

export function assertPasswordAllowed(password: string, options: { email?: string } = {}): void {
  passwordSchema.parse(password);
  if (options.email && password.toLocaleLowerCase() === options.email.toLocaleLowerCase()) {
    throw new Error('Password must not equal the email address.');
  }
  // A full breached-password check can be added in a later authentication phase.
  if (blockedPasswords.has(password.toLocaleLowerCase())) {
    throw new Error('Password is not allowed.');
  }
}
