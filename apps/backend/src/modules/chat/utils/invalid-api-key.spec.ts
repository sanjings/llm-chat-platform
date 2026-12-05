import { isQuotaExhausted } from './quota-exhausted';
import { isInvalidApiKey } from './invalid-api-key';

describe('isInvalidApiKey', () => {
  it('recognizes 401 and explicit key failures, but not quota or bare 403', () => {
    expect(isInvalidApiKey({ message: 'Invalid API key', status: 401 })).toBe(true);
    expect(isInvalidApiKey({ message: '密钥无效', response: { status: 403 } })).toBe(true);
    expect(isInvalidApiKey({ message: 'Unauthorized', status: 401 })).toBe(true);
    expect(isInvalidApiKey({ message: 'Free quota exhausted', status: 403 })).toBe(false);
    expect(isQuotaExhausted({ message: 'Free quota exhausted', status: 403 })).toBe(true);
    expect(isInvalidApiKey({ message: 'Request failed with status code 403', response: { status: 403 } })).toBe(false);
  });
});
