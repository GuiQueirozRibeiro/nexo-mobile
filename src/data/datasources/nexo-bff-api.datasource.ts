/**
 * NexoBffApiDataSource: cliente do aplicativo para o BFF (`https://nexo.eximiatech.com.br`).
 *
 * - Nenhuma chave de Asaas, Pluggy ou Gemini existe no aplicativo: tudo passa pelas
 *   rotas `/api/*` do servidor.
 * - Toda chamada leva o ID Token do usuário. Sem sessão, a chamada nem é feita.
 * - Nenhum método devolve valor presumido: erro do servidor vira `Left` com a
 *   mensagem real.
 */

import {
  type Either,
  type Failure,
  NetworkFailure,
  hasNumberField,
  hasStringField,
  isPlainRecord,
  left,
  right,
} from '@/core';
import type { PixKeyType } from '@/domain';

export type IdTokenProvider = () => Promise<string | null>;

export interface MobileAccount {
  readonly id: string;
  readonly nickname: string;
  readonly institutionName: string;
  readonly balance: number;
  readonly coordinates: string;
  readonly consentStatus: string;
  readonly lastSyncIso: string;
  readonly colorAccentHex: string;
}

export interface MobileOverviewTransaction {
  readonly id: string;
  readonly title: string;
  readonly merchantName: string;
  readonly amount: number;
  readonly type: 'INCOME' | 'EXPENSE' | 'PIX_TRANSFER';
  readonly category: string;
  readonly categoryLabel: string;
  readonly institution: string;
  readonly dateIso: string;
}

export interface MobileOverview {
  readonly accounts: readonly MobileAccount[];
  readonly transactions: readonly MobileOverviewTransaction[];
  readonly updatedAtIso: string | null;
}

export interface MobileTransferLimits {
  readonly perTransferBrl: number;
  readonly dailyBrl: number;
  /** `null` quando o servidor não conseguiu ler o total do dia. */
  readonly spentTodayBrl: number | null;
}

export interface MobilePixQrResponse {
  readonly id: string;
  readonly copyPasteCode: string;
  readonly qrCodeDataUrl: string;
}

export interface MobilePixTransferResponse {
  readonly transferId: string;
  readonly status: string;
  readonly endToEndId: string | null;
  readonly receiptUrl: string | null;
}

const SESSION_REQUIRED = 'Sessão encerrada. Entre novamente.';

function str(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === 'string' ? value : '';
}

function num(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function parseTransactionType(raw: string): MobileOverviewTransaction['type'] {
  return raw === 'INCOME' || raw === 'PIX_TRANSFER' ? raw : 'EXPENSE';
}

export class NexoBffApiDataSource {
  private readonly _baseUrl: string;

  public constructor(
    private readonly _getIdToken: IdTokenProvider,
    baseUrl?: string,
  ) {
    const envUrl =
      typeof process !== 'undefined'
        ? process.env.EXPO_PUBLIC_NEXO_API_URL?.trim()
        : undefined;
    this._baseUrl = (
      baseUrl ??
      envUrl ??
      'https://nexo.eximiatech.com.br'
    ).replace(/\/+$/, '');
  }

  public get baseUrl(): string {
    return this._baseUrl;
  }

  /** Cabeçalhos autenticados, ou `null` quando não há sessão válida. */
  public async buildAuthHeaders(): Promise<Record<string, string> | null> {
    const token = await this._getIdToken();
    if (!token) return null;
    return {
      'Content-Type': 'application/json',
      'x-nexo-client-platform': 'react-native-expo',
      Authorization: `Bearer ${token}`,
    };
  }

  private async _request(
    path: string,
    init: { readonly method: 'GET' | 'POST'; readonly body?: Record<string, unknown> },
  ): Promise<Either<Failure, Record<string, unknown>>> {
    const headers = await this.buildAuthHeaders();
    if (!headers) {
      return left(new NetworkFailure(SESSION_REQUIRED));
    }

    let res: Response;
    try {
      res = await fetch(`${this._baseUrl}${path}`, {
        method: init.method,
        headers,
        body: init.body ? JSON.stringify(init.body) : undefined,
      });
    } catch {
      return left(new NetworkFailure('Sem conexão com o servidor.'));
    }

    const raw: unknown = await res.json().catch(() => null);
    if (!res.ok || !isPlainRecord(raw)) {
      const message =
        isPlainRecord(raw) && hasStringField(raw, 'error')
          ? raw.error
          : isPlainRecord(raw) && hasStringField(raw, 'message')
            ? raw.message
            : `O servidor respondeu com HTTP ${res.status}.`;
      return left(new NetworkFailure(message));
    }
    return right(raw);
  }

  private _pix(
    body: Record<string, unknown>,
  ): Promise<Either<Failure, Record<string, unknown>>> {
    return this._request('/api/asaas/pix', { method: 'POST', body });
  }

  /** Contas conectadas e lançamentos reais do usuário. */
  public async fetchOverview(): Promise<Either<Failure, MobileOverview>> {
    const result = await this._request('/api/v1/mobile/overview', { method: 'GET' });
    if (result.isLeft()) return left(result.value);
    const raw = result.value;

    const accounts: MobileAccount[] = [];
    for (const item of Array.isArray(raw.accounts) ? raw.accounts : []) {
      if (!isPlainRecord(item) || !hasStringField(item, 'id')) continue;
      accounts.push({
        id: item.id,
        nickname: str(item, 'nickname'),
        institutionName: str(item, 'institutionName'),
        balance: num(item, 'balance'),
        coordinates: str(item, 'coordinates'),
        consentStatus: str(item, 'consentStatus'),
        lastSyncIso: str(item, 'lastSyncIso'),
        colorAccentHex: str(item, 'colorAccentHex') || '#ff5500',
      });
    }

    const transactions: MobileOverviewTransaction[] = [];
    for (const item of Array.isArray(raw.transactions) ? raw.transactions : []) {
      if (!isPlainRecord(item) || !hasStringField(item, 'id')) continue;
      transactions.push({
        id: item.id,
        title: str(item, 'title'),
        merchantName: str(item, 'merchantName'),
        amount: num(item, 'amount'),
        type: parseTransactionType(str(item, 'type')),
        category: str(item, 'category'),
        categoryLabel: str(item, 'categoryLabel'),
        institution: str(item, 'institution'),
        dateIso: str(item, 'dateIso'),
      });
    }

    return right({
      accounts,
      transactions,
      updatedAtIso: hasStringField(raw, 'updatedAtIso') ? raw.updatedAtIso : null,
    });
  }

  /** Saldo da conta Asaas. Falha explícita quando o servidor não informa o saldo. */
  public async fetchAsaasBalance(): Promise<Either<Failure, number>> {
    const result = await this._pix({ action: 'GET_BALANCE' });
    if (result.isLeft()) return left(result.value);
    return hasNumberField(result.value, 'balance')
      ? right(result.value.balance)
      : left(new NetworkFailure('O servidor não informou o saldo.'));
  }

  /** Limites de transferência válidos agora, decididos pelo servidor. */
  public async fetchTransferLimits(): Promise<Either<Failure, MobileTransferLimits>> {
    const result = await this._pix({ action: 'GET_LIMITS' });
    if (result.isLeft()) return left(result.value);
    const raw = result.value;
    if (!hasNumberField(raw, 'perTransferBrl') || !hasNumberField(raw, 'dailyBrl')) {
      return left(new NetworkFailure('O servidor não informou os limites.'));
    }
    return right({
      perTransferBrl: raw.perTransferBrl,
      dailyBrl: raw.dailyBrl,
      spentTodayBrl: hasNumberField(raw, 'spentTodayBrl') ? raw.spentTodayBrl : null,
    });
  }

  public async createPixQrCharge(params: {
    readonly amount: number;
    readonly description: string;
  }): Promise<Either<Failure, MobilePixQrResponse>> {
    const result = await this._pix({
      action: 'CREATE_QR_CODE',
      amount: params.amount,
      description: params.description,
    });
    if (result.isLeft()) return left(result.value);
    const raw = result.value;
    if (!hasStringField(raw, 'copyPasteCode')) {
      return left(new NetworkFailure('O servidor não devolveu o código PIX.'));
    }
    return right({
      id: str(raw, 'id'),
      copyPasteCode: raw.copyPasteCode,
      qrCodeDataUrl: str(raw, 'qrCodeDataUrl'),
    });
  }

  public async executePixTransfer(params: {
    readonly amount: number;
    readonly pixKey: string;
    readonly pixKeyType: PixKeyType;
    readonly description: string;
    /**
     * Identificador único do pedido, criado uma vez por transferência. Se o mesmo
     * pedido chegar duas vezes (toque duplo, reenvio), o servidor recusa o segundo.
     */
    readonly idempotencyKey: string;
  }): Promise<Either<Failure, MobilePixTransferResponse>> {
    const result = await this._pix({
      action: 'CREATE_TRANSFER',
      idempotencyKey: params.idempotencyKey,
      amount: params.amount,
      pixKey: params.pixKey,
      pixKeyType: params.pixKeyType,
      description: params.description,
    });
    if (result.isLeft()) return left(result.value);
    const raw = result.value;
    if (!hasStringField(raw, 'transferId')) {
      return left(new NetworkFailure('O servidor não confirmou a transferência.'));
    }
    return right({
      transferId: raw.transferId,
      status: str(raw, 'status') || 'PENDING',
      endToEndId: hasStringField(raw, 'endToEndId') ? raw.endToEndId : null,
      receiptUrl: hasStringField(raw, 'receiptUrl') ? raw.receiptUrl : null,
    });
  }
}
