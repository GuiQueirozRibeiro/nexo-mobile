/**
 * Push de verdade: pede permissão, obtém o token Expo do aparelho e cadastra no
 * BFF (`users/{uid}/devices`). Os alertas (PIX recebido, PIX enviado, aumento de
 * limite, aparelho novo) são enviados pelo servidor.
 *
 * O token não é segredo, mas fica no cofre para o app poder descadastrar ao sair.
 */

import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { type Either, left, right } from '../either/either';
import { type Failure, ValidationFailure } from '../errors/failures';
import type { ISecureKeyValueStore } from '../security/secure-storage.service';

export interface DeviceRegistrationApi {
  registerDevice(params: {
    readonly expoPushToken: string;
    readonly platform: 'ios' | 'android';
    readonly deviceName: string;
  }): Promise<Either<Failure, true>>;
  unregisterDevice(expoPushToken: string): Promise<Either<Failure, true>>;
}

const TOKEN_KEY = 'nexo.push.token.v1';
export const ALERT_CHANNEL_ID = 'alertas';

let handlerInstalled = false;

/** Mostra o alerta mesmo com o app aberto. Chamar uma vez no início do app. */
export function installForegroundNotificationHandler(): void {
  if (handlerInstalled) return;
  handlerInstalled = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export class PushRegistrationService {
  public constructor(
    private readonly _api: DeviceRegistrationApi,
    private readonly _store: ISecureKeyValueStore,
  ) {}

  public async storedToken(): Promise<string | null> {
    return this._store.getItem(TOKEN_KEY);
  }

  public async isEnabled(): Promise<boolean> {
    if (!(await this.storedToken())) return false;
    const permission = await Notifications.getPermissionsAsync().catch(() => null);
    return permission?.granted === true;
  }

  /** Liga os alertas neste aparelho. */
  public async enable(): Promise<Either<Failure, string>> {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
      return left(new ValidationFailure('Alertas só funcionam no aplicativo do celular.'));
    }
    if (!Device.isDevice) {
      return left(new ValidationFailure('Alertas não funcionam no simulador. Use um aparelho.'));
    }
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (typeof projectId !== 'string' || !projectId) {
      return left(new ValidationFailure('Projeto EAS não configurado no app.'));
    }

    try {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync(ALERT_CHANNEL_ID, {
          name: 'Alertas da conta',
          importance: Notifications.AndroidImportance.HIGH,
          lightColor: '#ff5500',
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
        });
      }

      const current = await Notifications.getPermissionsAsync();
      const granted = current.granted
        ? true
        : (await Notifications.requestPermissionsAsync()).granted;
      if (!granted) {
        return left(
          new ValidationFailure('Notificações bloqueadas. Libere nos ajustes do aparelho.'),
        );
      }

      const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
      const registered = await this._api.registerDevice({
        expoPushToken: token,
        platform: Platform.OS,
        deviceName: Device.deviceName ?? Device.modelName ?? (Platform.OS === 'ios' ? 'iPhone' : 'Android'),
      });
      if (registered.isLeft()) return left(registered.value);

      await this._store.setItem(TOKEN_KEY, token);
      return right(token);
    } catch (error) {
      return left(
        new ValidationFailure(
          error instanceof Error && /FirebaseApp|google-services/i.test(error.message)
            ? 'Push no Android ainda não configurado (falta o Firebase no build).'
            : 'Não foi possível ativar os alertas agora.',
        ),
      );
    }
  }

  /** Atualiza o cadastro no servidor se os alertas já estavam ligados. */
  public async refresh(): Promise<void> {
    if (await this.isEnabled()) await this.enable();
  }

  /**
   * Desliga os alertas deste aparelho (também usado ao sair da conta).
   *
   * O token só sai do cofre depois que o servidor confirma. Se falhar, ele fica
   * guardado: no próximo login, `refresh()` cadastra o aparelho para o novo
   * usuário, e o servidor tira o aparelho da conta anterior.
   */
  public async disable(): Promise<Either<Failure, true>> {
    const token = await this.storedToken();
    if (!token) return right(true);
    const result = await this._api.unregisterDevice(token);
    if (result.isLeft()) return left(result.value);
    await this._store.removeItem(TOKEN_KEY);
    return right(true);
  }

  /**
   * Esquece o token só no aparelho, sem chamar o servidor. Usado depois da
   * exclusão da conta: o servidor já apagou os aparelhos junto com a conta.
   */
  public async forgetLocal(): Promise<void> {
    await this._store.removeItem(TOKEN_KEY);
  }
}
