/**
 * Leitura e validação de boletos no padrão Febraban.
 *
 * Aceita três formatos de entrada:
 * - linha digitável de boleto bancário (47 dígitos);
 * - linha digitável de arrecadação, como água, luz e tributos (48 dígitos);
 * - código de barras lido pela câmera (44 dígitos), de qualquer um dos dois tipos.
 *
 * Valor e vencimento saem do próprio código. Nenhum dado é presumido: quando o
 * boleto não traz valor (boleto em aberto) ou vencimento, o campo fica `null`.
 * Todos os dígitos verificadores são conferidos; um código com erro de digitação
 * é recusado.
 */

export type BoletoKind = 'BANK_SLIP' | 'UTILITY_BILL';

export interface ParsedBoleto {
  readonly kind: BoletoKind;
  /** Código de barras com 44 dígitos. */
  readonly barcode: string;
  /** Linha digitável só com dígitos (47 ou 48). */
  readonly digitableLine: string;
  /** Valor em reais. `null` quando o boleto não informa valor. */
  readonly amount: number | null;
  /** Vencimento (AAAA-MM-DD). `null` quando não informado. */
  readonly dueDateIso: string | null;
  /** Código de compensação do banco emissor (somente boleto bancário). */
  readonly bankCode: string | null;
}

export type BoletoParseResult =
  | { readonly ok: true; readonly boleto: ParsedBoleto }
  | { readonly ok: false; readonly error: string };

const DAY_MS = 86_400_000;
/** Data-base do fator de vencimento: 07/10/1997. */
const FACTOR_BASE_MS = Date.UTC(1997, 9, 7);
/** Em 22/02/2025 o fator voltou a 1000 (o ciclo anterior terminou em 9999). */
const FACTOR_ROLLOVER_MS = Date.UTC(2025, 1, 22);

/** Módulo 10: pesos 2 e 1 alternados da direita para a esquerda, somando os algarismos. */
export function mod10(digits: string): number {
  let sum = 0;
  let weight = 2;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    const product = Number(digits[index]) * weight;
    sum += product > 9 ? product - 9 : product;
    weight = weight === 2 ? 1 : 2;
  }
  return (10 - (sum % 10)) % 10;
}

function mod11Sum(digits: string): number {
  let sum = 0;
  let weight = 2;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    sum += Number(digits[index]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  return sum;
}

/** Módulo 11 do boleto bancário: resultado 0, 10 ou 11 vira 1. */
export function mod11BankSlip(digits: string): number {
  const result = 11 - (mod11Sum(digits) % 11);
  return result === 0 || result === 10 || result === 11 ? 1 : result;
}

/** Módulo 11 da arrecadação: resto 0 ou 1 vira 0. */
export function mod11Utility(digits: string): number {
  const remainder = mod11Sum(digits) % 11;
  return remainder === 0 || remainder === 1 ? 0 : 11 - remainder;
}

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Converte o fator de vencimento em data.
 * Um mesmo fator existe nos dois ciclos (antes e depois de 22/02/2025); vale a
 * data mais próxima de hoje.
 */
export function dueDateFromFactor(factor: number, nowMs: number): string | null {
  if (!Number.isInteger(factor) || factor < 1000) {
    return null;
  }
  const firstCycle = FACTOR_BASE_MS + factor * DAY_MS;
  const secondCycle = FACTOR_ROLLOVER_MS + (factor - 1000) * DAY_MS;
  return Math.abs(secondCycle - nowMs) < Math.abs(firstCycle - nowMs)
    ? toIsoDate(secondCycle)
    : toIsoDate(firstCycle);
}

function amountFromDigits(digits: string): number | null {
  const cents = Number(digits);
  return Number.isSafeInteger(cents) && cents > 0 ? cents / 100 : null;
}

// ---------------------------------------------------------------------------
// Boleto bancário
// ---------------------------------------------------------------------------

function bankSlipLineToBarcode(line: string): string {
  return (
    line.slice(0, 4) +
    line.slice(32, 33) +
    line.slice(33, 47) +
    line.slice(4, 9) +
    line.slice(10, 20) +
    line.slice(21, 31)
  );
}

function bankSlipBarcodeToLine(barcode: string): string {
  const field1 = barcode.slice(0, 4) + barcode.slice(19, 24);
  const field2 = barcode.slice(24, 34);
  const field3 = barcode.slice(34, 44);
  return (
    field1 +
    String(mod10(field1)) +
    field2 +
    String(mod10(field2)) +
    field3 +
    String(mod10(field3)) +
    barcode.slice(4, 5) +
    barcode.slice(5, 19)
  );
}

function parseBankSlipBarcode(
  barcode: string,
  line: string,
  nowMs: number,
): BoletoParseResult {
  const expectedDv = mod11BankSlip(barcode.slice(0, 4) + barcode.slice(5));
  if (Number(barcode[4]) !== expectedDv) {
    return { ok: false, error: 'Código do boleto inválido. Confira os números.' };
  }
  return {
    ok: true,
    boleto: {
      kind: 'BANK_SLIP',
      barcode,
      digitableLine: line,
      amount: amountFromDigits(barcode.slice(9, 19)),
      dueDateIso: dueDateFromFactor(Number(barcode.slice(5, 9)), nowMs),
      bankCode: barcode.slice(0, 3),
    },
  };
}

function parseBankSlipLine(line: string, nowMs: number): BoletoParseResult {
  const fields: readonly (readonly [string, string])[] = [
    [line.slice(0, 9), line.slice(9, 10)],
    [line.slice(10, 20), line.slice(20, 21)],
    [line.slice(21, 31), line.slice(31, 32)],
  ];
  for (const [body, dv] of fields) {
    if (mod10(body) !== Number(dv)) {
      return { ok: false, error: 'Linha digitável inválida. Confira os números.' };
    }
  }
  return parseBankSlipBarcode(bankSlipLineToBarcode(line), line, nowMs);
}

// ---------------------------------------------------------------------------
// Arrecadação (contas de consumo e tributos)
// ---------------------------------------------------------------------------

function utilityDv(digits: string, valueTypeDigit: string): number | null {
  if (valueTypeDigit === '6' || valueTypeDigit === '7') return mod10(digits);
  if (valueTypeDigit === '8' || valueTypeDigit === '9') return mod11Utility(digits);
  return null;
}

function utilityBarcodeToLine(barcode: string): string | null {
  let line = '';
  for (let block = 0; block < 4; block += 1) {
    const body = barcode.slice(block * 11, block * 11 + 11);
    const dv = utilityDv(body, barcode.charAt(2));
    if (dv === null) return null;
    line += body + String(dv);
  }
  return line;
}

function parseUtilityBarcode(barcode: string, line: string): BoletoParseResult {
  const valueType = barcode.charAt(2);
  const expectedDv = utilityDv(barcode.slice(0, 3) + barcode.slice(4), valueType);
  if (expectedDv === null || Number(barcode[3]) !== expectedDv) {
    return { ok: false, error: 'Código da conta inválido. Confira os números.' };
  }
  // Só os tipos 6 e 8 trazem valor em reais; 7 e 9 trazem quantidade de moeda de referência.
  const hasBrlAmount = valueType === '6' || valueType === '8';
  return {
    ok: true,
    boleto: {
      kind: 'UTILITY_BILL',
      barcode,
      digitableLine: line,
      amount: hasBrlAmount ? amountFromDigits(barcode.slice(4, 15)) : null,
      dueDateIso: null,
      bankCode: null,
    },
  };
}

function parseUtilityLine(line: string): BoletoParseResult {
  const valueType = line.charAt(2);
  let barcode = '';
  for (let block = 0; block < 4; block += 1) {
    const body = line.slice(block * 12, block * 12 + 11);
    const dv = line.charAt(block * 12 + 11);
    if (utilityDv(body, valueType) !== Number(dv)) {
      return { ok: false, error: 'Linha digitável inválida. Confira os números.' };
    }
    barcode += body;
  }
  return parseUtilityBarcode(barcode, line);
}

// ---------------------------------------------------------------------------
// Entrada única
// ---------------------------------------------------------------------------

export class BoletoParserService {
  public static parse(input: string, now: Date = new Date()): BoletoParseResult {
    const digits = input.replace(/\D/g, '');
    const nowMs = now.getTime();

    if (digits.length === 47) {
      return parseBankSlipLine(digits, nowMs);
    }
    if (digits.length === 48 && digits.startsWith('8')) {
      return parseUtilityLine(digits);
    }
    if (digits.length === 44) {
      if (digits.startsWith('8')) {
        const line = utilityBarcodeToLine(digits);
        return line
          ? parseUtilityBarcode(digits, line)
          : { ok: false, error: 'Código da conta inválido. Confira os números.' };
      }
      return parseBankSlipBarcode(digits, bankSlipBarcodeToLine(digits), nowMs);
    }

    return {
      ok: false,
      error:
        'Informe os 47 dígitos do boleto ou os 48 dígitos da conta de consumo.',
    };
  }
}
