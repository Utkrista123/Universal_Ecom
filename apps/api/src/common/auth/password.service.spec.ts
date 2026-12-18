import { describe, expect, it, vi } from 'vitest';
import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  it('hashes with Argon2id and unique salts', async () => {
    const service = new PasswordService();
    const first = await service.hash('correct horse battery staple');
    const second = await service.hash('correct horse battery staple');
    expect(first.startsWith('$argon2id$')).toBe(true);
    expect(second.startsWith('$argon2id$')).toBe(true);
    expect(first).not.toBe(second);
  });

  it('verifies right and wrong passwords', async () => {
    const service = new PasswordService();
    const hash = await service.hash('correct horse battery staple');
    await expect(service.verify(hash, 'correct horse battery staple')).resolves.toBe(true);
    await expect(service.verify(hash, 'incorrect horse battery staple')).resolves.toBe(false);
  });

  it('returns false for malformed hashes without throwing', async () => {
    await expect(new PasswordService().verify('not-an-argon2-hash', 'any password')).resolves.toBe(
      false,
    );
  });

  it('performs a dummy verification when the account hash is absent', async () => {
    const service = new PasswordService();
    const verify = vi.spyOn(service, 'verify');
    await expect(service.verifyOrDummy(null, 'candidate password')).resolves.toBe(false);
    expect(verify).toHaveBeenCalledOnce();
  });
});
