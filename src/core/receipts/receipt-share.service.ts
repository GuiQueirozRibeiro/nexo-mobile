/**
 * Gera o PDF do comprovante no aparelho e abre o compartilhamento nativo.
 */

import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { type Either, left, right } from '../either/either';
import { type Failure, ValidationFailure } from '../errors/failures';
import { type ReceiptDocument, buildReceiptHtml, receiptFileName } from './receipt-document';

export async function shareReceiptPdf(doc: ReceiptDocument): Promise<Either<Failure, true>> {
  try {
    if (!(await Sharing.isAvailableAsync())) {
      return left(new ValidationFailure('Compartilhamento indisponível neste aparelho.'));
    }
    const { uri } = await Print.printToFileAsync({ html: buildReceiptHtml(doc), base64: false });
    await Sharing.shareAsync(uri, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
      dialogTitle: receiptFileName(doc),
    });
    return right(true);
  } catch {
    return left(new ValidationFailure('Não foi possível gerar o comprovante em PDF.'));
  }
}
