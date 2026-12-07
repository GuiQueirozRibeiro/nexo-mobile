/**
 * Comprovante em PDF: monta o HTML (testável sem o aparelho) e compartilha o
 * arquivo gerado pelo `expo-print`.
 *
 * O comprovante mostra só o que o servidor devolveu. Campos ausentes aparecem
 * como "Disponível após a liquidação", nunca com valor inventado.
 */

export interface ReceiptDocument {
  /** Ex.: "Comprovante de transferência PIX". */
  readonly title: string;
  readonly amountBrl: number;
  readonly statusLabel: string;
  readonly timestampIso: string;
  /** Pares rótulo/valor na ordem em que aparecem. */
  readonly rows: readonly (readonly [string, string])[];
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

export function formatReceiptDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function receiptFileName(doc: ReceiptDocument): string {
  const stamp = doc.timestampIso.replace(/[^0-9]/g, '').slice(0, 14) || 'agora';
  return `comprovante-nexo-${stamp}.pdf`;
}

export function buildReceiptHtml(doc: ReceiptDocument): string {
  const amount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    doc.amountBrl,
  );
  const rows = doc.rows
    .map(
      ([label, value]) =>
        `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(doc.title)}</title>
<style>
  body { font-family: -apple-system, Roboto, Helvetica, Arial, sans-serif; color: #111827; margin: 32px; }
  .brand { color: #ff5500; font-weight: 800; letter-spacing: 2px; font-size: 14px; }
  h1 { font-size: 18px; margin: 4px 0 24px; }
  .amount { font-size: 32px; font-weight: 800; margin: 0; }
  .status { color: #4b5563; margin: 4px 0 24px; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; color: #6b7280; font-weight: 500; padding: 10px 0; width: 40%; vertical-align: top; }
  td { padding: 10px 0; word-break: break-all; }
  tr { border-bottom: 1px solid #e5e7eb; }
  footer { margin-top: 32px; color: #9ca3af; font-size: 11px; }
</style></head>
<body>
  <div class="brand">NEXO FINANCE</div>
  <h1>${escapeHtml(doc.title)}</h1>
  <p class="amount">${escapeHtml(amount)}</p>
  <p class="status">${escapeHtml(doc.statusLabel)} · ${escapeHtml(formatReceiptDate(doc.timestampIso))}</p>
  <table>${rows}</table>
  <footer>Comprovante gerado pelo aplicativo Nexo Finance com os dados devolvidos pela instituição de pagamento (Asaas).</footer>
</body></html>`;
}
