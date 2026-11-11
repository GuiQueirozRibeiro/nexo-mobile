import { describe, expect, it } from 'vitest';
import { AuthSessionService, type ISecureKeyValueStore } from '../index';

class MemoryStore implements ISecureKeyValueStore {
  public readonly data = new Map<string, string>();
  public async getItem(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }
  public async setItem(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
  public async removeItem(key: string): Promise<void> {
    this.data.delete(key);
  }
}

interface FakeCall {
  readonly url: string;
  readonly body: string;
}

function fakeFetch(
  responder: (url: string, body: string) => { status: number; json: unknown },
) {
  const calls: FakeCall[] = [];
  const fetchLike = async (
    url: string,
    init?: { readonly body?: string },
  ): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> => {
    const body = init?.body ?? '';
    calls.push({ url, body });
    const { status, json } = responder(url, body);
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  return { fetchLike, calls };
}

const SIGN_IN_OK = {
  localId: 'uid-1',
  email: 'cliente@exemplo.com',
  displayName: 'Cliente Teste',
  idToken: 'id-token-1',
  refreshToken: 'refresh-1',
  expiresIn: '3600',
};

describe('AuthSessionService', () => {
  it('entra com senha correta e guarda só o refresh token, nunca a senha', async () => {
    const store = new MemoryStore();
    const { fetchLike, calls } = fakeFetch(() => ({ status: 200, json: SIGN_IN_OK }));
    const service = new AuthSessionService(store, 'api-key', fetchLike, () => 1_000);

    const result = await service.signIn(' Cliente@Exemplo.com ', 'senha-correta');
    expect(result.isRight()).toBe(true);
    expect(service.currentSession?.uid).toBe('uid-1');
    expect(calls[0]?.url).toContain('accounts:signInWithPassword');
    expect(JSON.parse(calls[0]?.body ?? '{}').email).toBe('cliente@exemplo.com');

    const stored = [...store.data.values()].join('');
    expect(stored).toContain('refresh-1');
    expect(stored).not.toContain('senha-correta');
    expect(stored).not.toContain('id-token-1');

    expect(await service.getIdToken()).toBe('id-token-1');
    expect(calls).toHaveLength(1);
  });

  it('recusa senha errada e não cria sessão', async () => {
    const store = new MemoryStore();
    const { fetchLike } = fakeFetch(() => ({
      status: 400,
      json: { error: { message: 'INVALID_LOGIN_CREDENTIALS' } },
    }));
    const service = new AuthSessionService(store, 'api-key', fetchLike);

    const result = await service.signIn('cliente@exemplo.com', 'qualquer');
    expect(result.isLeft()).toBe(true);
    if (result.isLeft()) expect(result.value.message).toBe('E-mail ou senha incorretos.');
    expect(service.currentSession).toBeNull();
    expect(store.data.size).toBe(0);
    expect(await service.getIdToken()).toBeNull();
  });

  it('não chama a rede com campos vazios nem sem chave configurada', async () => {
    const { fetchLike, calls } = fakeFetch(() => ({ status: 200, json: SIGN_IN_OK }));
    const noKey = new AuthSessionService(new MemoryStore(), '', fetchLike);
    expect((await noKey.signIn('a@b.com', 'x')).isLeft()).toBe(true);

    const service = new AuthSessionService(new MemoryStore(), 'api-key', fetchLike);
    expect((await service.signIn('a@b.com', '')).isLeft()).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('renova o ID Token perto do vencimento e guarda o refresh token trocado', async () => {
    const store = new MemoryStore();
    let now = 0;
    const { fetchLike, calls } = fakeFetch((url) =>
      url.includes('securetoken')
        ? {
            status: 200,
            json: { id_token: 'id-token-2', refresh_token: 'refresh-2', expires_in: '3600' },
          }
        : { status: 200, json: SIGN_IN_OK },
    );
    const service = new AuthSessionService(store, 'api-key', fetchLike, () => now);
    await service.signIn('cliente@exemplo.com', 'senha');

    now = 3_590_000; // faltam 10 segundos para vencer
    const [first, second] = await Promise.all([service.getIdToken(), service.getIdToken()]);
    expect(first).toBe('id-token-2');
    expect(second).toBe('id-token-2');
    // Duas chamadas simultâneas, uma só renovação.
    expect(calls.filter((call) => call.url.includes('securetoken'))).toHaveLength(1);
    expect([...store.data.values()].join('')).toContain('refresh-2');
  });

  it('restaura a sessão do cofre e encerra quando o servidor revoga', async () => {
    const store = new MemoryStore();
    const first = fakeFetch(() => ({ status: 200, json: SIGN_IN_OK }));
    await new AuthSessionService(store, 'api-key', first.fetchLike).signIn(
      'cliente@exemplo.com',
      'senha',
    );

    const revoked = fakeFetch(() => ({
      status: 400,
      json: { error: { message: 'TOKEN_EXPIRED' } },
    }));
    const service = new AuthSessionService(store, 'api-key', revoked.fetchLike);
    const restored = await service.restore();
    expect(restored?.email).toBe('cliente@exemplo.com');

    expect(await service.getIdToken()).toBeNull();
    expect(service.currentSession).toBeNull();
    expect(store.data.size).toBe(0);
  });

  it('falha de rede na renovação não derruba a sessão', async () => {
    const store = new MemoryStore();
    const ok = fakeFetch(() => ({ status: 200, json: SIGN_IN_OK }));
    await new AuthSessionService(store, 'api-key', ok.fetchLike).signIn('c@e.com', 'senha');

    const offline = async (): Promise<never> => {
      throw new Error('offline');
    };
    const service = new AuthSessionService(store, 'api-key', offline);
    await service.restore();
    expect(await service.getIdToken()).toBeNull();
    expect(service.currentSession?.uid).toBe('uid-1');
  });

  it('redefinição de senha não revela se o e-mail tem conta', async () => {
    const { fetchLike } = fakeFetch(() => ({
      status: 400,
      json: { error: { message: 'EMAIL_NOT_FOUND' } },
    }));
    const service = new AuthSessionService(new MemoryStore(), 'api-key', fetchLike);
    expect((await service.sendPasswordReset('ninguem@exemplo.com')).isRight()).toBe(true);
    expect((await service.sendPasswordReset('sem-arroba')).isLeft()).toBe(true);
  });
});
