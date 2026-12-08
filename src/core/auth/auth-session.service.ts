/**
 * Sessão autenticada do aplicativo (Firebase Auth via API REST).
 *
 * O que fica guardado e onde:
 * - Refresh token e dados básicos do usuário: cofre do aparelho (Keychain / Keystore).
 * - ID Token (validade de 1 hora): somente em memória, descartado quando o app bloqueia.
 * - Senha: nunca é guardada.
 *
 * O ID Token é o que o BFF exige em `Authorization: Bearer ...`. Toda chamada ao
 * servidor pede o token a este serviço, que renova quando falta menos de um minuto.
 */

import { type Either, left, right } from '../either/either';
import {
  type Failure,
  NetworkFailure,
  ValidationFailure,
} from '../errors/failures';
import type { ISecureKeyValueStore } from '../security/secure-storage.service';

export interface AuthSession {
  readonly uid: string;
  readonly email: string;
  readonly displayName: string;
}

interface StoredSession extends AuthSession {
  readonly refreshToken: string;
}

const SESSION_STORAGE_KEY = 'nexo.auth.session.v1';
const IDENTITY_URL = 'https://identitytoolkit.googleapis.com/v1';
const SECURE_TOKEN_URL = 'https://securetoken.googleapis.com/v1/token';
const RENEW_MARGIN_MS = 60_000;

/** Erros de renovação que significam sessão encerrada no servidor. */
const SESSION_REVOKED_ERRORS: readonly string[] = [
  'TOKEN_EXPIRED',
  'USER_DISABLED',
  'USER_NOT_FOUND',
  'INVALID_REFRESH_TOKEN',
  'CREDENTIAL_TOO_OLD_LOGIN_AGAIN',
];

type FetchLike = (
  input: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === 'string' ? value : '';
}

function readFirebaseErrorCode(body: unknown): string {
  if (isRecord(body) && isRecord(body.error)) {
    // O Firebase devolve, por exemplo, "TOO_MANY_ATTEMPTS_TRY_LATER : detalhes".
    return readString(body.error, 'message').split(':')[0]?.trim() ?? '';
  }
  return '';
}

function translateSignInError(code: string): string {
  switch (code) {
    case 'INVALID_LOGIN_CREDENTIALS':
    case 'INVALID_PASSWORD':
    case 'EMAIL_NOT_FOUND':
      return 'E-mail ou senha incorretos.';
    case 'USER_DISABLED':
      return 'Esta conta está bloqueada. Fale com o suporte.';
    case 'TOO_MANY_ATTEMPTS_TRY_LATER':
      return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
    case 'INVALID_EMAIL':
      return 'Formato de e-mail inválido.';
    default:
      return 'Não foi possível entrar agora. Tente novamente.';
  }
}

function fallbackName(email: string): string {
  return email.split('@')[0] || 'Cliente Nexo';
}

export class AuthSessionService {
  private _session: StoredSession | null = null;
  private _idToken: string | null = null;
  private _idTokenExpiresAtMs = 0;
  private _refreshInFlight: Promise<string | null> | null = null;

  public constructor(
    private readonly _store: ISecureKeyValueStore,
    private readonly _apiKey: string,
    private readonly _fetch: FetchLike = fetch as unknown as FetchLike,
    private readonly _now: () => number = Date.now,
  ) {}

  public get isConfigured(): boolean {
    return this._apiKey.trim().length > 0;
  }

  public get currentSession(): AuthSession | null {
    if (!this._session) return null;
    const { uid, email, displayName } = this._session;
    return { uid, email, displayName };
  }

  /** Recupera a sessão guardada no cofre do aparelho, se houver. */
  public async restore(): Promise<AuthSession | null> {
    const raw = await this._store.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        isRecord(parsed) &&
        readString(parsed, 'uid') &&
        readString(parsed, 'refreshToken')
      ) {
        this._session = {
          uid: readString(parsed, 'uid'),
          email: readString(parsed, 'email'),
          displayName: readString(parsed, 'displayName'),
          refreshToken: readString(parsed, 'refreshToken'),
        };
        return this.currentSession;
      }
    } catch {
      // Conteúdo corrompido: trata como sem sessão.
    }
    await this._store.removeItem(SESSION_STORAGE_KEY);
    return null;
  }

  public async signIn(
    email: string,
    password: string,
  ): Promise<Either<Failure, AuthSession>> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      return left(new ValidationFailure('Informe e-mail e senha.', 'email'));
    }
    if (!this.isConfigured) {
      return left(
        new NetworkFailure('Aplicativo sem configuração de autenticação.'),
      );
    }

    let body: unknown;
    let ok = false;
    try {
      const res = await this._fetch(
        `${IDENTITY_URL}/accounts:signInWithPassword?key=${encodeURIComponent(this._apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password,
            returnSecureToken: true,
          }),
        },
      );
      ok = res.ok;
      body = await res.json();
    } catch {
      return left(new NetworkFailure('Sem conexão para autenticar.'));
    }

    if (!ok || !isRecord(body)) {
      return left(new NetworkFailure(translateSignInError(readFirebaseErrorCode(body))));
    }

    const uid = readString(body, 'localId');
    const idToken = readString(body, 'idToken');
    const refreshToken = readString(body, 'refreshToken');
    if (!uid || !idToken || !refreshToken) {
      return left(new NetworkFailure('Resposta de autenticação incompleta.'));
    }

    const session: StoredSession = {
      uid,
      email: readString(body, 'email') || cleanEmail,
      displayName: readString(body, 'displayName') || fallbackName(cleanEmail),
      refreshToken,
    };

    try {
      await this._store.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      return left(
        new NetworkFailure('Não foi possível guardar a sessão com segurança neste aparelho.'),
      );
    }

    this._session = session;
    this._setIdToken(idToken, readString(body, 'expiresIn'));
    return right({ uid: session.uid, email: session.email, displayName: session.displayName });
  }

  /**
   * ID Token válido para chamar o BFF, renovado quando necessário.
   * Devolve `null` quando não há sessão ou quando ela foi revogada.
   */
  public async getIdToken(): Promise<string | null> {
    if (!this._session) return null;
    if (this._idToken && this._now() < this._idTokenExpiresAtMs - RENEW_MARGIN_MS) {
      return this._idToken;
    }
    // Chamadas simultâneas compartilham a mesma renovação.
    if (!this._refreshInFlight) {
      this._refreshInFlight = this._refreshIdToken().finally(() => {
        this._refreshInFlight = null;
      });
    }
    return this._refreshInFlight;
  }

  /** Descarta o ID Token da memória. Chamado quando o aplicativo bloqueia. */
  /** Token recém-emitido (renova agora). A exclusão de conta exige token recente. */
  public async getFreshIdToken(): Promise<string | null> {
    this.forgetIdToken();
    return this.getIdToken();
  }

  public forgetIdToken(): void {
    this._idToken = null;
    this._idTokenExpiresAtMs = 0;
  }

  public async sendPasswordReset(email: string): Promise<Either<Failure, true>> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes('@')) {
      return left(new ValidationFailure('Informe o e-mail da conta.', 'email'));
    }
    try {
      const res = await this._fetch(
        `${IDENTITY_URL}/accounts:sendOobCode?key=${encodeURIComponent(this._apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: cleanEmail }),
        },
      );
      const body: unknown = await res.json().catch(() => null);
      const code = readFirebaseErrorCode(body);
      // Conta inexistente recebe a mesma resposta, para não revelar quem é cliente.
      if (res.ok || code === 'EMAIL_NOT_FOUND') {
        return right(true);
      }
      return left(new NetworkFailure(translateSignInError(code)));
    } catch {
      return left(new NetworkFailure('Sem conexão para enviar o e-mail.'));
    }
  }

  public async signOut(): Promise<void> {
    this._session = null;
    this.forgetIdToken();
    await this._store.removeItem(SESSION_STORAGE_KEY);
  }

  private _setIdToken(idToken: string, expiresInSeconds: string): void {
    const seconds = Number(expiresInSeconds);
    this._idToken = idToken;
    this._idTokenExpiresAtMs =
      this._now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000;
  }

  private async _refreshIdToken(): Promise<string | null> {
    const session = this._session;
    if (!session) return null;

    try {
      const res = await this._fetch(
        `${SECURE_TOKEN_URL}?key=${encodeURIComponent(this._apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(session.refreshToken)}`,
        },
      );
      const body: unknown = await res.json().catch(() => null);

      if (!res.ok || !isRecord(body)) {
        if (SESSION_REVOKED_ERRORS.includes(readFirebaseErrorCode(body))) {
          await this.signOut();
        }
        return null;
      }

      const idToken = readString(body, 'id_token');
      if (!idToken) return null;

      const rotated = readString(body, 'refresh_token');
      if (rotated && rotated !== session.refreshToken) {
        const updated: StoredSession = { ...session, refreshToken: rotated };
        this._session = updated;
        await this._store.setItem(SESSION_STORAGE_KEY, JSON.stringify(updated));
      }

      this._setIdToken(idToken, readString(body, 'expires_in'));
      return idToken;
    } catch {
      // Falha de rede: mantém a sessão, só não há token agora.
      return null;
    }
  }
}
