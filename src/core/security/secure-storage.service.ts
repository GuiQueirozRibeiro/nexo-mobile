/**
 * Armazenamento seguro de segredos no aparelho.
 *
 * - iOS: Keychain Services.
 * - Android: Keystore com EncryptedSharedPreferences.
 *
 * Os valores ficam acessíveis só com o aparelho desbloqueado e não migram para
 * outro aparelho em backup ou restauração. Não existe cópia em memória nem valor
 * padrão: sem o módulo nativo, a leitura devolve `null` e a gravação falha.
 */

import * as SecureStore from 'expo-secure-store';

export interface ISecureKeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export class DeviceSecureStore implements ISecureKeyValueStore {
  private static readonly _OPTIONS: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  };

  public async getItem(key: string): Promise<string | null> {
    try {
      return await SecureStore.getItemAsync(key, DeviceSecureStore._OPTIONS);
    } catch {
      return null;
    }
  }

  public async setItem(key: string, value: string): Promise<void> {
    await SecureStore.setItemAsync(key, value, DeviceSecureStore._OPTIONS);
  }

  public async removeItem(key: string): Promise<void> {
    try {
      await SecureStore.deleteItemAsync(key, DeviceSecureStore._OPTIONS);
    } catch {
      // Chave inexistente não é erro.
    }
  }
}
