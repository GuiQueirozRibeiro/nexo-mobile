import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SECURITY_SETTINGS,
  type ISecureKeyValueStore,
  type SecuritySettings,
  SecuritySettingsStore,
  buildReceiptHtml,
  escapeHtml,
  evaluateStreetMode,
  isLoosening,
  parseSecuritySettings,
  receiptFileName,
  shouldLockOnResume,
  streetModeRefusal,
} from '@/core';
import { speechErrorMessage } from '@/presentation/mobile/hooks/speech-errors';

const HOME = { ssid: 'Casa', bssid: 'aa:bb:cc:dd:ee:01' };
const street = (over: Partial<SecuritySettings['streetMode']> = {}): SecuritySettings => ({
  ...DEFAULT_SECURITY_SETTINGS,
  streetMode: { enabled: true, capBrl: 200, trustedNetworks: [HOME], ...over },
});

class MemoryStore implements ISecureKeyValueStore {
  public readonly data = new Map<string, string>();
  async getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  async setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  async removeItem(key: string) {
    this.data.delete(key);
  }
}

describe('configurações de segurança', () => {
  it('volta ao padrão seguro quando o JSON é estranho', () => {
    expect(parseSecuritySettings(null)).toEqual(DEFAULT_SECURITY_SETTINGS);
    const parsed = parseSecuritySettings({
      lockOnLaunch: 'não',
      backgroundGraceSeconds: 99999,
      inactivityMinutes: 0,
      streetMode: {
        enabled: true,
        capBrl: 1_000_000,
        trustedNetworks: [
          'Casa',
          { ssid: '  Casa ', bssid: 'AA:BB:CC:DD:EE:01' },
          { ssid: 'Casa', bssid: 'aa:bb:cc:dd:ee:01' },
          { ssid: '"Escritório"', bssid: 'aa:bb:cc:dd:ee:02' },
          { ssid: 'SemRoteador', bssid: '02:00:00:00:00:00' },
          { ssid: '', bssid: 'aa:bb:cc:dd:ee:03' },
          7,
        ],
      },
    });
    expect(parsed).toEqual({
      lockOnLaunch: true,
      backgroundGraceSeconds: 0,
      inactivityMinutes: 5,
      streetMode: {
        enabled: true,
        capBrl: 200,
        trustedNetworks: [HOME, { ssid: 'Escritório', bssid: 'aa:bb:cc:dd:ee:02' }],
      },
    });
  });

  it('pede biometria só quando a mudança afrouxa a proteção', () => {
    const base = street();
    expect(isLoosening(base, { ...base, lockOnLaunch: false })).toBe(true);
    expect(isLoosening(base, { ...base, backgroundGraceSeconds: 60 })).toBe(true);
    expect(isLoosening(base, { ...base, inactivityMinutes: 10 })).toBe(true);
    expect(isLoosening(base, { ...base, streetMode: { ...base.streetMode, enabled: false } })).toBe(true);
    expect(isLoosening(base, { ...base, streetMode: { ...base.streetMode, capBrl: 500 } })).toBe(true);
    expect(isLoosening(base, { ...base, streetMode: { ...base.streetMode, trustedNetworks: [HOME, { ssid: 'Casa', bssid: 'aa:bb:cc:dd:ee:99' }] } })).toBe(true);
    // Mais restrito não pede biometria.
    expect(isLoosening(base, { ...base, inactivityMinutes: 2 })).toBe(false);
    expect(isLoosening(base, { ...base, streetMode: { ...base.streetMode, capBrl: 100 } })).toBe(false);
    expect(isLoosening(base, { ...base, streetMode: { ...base.streetMode, trustedNetworks: [] } })).toBe(false);
  });

  it('bloqueia ao voltar conforme o tempo em segundo plano', () => {
    expect(shouldLockOnResume(DEFAULT_SECURITY_SETTINGS, 1000, 1001)).toBe(true);
    const oneMinute = { ...DEFAULT_SECURITY_SETTINGS, backgroundGraceSeconds: 60 as const };
    expect(shouldLockOnResume(oneMinute, 0, 59_000)).toBe(false);
    expect(shouldLockOnResume(oneMinute, 0, 60_000)).toBe(true);
  });

  it('guarda uma configuração por usuário no cofre', async () => {
    const memory = new MemoryStore();
    const store = new SecuritySettingsStore(memory);
    await store.save('uid/../1', street({ capBrl: 500 }));
    expect([...memory.data.keys()]).toEqual(['nexo.security.v1.uid1']);
    expect((await store.load('uid/../1')).streetMode.capBrl).toBe(500);
    expect(await store.load('outro')).toEqual(DEFAULT_SECURITY_SETTINGS);
    memory.data.set('nexo.security.v1.quebrado', '{');
    expect(await store.load('quebrado')).toEqual(DEFAULT_SECURITY_SETTINGS);
  });
});

describe('Modo Rua', () => {
  it('não restringe desligado nem na rede segura', () => {
    expect(evaluateStreetMode(street({ enabled: false }).streetMode, { isWifi: false, ssid: null, bssid: null }).restricted).toBe(false);
    expect(evaluateStreetMode(street().streetMode, { isWifi: true, ssid: '"Casa"', bssid: 'AA:BB:CC:DD:EE:01' }).restricted).toBe(false);
  });

  it('restringe no 4G, em rede desconhecida e sem o nome da rede', () => {
    for (const network of [
      { isWifi: false, ssid: null, bssid: null },
      { isWifi: true, ssid: 'Cafeteria', bssid: 'aa:bb:cc:dd:ee:10' },
      { isWifi: true, ssid: null, bssid: null },
      { isWifi: true, ssid: 'Casa', bssid: null },
    ]) {
      expect(evaluateStreetMode(street().streetMode, network)).toMatchObject({ restricted: true, capBrl: 200 });
    }
  });

  it('não aceita Wi-Fi com o mesmo nome em outro roteador', () => {
    const spoofed = evaluateStreetMode(street().streetMode, { isWifi: true, ssid: 'Casa', bssid: 'aa:bb:cc:dd:ee:66' });
    expect(spoofed).toMatchObject({ restricted: true, capBrl: 200 });
    expect(spoofed.reason).toContain('o roteador é outro');
  });

  it('recusa só acima do teto, com motivo', () => {
    const status = evaluateStreetMode(street().streetMode, { isWifi: true, ssid: 'Cafeteria', bssid: 'aa:bb:cc:dd:ee:10' });
    expect(streetModeRefusal(status, 200)).toBeNull();
    const refusal = streetModeRefusal(status, 200.01);
    expect(refusal).toContain('Cafeteria');
    expect(refusal).toContain('R$');
    expect(refusal).not.toContain('\u2014');
  });
});

describe('comprovante em PDF', () => {
  it('escapa o conteúdo e não inventa campos', () => {
    const html = buildReceiptHtml({
      title: 'Comprovante de transferência PIX',
      amountBrl: 1234.5,
      statusLabel: 'Em processamento',
      timestampIso: '2026-12-07T15:04:05.000Z',
      rows: [
        ['Destinatário', '<script>alert(1)</script>'],
        ['Fim a fim (E2E)', 'Disponível após a liquidação'],
      ],
    });
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('1.234,50');
    expect(html).toContain('07/12/2026');
    expect(escapeHtml(`a&b"'`)).toBe('a&amp;b&quot;&#39;');
  });

  it('dá nome previsível ao arquivo', () => {
    expect(
      receiptFileName({ title: 'x', amountBrl: 1, statusLabel: 'x', timestampIso: '2026-12-07T15:04:05.000Z', rows: [] }),
    ).toBe('comprovante-nexo-20261207150405.pdf');
  });
});

describe('voz no assistente', () => {
  it('traduz os erros e silencia o cancelamento', () => {
    expect(speechErrorMessage('aborted')).toBeNull();
    expect(speechErrorMessage('not-allowed')).toContain('microfone');
    expect(speechErrorMessage('codigo-novo')).toBe('Não consegui entender o áudio. Tente de novo.');
  });
});
