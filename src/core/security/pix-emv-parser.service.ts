/**
 * Leitor de QR Code PIX (BR Code, padrão EMV do Banco Central).
 *
 * Campos usados:
 * - 26: conta do recebedor. Subcampo 01 = chave PIX (QR estático);
 *       subcampo 25 = endereço do payload (QR dinâmico).
 * - 54: valor (opcional no QR estático).
 * - 59 / 60: nome e cidade do recebedor.
 * - 62: dados adicionais. Subcampo 05 = identificador da transação (txid).
 * - 63: CRC16 de todo o conteúdo.
 *
 * O CRC é conferido: um código adulterado ou lido pela metade é recusado.
 * Nenhum campo é preenchido com texto presumido; o que o código não traz fica vazio.
 */

export type PixCodeKind = 'STATIC_QR' | 'DYNAMIC_QR' | 'RAW_KEY';

export interface ParsedPixQrCode {
  readonly isValid: boolean;
  readonly rawPayload: string;
  readonly kind?: PixCodeKind;
  readonly merchantName?: string;
  readonly merchantCity?: string;
  readonly amount?: number;
  readonly pixKey?: string;
  /** Endereço do payload em QR dinâmico (sem o prefixo https://). */
  readonly dynamicUrl?: string;
  readonly txId?: string;
  readonly error?: string;
}

interface TlvField {
  readonly tag: string;
  readonly value: string;
}

/** CRC-16/CCITT-FALSE (polinômio 0x1021, valor inicial 0xFFFF), como exige o BR Code. */
export function crc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let index = 0; index < input.length; index += 1) {
    crc ^= (input.charCodeAt(index) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Lê uma sequência TLV. Devolve `null` se algum tamanho não bater com o conteúdo. */
function readTlv(payload: string): readonly TlvField[] | null {
  const fields: TlvField[] = [];
  let index = 0;
  while (index < payload.length) {
    const tag = payload.slice(index, index + 2);
    const lengthText = payload.slice(index + 2, index + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lengthText)) {
      return null;
    }
    const length = Number(lengthText);
    const value = payload.slice(index + 4, index + 4 + length);
    if (value.length !== length) {
      return null;
    }
    fields.push({ tag, value });
    index += 4 + length;
  }
  return fields;
}

function findValue(fields: readonly TlvField[], tag: string): string | undefined {
  return fields.find((field) => field.tag === tag)?.value;
}

function invalid(rawPayload: string, error: string): ParsedPixQrCode {
  return { isValid: false, rawPayload, error };
}

export class PixEmvParserService {
  /**
   * Interpreta um QR Code PIX, um código Copia e Cola ou uma chave digitada.
   */
  public static parse(payload: string): ParsedPixQrCode {
    const clean = payload.trim();
    if (!clean) {
      return invalid(payload, 'Código vazio.');
    }

    if (clean.startsWith('000201')) {
      return PixEmvParserService._parseBrCode(clean);
    }

    // Um endereço solto não é um código PIX: o QR dinâmico também é um BR Code.
    if (/^https?:\/\//i.test(clean)) {
      return invalid(clean, 'Este QR Code não é um código PIX.');
    }

    return { isValid: true, rawPayload: clean, kind: 'RAW_KEY', pixKey: clean };
  }

  private static _parseBrCode(code: string): ParsedPixQrCode {
    const crcIndex = code.length - 8;
    if (crcIndex < 0 || code.slice(crcIndex, crcIndex + 4) !== '6304') {
      return invalid(code, 'Código PIX incompleto.');
    }
    const informedCrc = code.slice(-4).toUpperCase();
    if (crc16Ccitt(code.slice(0, -4)) !== informedCrc) {
      return invalid(code, 'Código PIX corrompido. Leia o QR Code novamente.');
    }

    const fields = readTlv(code);
    if (!fields) {
      return invalid(code, 'Código PIX malformado.');
    }

    // A conta do recebedor fica entre os campos 26 e 51; vale o que declara o arranjo PIX.
    let pixKey: string | undefined;
    let dynamicUrl: string | undefined;
    for (const field of fields) {
      const tagNumber = Number(field.tag);
      if (tagNumber < 26 || tagNumber > 51) continue;
      const subFields = readTlv(field.value);
      if (!subFields) continue;
      if ((findValue(subFields, '00') ?? '').toLowerCase() !== 'br.gov.bcb.pix') continue;
      pixKey = findValue(subFields, '01');
      dynamicUrl = findValue(subFields, '25');
    }

    if (!pixKey && !dynamicUrl) {
      return invalid(code, 'Este QR Code não é um código PIX.');
    }

    const rawAmount = findValue(fields, '54');
    const parsedAmount = rawAmount !== undefined ? Number(rawAmount) : Number.NaN;

    const additional = findValue(fields, '62');
    const additionalFields = additional ? readTlv(additional) : null;
    const txId = additionalFields ? findValue(additionalFields, '05') : undefined;

    return {
      isValid: true,
      rawPayload: code,
      kind: pixKey ? 'STATIC_QR' : 'DYNAMIC_QR',
      merchantName: findValue(fields, '59'),
      merchantCity: findValue(fields, '60'),
      amount: Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : undefined,
      pixKey,
      dynamicUrl,
      txId: txId && txId !== '***' ? txId : undefined,
    };
  }
}
