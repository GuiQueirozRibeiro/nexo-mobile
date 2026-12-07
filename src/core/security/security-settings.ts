/**
 * Configurações de segurança do aparelho: bloqueio por biometria e Modo Rua.
 *
 * - Ficam no cofre do aparelho (Keychain/Keystore), uma por usuário.
 * - Toda mudança que afrouxa a proteção (desligar bloqueio, aumentar teto,
 *   cadastrar rede segura...) exige biometria antes de ser salva. Quem pega o
 *   celular desbloqueado não consegue desligar o Modo Rua sem o dono.
 * - O Modo Rua é aplicado no app: fora das redes Wi-Fi cadastradas, PIX e
 *   boleto acima do teto são recusados antes da biometria. O servidor continua
 *   aplicando os próprios limites, que valem sempre.
 * - Rede segura = nome (SSID) mais o roteador (BSSID). Só o nome não basta:
 *   qualquer um cria um Wi-Fi com o mesmo nome da rede de casa.
 */

import type { ISecureKeyValueStore } from './secure-storage.service';

export const GRACE_OPTIONS = [0, 60, 300] as const;
export const INACTIVITY_OPTIONS = [2, 5, 10] as const;
export const STREET_CAP_OPTIONS = [100, 200, 500, 1000] as const;
export const MAX_TRUSTED_NETWORKS = 10;

export type BackgroundGraceSeconds = (typeof GRACE_OPTIONS)[number];
export type InactivityMinutes = (typeof INACTIVITY_OPTIONS)[number];

export interface TrustedNetwork {
  readonly ssid: string;
  /** Endereço do roteador, em minúsculas (`aa:bb:cc:dd:ee:ff`). */
  readonly bssid: string;
}

export interface StreetModeSettings {
  readonly enabled: boolean;
  readonly capBrl: number;
  readonly trustedNetworks: readonly TrustedNetwork[];
}

export interface SecuritySettings {
  /** Pede biometria toda vez que o app abre. */
  readonly lockOnLaunch: boolean;
  /** Tempo em segundo plano antes de pedir biometria de novo. */
  readonly backgroundGraceSeconds: BackgroundGraceSeconds;
  /** Minutos sem toque na tela até bloquear. */
  readonly inactivityMinutes: InactivityMinutes;
  readonly streetMode: StreetModeSettings;
}

export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  lockOnLaunch: true,
  backgroundGraceSeconds: 0,
  inactivityMinutes: 5,
  streetMode: { enabled: false, capBrl: 200, trustedNetworks: [] },
};

function pick<T extends number>(options: readonly T[], value: unknown, fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

export function normalizeNetworkName(name: string): string {
  return name.trim().replace(/^"(.*)"$/, '$1').slice(0, 32);
}

const BSSID_PATTERN = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;
/** Valores que os sistemas devolvem quando não informam o roteador. */
const PLACEHOLDER_BSSIDS = new Set(['00:00:00:00:00:00', '02:00:00:00:00:00', 'ff:ff:ff:ff:ff:ff']);

/** `null` quando o BSSID é ausente, inválido ou um valor de preenchimento. */
export function normalizeBssid(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  return BSSID_PATTERN.test(value) && !PLACEHOLDER_BSSIDS.has(value) ? value : null;
}

export function sameNetwork(a: TrustedNetwork, b: TrustedNetwork): boolean {
  return a.ssid === b.ssid && a.bssid === b.bssid;
}

function parseTrustedNetworks(raw: unknown): TrustedNetwork[] {
  if (!Array.isArray(raw)) return [];
  const out: TrustedNetwork[] = [];
  for (const item of raw) {
    // Entradas antigas só com o nome são descartadas: não identificam o roteador.
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const ssid = typeof record.ssid === 'string' ? normalizeNetworkName(record.ssid) : '';
    const bssid = normalizeBssid(typeof record.bssid === 'string' ? record.bssid : null);
    if (!ssid || !bssid) continue;
    const network = { ssid, bssid };
    if (!out.some((n) => sameNetwork(n, network))) out.push(network);
  }
  return out.slice(0, MAX_TRUSTED_NETWORKS);
}

/** Lê o JSON salvo. Qualquer campo estranho volta ao padrão mais seguro. */
export function parseSecuritySettings(raw: unknown): SecuritySettings {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_SECURITY_SETTINGS;
  const record = raw as Record<string, unknown>;
  const street =
    typeof record.streetMode === 'object' && record.streetMode !== null
      ? (record.streetMode as Record<string, unknown>)
      : {};
  const networks = parseTrustedNetworks(street.trustedNetworks);

  return {
    lockOnLaunch: record.lockOnLaunch !== false,
    backgroundGraceSeconds: pick(GRACE_OPTIONS, record.backgroundGraceSeconds, 0),
    inactivityMinutes: pick(INACTIVITY_OPTIONS, record.inactivityMinutes, 5),
    streetMode: {
      enabled: street.enabled === true,
      capBrl: pick(STREET_CAP_OPTIONS, street.capBrl, 200),
      trustedNetworks: networks,
    },
  };
}

/** `true` quando a mudança deixa o app menos protegido e precisa de biometria. */
export function isLoosening(prev: SecuritySettings, next: SecuritySettings): boolean {
  if (prev.lockOnLaunch && !next.lockOnLaunch) return true;
  if (next.backgroundGraceSeconds > prev.backgroundGraceSeconds) return true;
  if (next.inactivityMinutes > prev.inactivityMinutes) return true;
  if (prev.streetMode.enabled && !next.streetMode.enabled) return true;
  if (next.streetMode.capBrl > prev.streetMode.capBrl) return true;
  return next.streetMode.trustedNetworks.some(
    (n) => !prev.streetMode.trustedNetworks.some((p) => sameNetwork(p, n)),
  );
}

/** Decide se o app volta bloqueado depois de ficar em segundo plano. */
export function shouldLockOnResume(
  settings: SecuritySettings,
  backgroundedAtMs: number,
  nowMs: number,
): boolean {
  return nowMs - backgroundedAtMs >= settings.backgroundGraceSeconds * 1000;
}

export interface NetworkSnapshot {
  readonly isWifi: boolean;
  /** `null` quando o sistema não informou o nome (sem permissão, por exemplo). */
  readonly ssid: string | null;
  /** `null` quando o sistema não informou o roteador. */
  readonly bssid: string | null;
}

/** A rede atual como rede segura, ou `null` se faltar nome ou roteador. */
export function currentTrustedNetwork(network: NetworkSnapshot): TrustedNetwork | null {
  if (!network.isWifi || !network.ssid) return null;
  const ssid = normalizeNetworkName(network.ssid);
  const bssid = normalizeBssid(network.bssid);
  return ssid && bssid ? { ssid, bssid } : null;
}

export interface StreetModeStatus {
  readonly restricted: boolean;
  readonly capBrl: number | null;
  readonly reason: string;
}

export function evaluateStreetMode(
  street: StreetModeSettings,
  network: NetworkSnapshot,
): StreetModeStatus {
  if (!street.enabled) {
    return { restricted: false, capBrl: null, reason: 'Modo Rua desligado.' };
  }
  const ssid = network.isWifi && network.ssid ? normalizeNetworkName(network.ssid) : null;
  const current = currentTrustedNetwork(network);
  if (current && street.trustedNetworks.some((n) => sameNetwork(n, current))) {
    return { restricted: false, capBrl: null, reason: `Rede segura: ${current.ssid}.` };
  }
  const where = !network.isWifi
    ? 'Você está fora do Wi-Fi'
    : !ssid
      ? 'Não foi possível ler o nome da rede Wi-Fi'
      : !current
        ? `Não foi possível identificar o roteador da rede ${ssid}`
        : street.trustedNetworks.some((n) => n.ssid === ssid)
          ? `A rede ${ssid} tem o nome de uma rede segura, mas o roteador é outro`
          : `A rede ${ssid} não está nas redes seguras`;
  return { restricted: true, capBrl: street.capBrl, reason: `${where}.` };
}

/** Mensagem de recusa, ou `null` quando o valor pode seguir. */
export function streetModeRefusal(status: StreetModeStatus, amountBrl: number): string | null {
  if (!status.restricted || status.capBrl === null || amountBrl <= status.capBrl) return null;
  const cap = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    status.capBrl,
  );
  return `${status.reason} Com o Modo Rua ligado, o máximo por operação é ${cap}. Conecte-se a uma rede segura ou ajuste o Modo Rua em Segurança.`;
}

export class SecuritySettingsStore {
  public constructor(private readonly _store: ISecureKeyValueStore) {}

  private _key(uid: string): string {
    return `nexo.security.v1.${uid.replace(/[^A-Za-z0-9_-]/g, '')}`;
  }

  public async load(uid: string): Promise<SecuritySettings> {
    const raw = await this._store.getItem(this._key(uid));
    if (!raw) return DEFAULT_SECURITY_SETTINGS;
    try {
      return parseSecuritySettings(JSON.parse(raw));
    } catch {
      return DEFAULT_SECURITY_SETTINGS;
    }
  }

  public async save(uid: string, settings: SecuritySettings): Promise<void> {
    await this._store.setItem(this._key(uid), JSON.stringify(parseSecuritySettings(settings)));
  }

  public async clear(uid: string): Promise<void> {
    await this._store.removeItem(this._key(uid));
  }
}
