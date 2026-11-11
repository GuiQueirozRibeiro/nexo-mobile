import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AssistantChatDataSource,
  type AssistantStreamEvent,
  NexoBffApiDataSource,
  type StreamingFetch,
  parseAssistantEventLine,
} from '../index';

function streamOf(chunks: readonly string[]) {
  const encoder = new TextEncoder();
  let index = 0;
  return {
    getReader: () => ({
      read: async () =>
        index < chunks.length
          ? { done: false, value: encoder.encode(chunks[index++]) }
          : { done: true },
    }),
  };
}

const AUTH = async () => ({ Authorization: 'Bearer token' });

describe('AssistantChatDataSource', () => {
  it('interpreta eventos e ignora linhas inválidas', () => {
    expect(parseAssistantEventLine('{"type":"text","delta":"oi"}')).toEqual({
      type: 'text',
      delta: 'oi',
    });
    expect(parseAssistantEventLine('{"type":"done"}')).toEqual({ type: 'done' });
    expect(parseAssistantEventLine('lixo')).toBeNull();
    expect(parseAssistantEventLine('{"type":"action","action":{"kind":"OUTRA"}}')).toBeNull();
    expect(
      parseAssistantEventLine(
        '{"type":"action","action":{"kind":"PIX_TRANSFER","pixKey":"a@b.com","amountBrl":-5}}',
      ),
    ).toBeNull();
  });

  it('remonta linhas partidas entre pedaços da rede, inclusive acentos', async () => {
    const full =
      '{"type":"tool","name":"visao_geral"}\n{"type":"text","delta":"Você gastou "}\n{"type":"text","delta":"R$ 120,00"}\n{"type":"done"}\n';
    const bytes = new TextEncoder().encode(full);
    // Corta no meio do caractere "ê" (dois bytes) para exercitar o decodificador.
    const cut = full.indexOf('ê');
    const cutBytes = new TextEncoder().encode(full.slice(0, cut)).length + 1;
    const decoder = new TextDecoder('latin1');
    const fetchLike: StreamingFetch = async () => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => {
          const parts = [bytes.slice(0, cutBytes), bytes.slice(cutBytes)];
          let index = 0;
          return {
            read: async () =>
              index < parts.length ? { done: false, value: parts[index++] } : { done: true },
          };
        },
      },
      text: async () => decoder.decode(bytes),
    });

    const events: AssistantStreamEvent[] = [];
    const chat = new AssistantChatDataSource('https://api.test', AUTH, fetchLike);
    await chat.streamReply([{ role: 'user', text: 'oi' }], (event) => events.push(event));

    expect(events).toEqual([
      { type: 'tool', name: 'visao_geral' },
      { type: 'text', delta: 'Você gastou ' },
      { type: 'text', delta: 'R$ 120,00' },
      { type: 'done' },
    ]);
  });

  it('fecha com done quando o servidor encerra sem avisar e repassa erro HTTP', async () => {
    const silent: StreamingFetch = async () => ({
      ok: true,
      status: 200,
      body: streamOf(['{"type":"text","delta":"a"}\n']),
      text: async () => '',
    });
    const events: AssistantStreamEvent[] = [];
    await new AssistantChatDataSource('https://api.test', AUTH, silent).streamReply(
      [{ role: 'user', text: 'oi' }],
      (event) => events.push(event),
    );
    expect(events[events.length - 1]).toEqual({ type: 'done' });

    const failing: StreamingFetch = async () => ({
      ok: false,
      status: 503,
      body: null,
      text: async () => '{"error":"Assistente ainda não configurado no servidor."}',
    });
    const errors: AssistantStreamEvent[] = [];
    await new AssistantChatDataSource('https://api.test', AUTH, failing).streamReply(
      [{ role: 'user', text: 'oi' }],
      (event) => errors.push(event),
    );
    expect(errors).toEqual([
      { type: 'error', message: 'Assistente ainda não configurado no servidor.' },
    ]);
  });

  it('sem sessão não chama a rede', async () => {
    const fetchLike = vi.fn();
    const events: AssistantStreamEvent[] = [];
    await new AssistantChatDataSource(
      'https://api.test',
      async () => null,
      fetchLike as unknown as StreamingFetch,
    ).streamReply([{ role: 'user', text: 'oi' }], (event) => events.push(event));
    expect(fetchLike).not.toHaveBeenCalled();
    expect(events[0]?.type).toBe('error');
  });
});

describe('NexoBffApiDataSource', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sem sessão devolve falha sem chamar o servidor', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const client = new NexoBffApiDataSource(async () => null, 'https://api.test');
    const result = await client.executePixTransfer({
      amount: 10,
      pixKey: 'a@b.com',
      pixKeyType: 'EMAIL',
      description: 'teste',
      idempotencyKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    });
    expect(result.isLeft()).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('envia o token e repassa a recusa do servidor em vez de inventar comprovante', async () => {
    const fetchSpy = vi.fn(async () => ({
      ok: false,
      status: 422,
      json: async () => ({ error: 'Limite diário atingido. Disponível hoje: R$ 0,00.' }),
    }));
    vi.stubGlobal('fetch', fetchSpy);
    const client = new NexoBffApiDataSource(async () => 'tok', 'https://api.test');
    const result = await client.executePixTransfer({
      amount: 10,
      pixKey: 'a@b.com',
      pixKeyType: 'EMAIL',
      description: 'teste',
      idempotencyKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    });
    expect(result.isLeft()).toBe(true);
    if (result.isLeft()) expect(result.value.message).toContain('Limite diário');
    const init = (fetchSpy.mock.calls[0] as unknown as [string, { headers: Record<string, string> }])[1];
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('transferência aceita mantém o E2E vazio até a liquidação e saldo ausente é falha', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body: string }) => {
        const action = JSON.parse(init.body).action;
        return {
          ok: true,
          status: 200,
          json: async () =>
            action === 'CREATE_TRANSFER'
              ? { transferId: 'tra_123', status: 'PENDING', endToEndId: null, receiptUrl: null }
              : {},
        };
      }),
    );
    const client = new NexoBffApiDataSource(async () => 'tok', 'https://api.test');
    const transfer = await client.executePixTransfer({
      amount: 10,
      pixKey: 'a@b.com',
      pixKeyType: 'EMAIL',
      description: 'teste',
      idempotencyKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    });
    expect(transfer.isRight()).toBe(true);
    if (transfer.isRight()) {
      expect(transfer.value.transferId).toBe('tra_123');
      expect(transfer.value.endToEndId).toBeNull();
      expect(transfer.value.status).toBe('PENDING');
    }
    expect((await client.fetchAsaasBalance()).isLeft()).toBe(true);
  });
});

describe('NexoBffApiDataSource: pagamentos e alertas', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stub = (responses: Record<string, unknown>) => {
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { body?: string }) => {
        const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
        calls.push({ url, body });
        const key = body && typeof body.action === 'string' ? body.action : url;
        return { ok: true, status: 200, json: async () => responses[key] ?? {} };
      }),
    );
    return calls;
  };

  it('consulta de QR Code repassa só o que o servidor informou', async () => {
    stub({
      DECODE_PIX_QR: {
        totalValue: 25.5,
        canBePaid: true,
        canBePaidWithDifferentValue: false,
        receiverName: 'Padaria Exemplo',
      },
    });
    const client = new NexoBffApiDataSource(async () => 'tok', 'https://api.test');
    const decoded = await client.decodePixQr('000201...');
    expect(decoded.isRight()).toBe(true);
    if (decoded.isRight()) {
      expect(decoded.value.totalValue).toBe(25.5);
      expect(decoded.value.receiverName).toBe('Padaria Exemplo');
      expect(decoded.value.pixKey).toBeNull();
      expect(decoded.value.dueDate).toBeNull();
    }
  });

  it('pagamento só envia valor quando informado e exige confirmação do servidor', async () => {
    const calls = stub({
      PAY_PIX_QR: { paymentId: 'pix_1', status: 'REQUESTED' },
      PAY_BILL: { status: 'PENDING' },
    });
    const client = new NexoBffApiDataSource(async () => 'tok', 'https://api.test');

    const qr = await client.payPixQr({
      payload: '000201...',
      amount: null,
      idempotencyKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    });
    expect(qr.isRight() && qr.value.paymentId).toBe('pix_1');
    expect(calls[0]?.body).not.toHaveProperty('amount');
    expect(calls[0]?.body?.idempotencyKey).toBe('a1b2c3d4e5f60718293a4b5c6d7e8f90');

    // Resposta sem identificador do pagamento não é tratada como sucesso.
    const bill = await client.payBill({
      identificationField: '2379...',
      amount: 10,
      idempotencyKey: 'b1b2c3d4e5f60718293a4b5c6d7e8f90',
    });
    expect(bill.isLeft()).toBe(true);
    expect(calls[1]?.body?.amount).toBe(10);
  });

  it('alertas: lista do servidor, com severidade padrão segura', async () => {
    stub({
      'https://api.test/api/v1/mobile/alerts': {
        alerts: [
          { id: 'a', kind: 'DUPLICATE_CHARGE', severity: 'CRITICAL', title: 't', message: 'm', followUpQuestion: 'q' },
          { id: 'b', kind: 'PRICE_INCREASE', title: 't2', message: 'm2' },
          { semId: true },
        ],
      },
    });
    const client = new NexoBffApiDataSource(async () => 'tok', 'https://api.test');
    const alerts = await client.fetchAlerts();
    expect(alerts.isRight()).toBe(true);
    if (alerts.isRight()) {
      expect(alerts.value).toHaveLength(2);
      expect(alerts.value[1]?.severity).toBe('WARNING');
    }
  });
});
