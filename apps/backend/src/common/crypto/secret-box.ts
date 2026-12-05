import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const PREFIX = 'enc:v1:';
const SALT = 'llm-chat-user-provider-key';

/** 优先用 USER_API_KEY_SECRET，否则复用已有 JWT_SECRET，避免再引入必配环境变量。 */
const secretSource = (): string =>
  process.env.USER_API_KEY_SECRET?.trim() || process.env.JWT_SECRET?.trim() || 'dev_jwt_secret';

const keyBuffer = (): Buffer => scryptSync(secretSource(), SALT, 32);

/** 把用户 API Key 加密后入库；密文不以明文出现。 */
export const encryptSecret = (plain: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBuffer(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
};

/** 读取入库密文。无法解密时抛错，调用方不要回退到平台密钥。 */
export const decryptSecret = (stored: string): string => {
  if (!stored.startsWith(PREFIX)) {
    throw new Error('stored secret is not in the expected envelope');
  }
  const parts = stored.slice(PREFIX.length).split('.');
  if (parts.length !== 3) {
    throw new Error('stored secret is malformed');
  }
  const [ivText, tagText, dataText] = parts;
  const decipher = createDecipheriv('aes-256-gcm', keyBuffer(), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64url')), decipher.final()]).toString('utf8');
};

export const isEncryptedSecret = (stored: string): boolean => stored.startsWith(PREFIX);
