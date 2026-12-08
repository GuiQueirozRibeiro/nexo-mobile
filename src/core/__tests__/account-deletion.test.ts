import { describe, expect, it, vi } from 'vitest';
import {
  type AccountDeletionApi,
  type AccountDeletionDeps,
  type AccountDeletionResult,
  deleteWithBiometrics,
  deleteWithCode,
  isConfirmationWord,
  resendCode,
  verifyPasswordAndSendCode,
} from '../account/account-deletion.flow';
import { left, right } from '../either/either';
import { ValidationFailure } from '../errors/failures';

function setup(options: {
  biometrics?: boolean;
  biometricOk?: boolean;
  passwordOk?: boolean;
  deleteResults?: AccountDeletionResult[];
} = {}) {
  const deleteResults = [...(options.deleteResults ?? [{ ok: true } as const])];
  const api: AccountDeletionApi = {
    requestAccountDeletionCode: vi.fn(async () => ({
      ok: true as const,
      emailMasked: 'cl*****@exemplo.com',
      expiresInMinutes: 10,
    })),
    deleteAccount: vi.fn(async () => deleteResults.shift() ?? { ok: true as const }),
  };
  const clearLocalData = vi.fn(async () => undefined);
  const deps: AccountDeletionDeps = {
    api,
    hasBiometrics: async () => options.biometrics ?? true,
    confirmBiometrics: async () =>
      options.biometricOk === false
        ? left(new ValidationFailure('Autenticação cancelada.'))
        : right(true),
    verifyPassword: async () =>
      options.passwordOk === false ? left(new ValidationFailure('Senha incorreta.')) : right(true),
    clearLocalData,
  };
  return { api, deps, clearLocalData };
}

describe('exclusão de conta no app', () => {
  it('aceita só a palavra EXCLUIR (sem diferenciar maiúsculas)', () => {
    expect(isConfirmationWord(' excluir ')).toBe(true);
    expect(isConfirmationWord('EXCLUI')).toBe(false);
    expect(isConfirmationWord('')).toBe(false);
  });

  it('biometria confirmada: exclui sem código e limpa o cofre', async () => {
    const { api, deps, clearLocalData } = setup();
    expect(await deleteWithBiometrics(deps)).toEqual({ kind: 'deleted' });
    expect(api.deleteAccount).toHaveBeenCalledWith({ code: null });
    expect(clearLocalData).toHaveBeenCalledOnce();
  });

  it('biometria cancelada: nada vai ao servidor', async () => {
    const { api, deps, clearLocalData } = setup({ biometricOk: false });
    expect(await deleteWithBiometrics(deps)).toMatchObject({ kind: 'error', message: 'Autenticação cancelada.' });
    expect(api.deleteAccount).not.toHaveBeenCalled();
    expect(clearLocalData).not.toHaveBeenCalled();
  });

  it('sem biometria no aparelho: manda usar senha e código', async () => {
    const { api, deps } = setup({ biometrics: false });
    const outcome = await deleteWithBiometrics(deps);
    expect(outcome).toMatchObject({ kind: 'error' });
    expect(api.deleteAccount).not.toHaveBeenCalled();
  });

  it('titular: depois da biometria, o servidor pede o código e o app envia', async () => {
    const { api, deps, clearLocalData } = setup({
      deleteResults: [{ ok: false, error: 'Precisa do código.', reason: 'code_required', supportEmail: null }],
    });
    expect(await deleteWithBiometrics(deps)).toEqual({
      kind: 'code_sent',
      emailMasked: 'cl*****@exemplo.com',
      expiresInMinutes: 10,
    });
    expect(api.requestAccountDeletionCode).toHaveBeenCalledOnce();
    expect(clearLocalData).not.toHaveBeenCalled();
  });

  it('senha errada não envia código; senha certa envia', async () => {
    const wrong = setup({ passwordOk: false });
    expect(await verifyPasswordAndSendCode(wrong.deps, 'x')).toMatchObject({ kind: 'error', message: 'Senha incorreta.' });
    expect(wrong.api.requestAccountDeletionCode).not.toHaveBeenCalled();

    const empty = setup();
    expect(await verifyPasswordAndSendCode(empty.deps, '')).toMatchObject({ kind: 'error' });

    const right_ = setup();
    expect(await verifyPasswordAndSendCode(right_.deps, 'segredo')).toMatchObject({ kind: 'code_sent' });
  });

  it('código: valida o formato e só limpa o cofre quando o servidor confirma', async () => {
    const { api, deps, clearLocalData } = setup({
      deleteResults: [
        { ok: false, error: 'Ainda há saldo na conta.', reason: 'balance', supportEmail: 'suporte@exemplo.com' },
        { ok: true },
      ],
    });
    expect(await deleteWithCode(deps, '12a')).toMatchObject({ kind: 'error' });
    expect(api.deleteAccount).not.toHaveBeenCalled();

    expect(await deleteWithCode(deps, '123456')).toEqual({
      kind: 'error',
      message: 'Ainda há saldo na conta.',
      supportEmail: 'suporte@exemplo.com',
    });
    expect(clearLocalData).not.toHaveBeenCalled();

    expect(await deleteWithCode(deps, '123 456')).toEqual({ kind: 'deleted' });
    expect(api.deleteAccount).toHaveBeenLastCalledWith({ code: '123456' });
    expect(clearLocalData).toHaveBeenCalledOnce();
  });

  it('reenvio repassa a recusa do servidor (intervalo de 1 minuto)', async () => {
    const { api, deps } = setup();
    vi.mocked(api.requestAccountDeletionCode).mockResolvedValueOnce({
      ok: false,
      error: 'Aguarde 1 minuto.',
      reason: 'cooldown',
      supportEmail: null,
    });
    expect(await resendCode(deps)).toMatchObject({ kind: 'error', message: 'Aguarde 1 minuto.' });
  });
});
