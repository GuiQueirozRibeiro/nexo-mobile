import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NexoBffApiDataSource,
  parseMobileCreditCards,
  parseMobilePreferences,
} from '../index';

const BASE = 'https://bff.test';

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('respostas do BFF (Bloco 5)', () => {
  it('lê cartões e ignora itens inválidos', () => {
    expect(
      parseMobileCreditCards([
        { id: 'c1', cardName: 'Nubank', usedAmount: 100, totalLimit: 1000, closingDay: 3, dueDay: 10, invoiceStatus: 'PAID' },
        { cardName: 'sem id' },
        null,
      ]),
    ).toEqual([
      {
        id: 'c1',
        cardName: 'Nubank',
        institution: '',
        lastFourDigits: '',
        brand: '',
        usedAmount: 100,
        totalLimit: 1000,
        closingDay: 3,
        dueDay: 10,
        invoiceStatus: 'PAID',
      },
    ]);
    expect(parseMobileCreditCards(undefined)).toEqual([]);
  });

  it('lê preferências e aumento agendado', () => {
    const prefs = parseMobilePreferences({
      serverLimits: {
        day: { perTransferBrl: 500, dailyBrl: 1000 },
        night: { perTransferBrl: 100, dailyBrl: 200 },
        nightStartHour: 20,
        nightEndHour: 6,
      },
      preferences: {
        dayDailyLimitBrl: 300,
        nightDailyLimitBrl: null,
        emailReceipts: true,
        pendingDay: { valueBrl: 800, effectiveAtIso: '2026-12-08T15:00:00Z' },
        pendingNight: null,
      },
    });
    expect(prefs).toMatchObject({
      dayDailyLimitBrl: 300,
      nightDailyLimitBrl: null,
      emailReceipts: true,
      pendingDay: { valueBrl: 800 },
      pendingNight: null,
      serverLimits: { night: { dailyBrl: 200 }, nightStartHour: 20 },
    });
    expect(parseMobilePreferences({})).toBeNull();
  });

  it('envia PUT de preferências com o token e devolve o erro real', async () => {
    const client = new NexoBffApiDataSource(async () => 'tok', BASE);
    const fetchMock = mockFetch(422, { error: 'Limite inválido.' });
    const result = await client.updatePreferences({ dayDailyLimitBrl: 10, nightDailyLimitBrl: null, emailReceipts: false });
    expect(result.isLeft() && result.value.message).toBe('Limite inválido.');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/preferences`);
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('cadastra e descadastra aparelho', async () => {
    const client = new NexoBffApiDataSource(async () => 'tok', BASE);
    const fetchMock = mockFetch(200, { registered: true });
    const token = 'ExponentPushToken[abcdefghijklmnop]';
    expect((await client.registerDevice({ expoPushToken: token, platform: 'ios', deviceName: 'iPhone' })).isRight()).toBe(true);
    expect((await client.unregisterDevice(token)).isRight()).toBe(true);
    const methods = fetchMock.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].method);
    expect(methods).toEqual(['POST', 'DELETE']);
  });

  it('sem sessão, não chama o servidor', async () => {
    const client = new NexoBffApiDataSource(async () => null, BASE);
    const fetchMock = mockFetch(200, {});
    expect((await client.fetchSavingsBoxes()).isLeft()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lista e salva caixinhas', async () => {
    const client = new NexoBffApiDataSource(async () => 'tok', BASE);
    mockFetch(200, { boxes: [{ id: 'b1', name: 'Reserva', targetBrl: 1000, savedBrl: 50 }, { nome: 'x' }] });
    const list = await client.fetchSavingsBoxes();
    expect(list.isRight() && list.value.map((b) => b.id)).toEqual(['b1']);

    mockFetch(200, { box: { id: 'b2', name: 'Viagem', targetBrl: 5000, savedBrl: 0 } });
    const saved = await client.saveSavingsBox({ id: null, name: 'Viagem', targetBrl: 5000, savedBrl: 0 });
    expect(saved.isRight() && saved.value.name).toBe('Viagem');
  });
});
