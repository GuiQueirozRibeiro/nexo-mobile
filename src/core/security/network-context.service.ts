/**
 * Lê a rede atual para o Modo Rua.
 *
 * O nome da rede Wi-Fi (SSID) só é informado com a permissão de localização
 * concedida (iOS e Android) e, no iOS, com a capacidade "Access WiFi
 * Information" no App ID. Sem isso, o nome vem `null` e o Modo Rua trata a
 * rede como desconhecida (fica restrito).
 */

import NetInfo, { NetInfoStateType } from '@react-native-community/netinfo';
import * as Location from 'expo-location';
import type { NetworkSnapshot } from './security-settings';

let configured = false;

function configureOnce(): void {
  if (configured) return;
  NetInfo.configure({ shouldFetchWiFiSSID: true });
  configured = true;
}

/** Android devolve este texto quando não pode informar o nome. */
const UNKNOWN_SSIDS = new Set(['<unknown ssid>', '0x', '']);

export class NetworkContextService {
  /** Pede a permissão de localização. Devolve `true` se concedida. */
  public async requestNetworkNamePermission(): Promise<boolean> {
    try {
      const result = await Location.requestForegroundPermissionsAsync();
      return result.granted;
    } catch {
      return false;
    }
  }

  public async hasNetworkNamePermission(): Promise<boolean> {
    try {
      const result = await Location.getForegroundPermissionsAsync();
      return result.granted;
    } catch {
      return false;
    }
  }

  public async current(): Promise<NetworkSnapshot> {
    try {
      configureOnce();
      const state = await NetInfo.fetch();
      if (state.type !== NetInfoStateType.wifi) return { isWifi: false, ssid: null, bssid: null };
      const raw = state.details?.ssid ?? '';
      const ssid = UNKNOWN_SSIDS.has(raw.trim()) ? null : raw;
      return { isWifi: true, ssid, bssid: state.details?.bssid ?? null };
    } catch {
      return { isWifi: false, ssid: null, bssid: null };
    }
  }
}
