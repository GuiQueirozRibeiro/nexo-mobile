import { describe, expect, it } from 'vitest';
import {
  BoletoParserService,
  PixEmvParserService,
  crc16Ccitt,
  dueDateFromFactor,
  mod10,
} from '../index';

const tlv = (tag: string, value: string): string =>
  `${tag}${String(value.length).padStart(2, '0')}${value}`;

/** Monta um BR Code válido, com CRC calculado, para os testes. */
function buildBrCode(params: {
  readonly account: string;
  readonly amount?: string;
  readonly name: string;
  readonly city: string;
  readonly txId?: string;
}): string {
  const body =
    tlv('00', '01') +
    tlv('26', params.account) +
    tlv('52', '0000') +
    tlv('53', '986') +
    (params.amount ? tlv('54', params.amount) : '') +
    tlv('58', 'BR') +
    tlv('59', params.name) +
    tlv('60', params.city) +
    tlv('62', tlv('05', params.txId ?? '***')) +
    '6304';
  return body + crc16Ccitt(body);
}

describe('PixEmvParserService', () => {
  it('calcula o CRC16 do padrão (valor de conferência conhecido)', () => {
    expect(crc16Ccitt('123456789')).toBe('29B1');
  });

  it('lê QR estático com chave, valor, recebedor e txid', () => {
    const code = buildBrCode({
      account: tlv('00', 'br.gov.bcb.pix') + tlv('01', 'loja@exemplo.com.br'),
      amount: '45.90',
      name: 'Loja Exemplo',
      city: 'Sao Paulo',
      txId: 'PEDIDO123',
    });
    const parsed = PixEmvParserService.parse(code);
    expect(parsed.isValid).toBe(true);
    expect(parsed.kind).toBe('STATIC_QR');
    expect(parsed.pixKey).toBe('loja@exemplo.com.br');
    expect(parsed.amount).toBe(45.9);
    expect(parsed.merchantName).toBe('Loja Exemplo');
    expect(parsed.merchantCity).toBe('Sao Paulo');
    expect(parsed.txId).toBe('PEDIDO123');
  });

  it('QR sem valor não ganha valor presumido', () => {
    const code = buildBrCode({
      account: tlv('00', 'br.gov.bcb.pix') + tlv('01', '+5561999990000'),
      name: 'Fulano',
      city: 'Brasilia',
    });
    const parsed = PixEmvParserService.parse(code);
    expect(parsed.isValid).toBe(true);
    expect(parsed.amount).toBeUndefined();
    expect(parsed.txId).toBeUndefined();
  });

  it('identifica QR dinâmico pelo endereço do payload', () => {
    const code = buildBrCode({
      account: tlv('00', 'br.gov.bcb.pix') + tlv('25', 'pix.exemplo.com/qr/v2/abc123'),
      name: 'Empresa',
      city: 'Recife',
    });
    const parsed = PixEmvParserService.parse(code);
    expect(parsed.isValid).toBe(true);
    expect(parsed.kind).toBe('DYNAMIC_QR');
    expect(parsed.pixKey).toBeUndefined();
    expect(parsed.dynamicUrl).toBe('pix.exemplo.com/qr/v2/abc123');
  });

  it('recusa código adulterado, com CRC errado ou cortado', () => {
    const valid = buildBrCode({
      account: tlv('00', 'br.gov.bcb.pix') + tlv('01', 'loja@exemplo.com.br'),
      amount: '10.00',
      name: 'Loja',
      city: 'Natal',
    });
    const tampered = valid.replace('10.00', '99.00');
    expect(PixEmvParserService.parse(tampered).isValid).toBe(false);
    expect(PixEmvParserService.parse(valid.slice(0, -10)).isValid).toBe(false);

    // Código de exemplo que o aplicativo antigo aceitava, com CRC inventado.
    const legacy =
      '00020126570014br.gov.bcb.pix0135guilherme.queiroz@eximiatech.com.br520400005303986540545.905802BR5916Eximia Tech Ltda6009Sao Paulo62070503***6304ABCD';
    expect(PixEmvParserService.parse(legacy).isValid).toBe(false);
  });

  it('recusa BR Code de outro arranjo e endereço solto', () => {
    const other = buildBrCode({
      account: tlv('00', 'com.outro.arranjo') + tlv('01', 'x'),
      name: 'Outro',
      city: 'Cidade',
    });
    expect(PixEmvParserService.parse(other).isValid).toBe(false);
    expect(PixEmvParserService.parse('https://exemplo.com/qr').isValid).toBe(false);
    expect(PixEmvParserService.parse('   ').isValid).toBe(false);
  });

  it('trata texto que não é BR Code como chave digitada', () => {
    const parsed = PixEmvParserService.parse('contato@eximiatech.com.br');
    expect(parsed.isValid).toBe(true);
    expect(parsed.kind).toBe('RAW_KEY');
    expect(parsed.pixKey).toBe('contato@eximiatech.com.br');
  });
});

describe('BoletoParserService', () => {
  const now = new Date('2026-11-10T12:00:00Z');

  it('lê boleto bancário pela linha digitável (exemplo publicado do Bradesco)', () => {
    const result = BoletoParserService.parse(
      '23793.38128 60007.827136 95000.063305 9 75520000370000',
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.boleto.kind).toBe('BANK_SLIP');
    expect(result.boleto.bankCode).toBe('237');
    expect(result.boleto.amount).toBe(3700);
    expect(result.boleto.dueDateIso).toBe('2018-06-11');
    expect(result.boleto.barcode).toBe('23799755200003700003381260007827139500006330');
  });

  it('código de barras e linha digitável do mesmo boleto dão o mesmo resultado', () => {
    const fromLine = BoletoParserService.parse(
      '00190.50095 40144.816069 06809.350314 3 37370000000100',
      now,
    );
    expect(fromLine.ok).toBe(true);
    if (!fromLine.ok) return;
    const fromBarcode = BoletoParserService.parse(fromLine.boleto.barcode, now);
    expect(fromBarcode.ok).toBe(true);
    if (!fromBarcode.ok) return;
    expect(fromBarcode.boleto).toEqual(fromLine.boleto);
    expect(fromLine.boleto.amount).toBe(1);
  });

  it('lê contas de consumo com módulo 10 e com módulo 11', () => {
    const mod10Bill = BoletoParserService.parse(
      '83640000001-1 33120138000-2 81288462711-6 08013618155-1',
    );
    expect(mod10Bill.ok && mod10Bill.boleto.kind).toBe('UTILITY_BILL');
    expect(mod10Bill.ok && mod10Bill.boleto.amount).toBe(133.12);
    expect(mod10Bill.ok && mod10Bill.boleto.dueDateIso).toBeNull();

    const mod11Bill = BoletoParserService.parse(
      '85890000460-9 52460179160-5 60759305086-5 83148300001-0',
    );
    expect(mod11Bill.ok && mod11Bill.boleto.amount).toBe(46052.46);
  });

  it('recusa linha com dígito errado, tamanho errado e a linha de teste antiga', () => {
    const wrongDigit = '23793.38128 60007.827136 95000.063305 9 75520000370001';
    expect(BoletoParserService.parse(wrongDigit).ok).toBe(false);
    expect(BoletoParserService.parse('12345').ok).toBe(false);
    expect(
      BoletoParserService.parse('03399.00014 55000.000002 00000.000003 1 95400000014990').ok,
    ).toBe(false);
  });

  it('boleto sem valor e sem vencimento não ganha dado presumido', () => {
    // Mesmo boleto do Bradesco com fator e valor zerados e dígito geral recalculado.
    const free = '3381260007827139500006330';
    const withoutDv = `2379${'0000'}${'0000000000'}${free}`;
    let found = false;
    for (let dv = 1; dv <= 9; dv += 1) {
      const barcode = `${withoutDv.slice(0, 4)}${dv}${withoutDv.slice(4)}`;
      const result = BoletoParserService.parse(barcode, now);
      if (result.ok) {
        found = true;
        expect(result.boleto.amount).toBeNull();
        expect(result.boleto.dueDateIso).toBeNull();
      }
    }
    expect(found).toBe(true);
  });

  it('fator de vencimento usa o ciclo mais próximo da data atual', () => {
    const nowMs = now.getTime();
    expect(dueDateFromFactor(1000, nowMs)).toBe('2025-02-22');
    expect(dueDateFromFactor(9999, Date.UTC(2025, 0, 10))).toBe('2025-02-21');
    expect(dueDateFromFactor(0, nowMs)).toBeNull();
    expect(mod10('237933812')).toBe(8);
  });
});
