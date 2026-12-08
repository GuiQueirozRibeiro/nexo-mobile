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

export interface MobileCreditCard {
  readonly id: string;
  readonly cardName: string;
  readonly institution: string;
  readonly lastFourDigits: string;
  readonly brand: string;
  readonly usedAmount: number;
  readonly totalLimit: number;
  readonly closingDay: number;
  readonly dueDay: number;
  readonly invoiceStatus: 'OPEN' | 'CLOSED' | 'PAID';
}

export interface MobileOverview {
  readonly accounts: readonly MobileAccount[];
  readonly transactions: readonly MobileOverviewTransaction[];
  /** Cartões cadastrados no portal. */
  readonly creditCards: readonly MobileCreditCard[];
  readonly updatedAtIso: string | null;
}

export interface MobilePendingRaise {
  /** `null` = voltar ao teto do servidor. */
  readonly valueBrl: number | null;
  readonly effectiveAtIso: string;
}

export interface MobilePreferences {
  readonly serverLimits: {
    readonly day: { readonly perTransferBrl: number; readonly dailyBrl: number };
    readonly night: { readonly perTransferBrl: number; readonly dailyBrl: number };
    readonly nightStartHour: number;
    readonly nightEndHour: number;
  };
  /** `null` = usa o teto do servidor. */
  readonly dayDailyLimitBrl: number | null;
  readonly nightDailyLimitBrl: number | null;
  readonly emailReceipts: boolean;
  readonly pendingDay: MobilePendingRaise | null;
  readonly pendingNight: MobilePendingRaise | null;
}

export interface MobileSavingsBox {
  readonly id: string;
  readonly name: string;
  readonly targetBrl: number;
  readonly savedBrl: number;
  readonly updatedAtIso: string;
}

export interface MobileTransferLimits {
  readonly perTransferBrl: number;
  readonly dailyBrl: number;
  /** `null` quando o servidor não conseguiu ler o total do dia. */
  readonly spentTodayBrl: number | null;
}

export interface MobileAlert {
  readonly id: string;
  readonly kind: string;
  readonly severity: 'WARNING' | 'CRITICAL';
  readonly title: string;
  readonly message: string;
  readonly followUpQuestion: string;
}

/** Dados reais de um QR Code PIX, consultados no gateway. */
export interface MobileDecodedQr {
  readonly totalValue: number;
  readonly canBePaid: boolean;
  readonly cannotBePaidReason: string | null;
  readonly canBePaidWithDifferentValue: boolean;
  readonly pixKey: string | null;
  readonly receiverName: string | null;
  readonly receiverInstitution: string | null;
  readonly receiverDocument: string | null;
  readonly dueDate: string | null;
  readonly description: string | null;
}

/** Dados reais de um boleto, consultados no gateway. */
export interface MobileBillSimulation {
  readonly value: number;
  readonly originalValue: number | null;
  readonly dueDate: string | null;
  readonly beneficiaryName: string | null;
  readonly companyName: string | null;
  readonly isOverdue: boolean;
  readonly allowChangeValue: boolean;
  readonly minValue: number | null;
  readonly maxValue: number | null;
  readonly fee: number;
}

export interface MobilePaymentResult {
  readonly paymentId: string;
  readonly status: string;
  readonly endToEndId: string | null;
  readonly receiptUrl: string | null;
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

function optStr(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function optNum(source: Record<string, unknown>, key: string): number | null {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function optLimit(source: Record<string, unknown>, key: string): number | null {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function parsePending(raw: unknown): MobilePendingRaise | null {
  if (!isPlainRecord(raw) || !hasStringField(raw, 'effectiveAtIso')) return null;
  return { valueBrl: optLimit(raw, 'valueBrl'), effectiveAtIso: raw.effectiveAtIso };
}

function parseCaps(raw: unknown): { perTransferBrl: number; dailyBrl: number } {
  const record = isPlainRecord(raw) ? raw : {};
  return { perTransferBrl: num(record, 'perTransferBrl'), dailyBrl: num(record, 'dailyBrl') };
}

export function parseMobileCreditCards(raw: unknown): MobileCreditCard[] {
  const cards: MobileCreditCard[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!isPlainRecord(item) || !hasStringField(item, 'id')) continue;
    const status = str(item, 'invoiceStatus');
    cards.push({
      id: item.id,
      cardName: str(item, 'cardName') || 'Cartão',
      institution: str(item, 'institution'),
      lastFourDigits: str(item, 'lastFourDigits'),
      brand: str(item, 'brand'),
      usedAmount: num(item, 'usedAmount'),
      totalLimit: num(item, 'totalLimit'),
      closingDay: num(item, 'closingDay'),
      dueDay: num(item, 'dueDay'),
      invoiceStatus: status === 'CLOSED' || status === 'PAID' ? status : 'OPEN',
    });
  }
  return cards;
}

export function parseMobilePreferences(raw: Record<string, unknown>): MobilePreferences | null {
  const server = isPlainRecord(raw.serverLimits) ? raw.serverLimits : null;
  const prefs = isPlainRecord(raw.preferences) ? raw.preferences : null;
  if (!server || !prefs) return null;
  return {
    serverLimits: {
      day: parseCaps(server.day),
      night: parseCaps(server.night),
      nightStartHour: num(server, 'nightStartHour'),
      nightEndHour: num(server, 'nightEndHour'),
    },
    dayDailyLimitBrl: optLimit(prefs, 'dayDailyLimitBrl'),
    nightDailyLimitBrl: optLimit(prefs, 'nightDailyLimitBrl'),
    emailReceipts: prefs.emailReceipts === true,
    pendingDay: parsePending(prefs.pendingDay),
    pendingNight: parsePending(prefs.pendingNight),
  };
}

function parseSavingsBox(raw: unknown): MobileSavingsBox | null {
  if (!isPlainRecord(raw) || !hasStringField(raw, 'id')) return null;
  return {
    id: raw.id,
    name: str(raw, 'name'),
    targetBrl: num(raw, 'targetBrl'),
    savedBrl: num(raw, 'savedBrl'),
    updatedAtIso: str(raw, 'updatedAtIso'),
  };
}

function parseTransactionType(raw: string): MobileOverviewTransaction['type'] {
  return raw === 'INCOME' || raw === 'PIX_TRANSFER' ? raw : 'EXPENSE';
}

/** Recusa do servidor na exclusão de conta, com o motivo e o suporte. */
export interface AccountDeletionRefusal {
  readonly error: string;
  readonly reason: string | null;
  readonly supportEmail: string | null;
}

export type AccountDeletionCodeResult =
  | { readonly ok: true; readonly emailMasked: string; readonly expiresInMinutes: number }
  | ({ readonly ok: false } & AccountDeletionRefusal);

export type AccountDeletionResult =
  | { readonly ok: true }
  | ({ readonly ok: false } & AccountDeletionRefusal);

export class NexoBffApiDataSource {
  private readonly _baseUrl: string;

  public constructor(
    private readonly _getIdToken: IdTokenProvider,
    baseUrl?: string,
    /** Token renovado na hora; usado só na exclusão de conta. */
    private readonly _getFreshIdToken: IdTokenProvider = _getIdToken,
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
  public async buildAuthHeaders(fresh = false): Promise<Record<string, string> | null> {
    const token = await (fresh ? this._getFreshIdToken() : this._getIdToken());
    if (!token) return null;
    return {
      'Content-Type': 'application/json',
      'x-nexo-client-platform': 'react-native-expo',
      Authorization: `Bearer ${token}`,
    };
  }

  private async _request(
    path: string,
    init: {
      readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
      readonly body?: Record<string, unknown>;
    },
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
      creditCards: parseMobileCreditCards(raw.creditCards),
      updatedAtIso: hasStringField(raw, 'updatedAtIso') ? raw.updatedAtIso : null,
    });
  }

  /** Limites próprios do usuário e preferência de comprovante por e-mail. */
  public async fetchPreferences(): Promise<Either<Failure, MobilePreferences>> {
    const result = await this._request('/api/preferences', { method: 'GET' });
    if (result.isLeft()) return left(result.value);
    const parsed = parseMobilePreferences(result.value);
    return parsed ? right(parsed) : left(new NetworkFailure('O servidor não informou as preferências.'));
  }

  /**
   * Grava as preferências. Reduzir vale na hora; aumentar só depois de 24 horas
   * (o servidor decide e devolve o aumento agendado em `pendingDay`/`pendingNight`).
   */
  public async updatePreferences(params: {
    readonly dayDailyLimitBrl: number | null;
    readonly nightDailyLimitBrl: number | null;
    readonly emailReceipts: boolean;
  }): Promise<Either<Failure, MobilePreferences>> {
    const result = await this._request('/api/preferences', {
      method: 'PUT',
      body: { ...params },
    });
    if (result.isLeft()) return left(result.value);
    const parsed = parseMobilePreferences(result.value);
    return parsed ? right(parsed) : left(new NetworkFailure('O servidor não confirmou as preferências.'));
  }

  /** Cadastra o aparelho para receber push. */
  public async registerDevice(params: {
    readonly expoPushToken: string;
    readonly platform: 'ios' | 'android';
    readonly deviceName: string;
  }): Promise<Either<Failure, true>> {
    const result = await this._request('/api/v1/mobile/devices', {
      method: 'POST',
      body: { ...params },
    });
    return result.isLeft() ? left(result.value) : right(true);
  }

  public async unregisterDevice(expoPushToken: string): Promise<Either<Failure, true>> {
    const result = await this._request('/api/v1/mobile/devices', {
      method: 'DELETE',
      body: { expoPushToken },
    });
    return result.isLeft() ? left(result.value) : right(true);
  }

  /** Caixinhas (metas de economia). Não movimentam dinheiro. */
  public async fetchSavingsBoxes(): Promise<Either<Failure, readonly MobileSavingsBox[]>> {
    const result = await this._request('/api/v1/mobile/savings-boxes', { method: 'GET' });
    if (result.isLeft()) return left(result.value);
    const boxes: MobileSavingsBox[] = [];
    for (const item of Array.isArray(result.value.boxes) ? result.value.boxes : []) {
      const box = parseSavingsBox(item);
      if (box) boxes.push(box);
    }
    return right(boxes);
  }

  public async saveSavingsBox(params: {
    readonly id: string | null;
    readonly name: string;
    readonly targetBrl: number;
    readonly savedBrl: number;
  }): Promise<Either<Failure, MobileSavingsBox>> {
    const result = await this._request('/api/v1/mobile/savings-boxes', {
      method: 'PUT',
      body: { ...params },
    });
    if (result.isLeft()) return left(result.value);
    const box = parseSavingsBox(result.value.box);
    return box ? right(box) : left(new NetworkFailure('O servidor não confirmou a caixinha.'));
  }

  public async deleteSavingsBox(id: string): Promise<Either<Failure, true>> {
    const result = await this._request('/api/v1/mobile/savings-boxes', {
      method: 'DELETE',
      body: { id },
    });
    return result.isLeft() ? left(result.value) : right(true);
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
    readonly pixKeyType: PixKeyType | 'CNPJ';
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
  private _payments(
    body: Record<string, unknown>,
  ): Promise<Either<Failure, Record<string, unknown>>> {
    return this._request('/api/asaas/payments', { method: 'POST', body });
  }

  private _toPaymentResult(
    raw: Record<string, unknown>,
  ): Either<Failure, MobilePaymentResult> {
    const paymentId = optStr(raw, 'paymentId');
    if (!paymentId) {
      return left(new NetworkFailure('O servidor não confirmou o pagamento.'));
    }
    return right({
      paymentId,
      status: str(raw, 'status') || 'PENDING',
      endToEndId: optStr(raw, 'endToEndId'),
      receiptUrl: optStr(raw, 'receiptUrl'),
    });
  }

  /** Alertas proativos calculados no servidor sobre os dados reais do usuário. */
  public async fetchAlerts(): Promise<Either<Failure, readonly MobileAlert[]>> {
    const result = await this._request('/api/v1/mobile/alerts', { method: 'GET' });
    if (result.isLeft()) return left(result.value);
    const alerts: MobileAlert[] = [];
    for (const item of Array.isArray(result.value.alerts) ? result.value.alerts : []) {
      if (!isPlainRecord(item) || !hasStringField(item, 'id')) continue;
      alerts.push({
        id: item.id,
        kind: str(item, 'kind'),
        severity: item.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
        title: str(item, 'title'),
        message: str(item, 'message'),
        followUpQuestion: str(item, 'followUpQuestion'),
      });
    }
    return right(alerts);
  }

  /** Consulta os dados reais do QR Code. Não movimenta dinheiro. */
  public async decodePixQr(payload: string): Promise<Either<Failure, MobileDecodedQr>> {
    const result = await this._payments({ action: 'DECODE_PIX_QR', payload });
    if (result.isLeft()) return left(result.value);
    const raw = result.value;
    return right({
      totalValue: num(raw, 'totalValue'),
      canBePaid: raw.canBePaid === true,
      cannotBePaidReason: optStr(raw, 'cannotBePaidReason'),
      canBePaidWithDifferentValue: raw.canBePaidWithDifferentValue === true,
      pixKey: optStr(raw, 'pixKey'),
      receiverName: optStr(raw, 'receiverName'),
      receiverInstitution: optStr(raw, 'receiverInstitution'),
      receiverDocument: optStr(raw, 'receiverDocument'),
      dueDate: optStr(raw, 'dueDate'),
      description: optStr(raw, 'description'),
    });
  }

  public async payPixQr(params: {
    readonly payload: string;
    /** Usado só quando o QR Code aceita valor livre. */
    readonly amount: number | null;
    readonly idempotencyKey: string;
  }): Promise<Either<Failure, MobilePaymentResult>> {
    const result = await this._payments({
      action: 'PAY_PIX_QR',
      payload: params.payload,
      idempotencyKey: params.idempotencyKey,
      ...(params.amount !== null ? { amount: params.amount } : {}),
    });
    return result.isLeft() ? left(result.value) : this._toPaymentResult(result.value);
  }

  /** Consulta os dados reais do boleto. Não movimenta dinheiro. */
  public async simulateBill(
    identificationField: string,
  ): Promise<Either<Failure, MobileBillSimulation>> {
    const result = await this._payments({ action: 'SIMULATE_BILL', identificationField });
    if (result.isLeft()) return left(result.value);
    const raw = result.value;
    return right({
      value: num(raw, 'value'),
      originalValue: optNum(raw, 'originalValue'),
      dueDate: optStr(raw, 'dueDate'),
      beneficiaryName: optStr(raw, 'beneficiaryName'),
      companyName: optStr(raw, 'companyName'),
      isOverdue: raw.isOverdue === true,
      allowChangeValue: raw.allowChangeValue === true,
      minValue: optNum(raw, 'minValue'),
      maxValue: optNum(raw, 'maxValue'),
      fee: num(raw, 'fee'),
    });
  }

  public async payBill(params: {
    readonly identificationField: string;
    /** Usado só quando o boleto aceita valor diferente do registrado. */
    readonly amount: number | null;
    readonly idempotencyKey: string;
  }): Promise<Either<Failure, MobilePaymentResult>> {
    const result = await this._payments({
      action: 'PAY_BILL',
      identificationField: params.identificationField,
      idempotencyKey: params.idempotencyKey,
      ...(params.amount !== null ? { amount: params.amount } : {}),
    });
    return result.isLeft() ? left(result.value) : this._toPaymentResult(result.value);
  }

  /**
   * Pedido com o corpo de erro inteiro: a exclusão de conta precisa do motivo
   * (`reason`) e do contato do suporte, não só da mensagem.
   */
  private async _requestDetailed(
    path: string,
    method: 'POST' | 'DELETE',
    body?: Record<string, unknown>,
  ): Promise<{ readonly ok: true; readonly body: Record<string, unknown> } | ({ readonly ok: false } & AccountDeletionRefusal)> {
    // O DELETE da conta exige token emitido há menos de 5 minutos.
    const headers = await this.buildAuthHeaders(method === 'DELETE');
    if (!headers) return { ok: false, error: SESSION_REQUIRED, reason: null, supportEmail: null };
    let res: Response;
    try {
      res = await fetch(`${this._baseUrl}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      return { ok: false, error: 'Sem conexão com o servidor.', reason: null, supportEmail: null };
    }
    const raw: unknown = await res.json().catch(() => null);
    if (res.ok && isPlainRecord(raw)) return { ok: true, body: raw };
    const record = isPlainRecord(raw) ? raw : {};
    const support = isPlainRecord(record.support) ? record.support : null;
    return {
      ok: false,
      error: hasStringField(record, 'error') ? record.error : `O servidor respondeu com HTTP ${res.status}.`,
      reason: hasStringField(record, 'reason') ? record.reason : null,
      supportEmail: support && hasStringField(support, 'email') ? support.email : null,
    };
  }

  /** Envia para o e-mail da conta o código que confirma a exclusão. */
  public async requestAccountDeletionCode(): Promise<AccountDeletionCodeResult> {
    const result = await this._requestDetailed('/api/v1/mobile/account/deletion-code', 'POST');
    if (!result.ok) return result;
    return {
      ok: true,
      emailMasked: hasStringField(result.body, 'emailMasked') ? result.body.emailMasked : 'seu e-mail',
      expiresInMinutes: hasNumberField(result.body, 'expiresInMinutes') ? result.body.expiresInMinutes : 10,
    };
  }

  /** Exclui a conta no servidor. `code` só quando o código por e-mail foi pedido. */
  public async deleteAccount(params: { readonly code: string | null }): Promise<AccountDeletionResult> {
    const result = await this._requestDetailed('/api/v1/mobile/account', 'DELETE', {
      confirmation: 'EXCLUIR',
      ...(params.code ? { code: params.code } : {}),
    });
    return result.ok ? { ok: true } : result;
  }
}
