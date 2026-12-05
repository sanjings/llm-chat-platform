import { decryptSecret, encryptSecret, isEncryptedSecret } from './secret-box';

describe('secret-box', () => {
  const originalJwt = process.env.JWT_SECRET;
  const originalUser = process.env.USER_API_KEY_SECRET;

  afterEach(() => {
    if (originalJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwt;
    if (originalUser === undefined) delete process.env.USER_API_KEY_SECRET;
    else process.env.USER_API_KEY_SECRET = originalUser;
  });

  it('round-trips a key and never stores plaintext', () => {
    process.env.JWT_SECRET = 'test-jwt-secret';
    delete process.env.USER_API_KEY_SECRET;
    const plain = 'sk-user-secret-value';
    const stored = encryptSecret(plain);
    expect(isEncryptedSecret(stored)).toBe(true);
    expect(stored).not.toContain(plain);
    expect(decryptSecret(stored)).toBe(plain);
  });

  it('rejects a malformed envelope instead of returning plaintext', () => {
    expect(() => decryptSecret('sk-not-encrypted')).toThrow(/envelope/);
  });
});
