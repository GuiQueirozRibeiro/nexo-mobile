/**
 * Fluxo de exclusão da conta no app (pedido da Apple, Guideline 5.1.1(v)).
 *
 * 1. A pessoa digita EXCLUIR.
 * 2. Com biometria no aparelho: confirma com Face ID ou digital e o pedido vai
 *    sem código. Sem biometria (ou se preferir): senha da conta e código por
 *    e-mail.
 * 3. Titular (opera a conta da empresa): o servidor sempre exige o código, e o
 *    fluxo pede o código mesmo depois da biometria.
 * 4. Deu certo: limpa o cofre do aparelho e volta ao login.
 *
 * Sem dependência de React Native: as peças nativas chegam por interface.
 */

import type { Either } from '../either/either';
import type { Failure } from '../errors/failures';

interface Refusal {
  readonly ok: false;
  readonly error: string;
  readonly reason: string | null;
  readonly supportEmail: string | null;
}

export type AccountDeletionCodeResult =
  | { readonly ok: true; readonly emailMasked: string; readonly expiresInMinutes: number }
  | Refusal;

export type AccountDeletionResult = { readonly ok: true } | Refusal;

export const ACCOUNT_DELETION_WORD = 'EXCLUIR';

export interface AccountDeletionApi {
  requestAccountDeletionCode(): Promise<AccountDeletionCodeResult>;
  deleteAccount(params: { readonly code: string | null }): Promise<AccountDeletionResult>;
}

export interface AccountDeletionDeps {
  readonly api: AccountDeletionApi;
  /** `true` quando o aparelho tem biometria cadastrada. */
  readonly hasBiometrics: () => Promise<boolean>;
  readonly confirmBiometrics: () => Promise<Either<Failure, boolean>>;
  /** Confere a senha da conta atual (novo login com o mesmo e-mail). */
  readonly verifyPassword: (password: string) => Promise<Either<Failure, unknown>>;
  /** Apaga o cofre do aparelho e encerra a sessão. */
  readonly clearLocalData: () => Promise<void>;
}

export type FlowOutcome =
  | { readonly kind: 'deleted' }
  | { readonly kind: 'code_sent'; readonly emailMasked: string; readonly expiresInMinutes: number }
  | { readonly kind: 'error'; readonly message: string; readonly supportEmail: string | null };

export function isConfirmationWord(value: string): boolean {
  return value.trim().toUpperCase() === ACCOUNT_DELETION_WORD;
}

function failure(message: string, supportEmail: string | null = null): FlowOutcome {
  return { kind: 'error', message, supportEmail };
}

async function sendCode(api: AccountDeletionApi): Promise<FlowOutcome> {
  const result = await api.requestAccountDeletionCode();
  if (!result.ok) return failure(result.error, result.supportEmail);
  return { kind: 'code_sent', emailMasked: result.emailMasked, expiresInMinutes: result.expiresInMinutes };
}

async function finish(
  deps: AccountDeletionDeps,
  result: AccountDeletionResult,
): Promise<FlowOutcome> {
  if (!result.ok) return failure(result.error, result.supportEmail);
  await deps.clearLocalData();
  return { kind: 'deleted' };
}

/**
 * Caminho da biometria. Se a conta exigir código (titular), já pede o envio e
 * devolve `code_sent` para a tela mostrar o campo do código.
 */
export async function deleteWithBiometrics(deps: AccountDeletionDeps): Promise<FlowOutcome> {
  if (!(await deps.hasBiometrics())) {
    return failure('Este aparelho não tem biometria cadastrada. Confirme com a senha e o código por e-mail.');
  }
  const confirmed = await deps.confirmBiometrics();
  if (confirmed.isLeft()) return failure(confirmed.value.message);

  const result = await deps.api.deleteAccount({ code: null });
  if (!result.ok && result.reason === 'code_required') return sendCode(deps.api);
  return finish(deps, result);
}

/** Caminho sem biometria: confere a senha e envia o código por e-mail. */
export async function verifyPasswordAndSendCode(
  deps: AccountDeletionDeps,
  password: string,
): Promise<FlowOutcome> {
  if (!password) return failure('Digite a senha da conta.');
  const verified = await deps.verifyPassword(password);
  if (verified.isLeft()) return failure(verified.value.message);
  return sendCode(deps.api);
}

/** Reenvio do código (respeita o intervalo de 1 minuto do servidor). */
export function resendCode(deps: AccountDeletionDeps): Promise<FlowOutcome> {
  return sendCode(deps.api);
}

/** Último passo: exclui com o código recebido por e-mail. */
export async function deleteWithCode(deps: AccountDeletionDeps, code: string): Promise<FlowOutcome> {
  const clean = code.replace(/\D/g, '');
  if (clean.length !== 6) return failure('O código tem 6 números.');
  return finish(deps, await deps.api.deleteAccount({ code: clean }));
}
