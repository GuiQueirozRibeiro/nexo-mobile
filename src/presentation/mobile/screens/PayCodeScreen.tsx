/**
 * PayCodeScreen.tsx: pagamento de QR Code PIX ou de boleto.
 *
 * 1. Consulta os dados reais do código no servidor (recebedor, valor do dia,
 *    vencimento, se pode ser pago).
 * 2. Mostra o que será pago. O valor só é editável quando o próprio código
 *    permite valor livre.
 * 3. Pede biometria e envia. O servidor consulta o código de novo e aplica os
 *    limites antes de pagar; o valor exibido aqui nunca é a palavra final.
 * 4. Mostra a situação devolvida pelo gateway.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BiometricSecurityService } from '../../../core';
import { shareReceiptPdf } from '../../../core/receipts/receipt-share.service';
import type {
  MobileBillSimulation,
  MobileDecodedQr,
  MobilePaymentResult,
  NexoBffApiDataSource,
} from '../../../data';

export type PayCodeTarget =
  | { readonly kind: 'PIX_QR'; readonly payload: string }
  | { readonly kind: 'BILL'; readonly digitableLine: string };

interface PayCodeScreenProps {
  readonly bffClient: NexoBffApiDataSource;
  readonly target: PayCodeTarget;
  readonly onBack: () => void;
  readonly onPaid: () => void;
  /** Modo Rua: devolve a recusa para o valor, ou `null` quando pode seguir. */
  readonly checkStreetMode: (amountBrl: number) => Promise<string | null>;
}

interface CodeDetails {
  readonly rows: readonly (readonly [string, string])[];
  /** Valor informado pelo gateway. Zero quando o código não traz valor. */
  readonly amount: number;
  readonly amountEditable: boolean;
  readonly blockedReason: string | null;
  readonly recipientLabel: string;
}

const formatCurrency = (val: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

const formatDate = (iso: string): string => {
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
};

function createIdempotencyKey(): string {
  let key = '';
  for (let index = 0; index < 32; index += 1) {
    key += Math.floor(Math.random() * 16).toString(16);
  }
  return key;
}

function detailsFromQr(qr: MobileDecodedQr): CodeDetails {
  const rows: (readonly [string, string])[] = [];
  if (qr.receiverName) rows.push(['Recebedor', qr.receiverName]);
  if (qr.receiverDocument) rows.push(['Documento', qr.receiverDocument]);
  if (qr.receiverInstitution) rows.push(['Instituição', qr.receiverInstitution]);
  if (qr.pixKey) rows.push(['Chave PIX', qr.pixKey]);
  if (qr.dueDate) rows.push(['Vencimento', formatDate(qr.dueDate)]);
  if (qr.description) rows.push(['Descrição', qr.description]);
  return {
    rows,
    amount: qr.totalValue,
    amountEditable: qr.canBePaidWithDifferentValue || qr.totalValue <= 0,
    blockedReason: qr.canBePaid
      ? null
      : (qr.cannotBePaidReason ?? 'Este QR Code não pode ser pago.'),
    recipientLabel: qr.receiverName ?? qr.pixKey ?? 'recebedor do QR Code',
  };
}

function detailsFromBill(bill: MobileBillSimulation): CodeDetails {
  const rows: (readonly [string, string])[] = [];
  const beneficiary = bill.beneficiaryName ?? bill.companyName;
  if (beneficiary) rows.push(['Beneficiário', beneficiary]);
  if (bill.dueDate) {
    rows.push(['Vencimento', `${formatDate(bill.dueDate)}${bill.isOverdue ? ' (vencido)' : ''}`]);
  }
  if (bill.originalValue !== null && bill.originalValue !== bill.value) {
    rows.push(['Valor original', formatCurrency(bill.originalValue)]);
  }
  if (bill.fee > 0) rows.push(['Tarifa', formatCurrency(bill.fee)]);
  return {
    rows,
    amount: bill.value,
    amountEditable: bill.allowChangeValue,
    blockedReason: null,
    recipientLabel: beneficiary ?? 'beneficiário do boleto',
  };
}

export const PayCodeScreen: React.FC<PayCodeScreenProps> = ({
  bffClient,
  target,
  onBack,
  onPaid,
  checkStreetMode,
}) => {
  const [details, setDetails] = useState<CodeDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amountRaw, setAmountRaw] = useState('');
  const [isPaying, setIsPaying] = useState(false);
  const [result, setResult] = useState<MobilePaymentResult | null>(null);
  const [paidAmount, setPaidAmount] = useState(0);
  const [paidAtIso, setPaidAtIso] = useState('');

  const biometricService = React.useMemo(() => new BiometricSecurityService(), []);
  const idempotencyKeyRef = useRef(createIdempotencyKey());

  const isPix = target.kind === 'PIX_QR';
  const code = target.kind === 'PIX_QR' ? target.payload : target.digitableLine;

  useEffect(() => {
    let isMounted = true;
    const load = async () => {
      const loaded =
        target.kind === 'PIX_QR'
          ? (await bffClient.decodePixQr(target.payload)).map(detailsFromQr)
          : (await bffClient.simulateBill(target.digitableLine)).map(detailsFromBill);
      if (!isMounted) return;
      if (loaded.isRight()) {
        setDetails(loaded.value);
        if (loaded.value.amount > 0) {
          setAmountRaw(String(Math.round(loaded.value.amount * 100)));
        }
      } else {
        setLoadError(loaded.value.message);
      }
    };
    void load();
    return () => {
      isMounted = false;
    };
    // O alvo não muda durante a vida da tela.
  }, [bffClient, code, target]);

  const amountDigits = amountRaw.replace(/\D/g, '');
  const amount = amountDigits ? parseInt(amountDigits, 10) / 100 : 0;

  const handlePay = async () => {
    if (!details || details.blockedReason || amount <= 0 || isPaying) return;

    const streetRefusal = await checkStreetMode(amount);
    if (streetRefusal) {
      Alert.alert('Modo Rua ligado', streetRefusal);
      return;
    }

    const authResult = await biometricService.authenticatePixTransfer({
      amountFormatted: formatCurrency(amount),
      recipientName: details.recipientLabel,
      operationLabel: isPix ? 'pagamento PIX' : 'pagamento do boleto',
    });
    if (authResult.isLeft()) {
      Alert.alert('Autenticação recusada', authResult.value.message);
      return;
    }

    setIsPaying(true);
    const customAmount = details.amountEditable ? amount : null;
    const payment =
      target.kind === 'PIX_QR'
        ? await bffClient.payPixQr({
            payload: target.payload,
            amount: customAmount,
            idempotencyKey: idempotencyKeyRef.current,
          })
        : await bffClient.payBill({
            identificationField: target.digitableLine,
            amount: customAmount,
            idempotencyKey: idempotencyKeyRef.current,
          });
    setIsPaying(false);

    if (payment.isLeft()) {
      Alert.alert('Pagamento não realizado', payment.value.message);
      return;
    }
    setPaidAmount(amount);
    setPaidAtIso(new Date().toISOString());
    setResult(payment.value);
    onPaid();
  };

  const title = isPix ? 'Pagar QR Code PIX' : 'Pagar boleto';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>{title}</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!details && !loadError && (
          <View style={styles.card}>
            <ActivityIndicator color="#ff5500" />
            <Text style={styles.muted}>Consultando os dados do código...</Text>
          </View>
        )}

        {loadError && (
          <View style={styles.card}>
            <Text style={styles.label}>NÃO FOI POSSÍVEL CONSULTAR</Text>
            <Text style={styles.value}>{loadError}</Text>
            <Text style={styles.muted}>Nada foi pago.</Text>
          </View>
        )}

        {result && (
          <View style={styles.card}>
            <Text style={styles.label}>
              {result.status === 'DONE' || result.status === 'PAID'
                ? 'PAGAMENTO CONCLUÍDO'
                : 'PAGAMENTO EM PROCESSAMENTO'}
            </Text>
            <Text style={styles.amount}>{formatCurrency(paidAmount)}</Text>
            <Text style={styles.muted}>Situação no Asaas: {result.status}</Text>
            <Text style={styles.muted} selectable>
              Identificador: {result.paymentId}
            </Text>
            {isPix && (
              <Text style={styles.muted} selectable>
                Fim a fim (E2E): {result.endToEndId ?? 'disponível após a liquidação'}
              </Text>
            )}
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => {
                const settled = result.status === 'DONE' || result.status === 'PAID';
                void shareReceiptPdf({
                  title: isPix ? 'Comprovante de pagamento PIX' : 'Comprovante de pagamento de boleto',
                  amountBrl: paidAmount,
                  statusLabel: settled ? 'Pagamento concluído' : 'Pagamento em processamento',
                  timestampIso: paidAtIso,
                  rows: [
                    ...(details?.rows ?? []),
                    ...(isPix ? [] : ([['Linha digitável', code]] as const)),
                    ['Situação no Asaas', result.status],
                    ['Identificador', result.paymentId],
                    ...(isPix
                      ? ([['Fim a fim (E2E)', result.endToEndId ?? 'Disponível após a liquidação']] as const)
                      : []),
                  ],
                }).then((shared) => {
                  if (shared.isLeft()) Alert.alert('Comprovante', shared.value.message);
                });
              }}
            >
              <Text style={styles.secondaryButtonText}>Compartilhar comprovante (PDF)</Text>
            </TouchableOpacity>
            {result.receiptUrl && (
              <TouchableOpacity
                style={styles.secondaryButton}
                onPress={() => void Linking.openURL(result.receiptUrl ?? '')}
              >
                <Text style={styles.secondaryButtonText}>Abrir comprovante do Asaas</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.primaryButton} onPress={onBack}>
              <Text style={styles.primaryButtonText}>Voltar ao início</Text>
            </TouchableOpacity>
          </View>
        )}

        {details && !result && (
          <>
            <View style={styles.card}>
              <Text style={styles.label}>VALOR</Text>
              {details.amountEditable ? (
                <TextInput
                  style={styles.amountInput}
                  placeholder="R$ 0,00"
                  placeholderTextColor="#4b5563"
                  keyboardType="numeric"
                  value={amountDigits ? formatCurrency(amount) : ''}
                  onChangeText={(value) => {
                    setAmountRaw(value);
                    idempotencyKeyRef.current = createIdempotencyKey();
                  }}
                />
              ) : (
                <Text style={styles.amount}>{formatCurrency(amount)}</Text>
              )}
              <Text style={styles.muted}>
                {details.amountEditable
                  ? 'Este código aceita valor informado por você.'
                  : 'Valor definido pelo código, consultado agora.'}
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.label}>DADOS DO PAGAMENTO</Text>
              {details.rows.length === 0 && (
                <Text style={styles.muted}>O gateway não informou outros dados.</Text>
              )}
              {details.rows.map(([rowLabel, rowValue]) => (
                <View key={rowLabel} style={styles.row}>
                  <Text style={styles.rowLabel}>{rowLabel}</Text>
                  <Text style={styles.rowValue} selectable>
                    {rowValue}
                  </Text>
                </View>
              ))}
            </View>

            {details.blockedReason ? (
              <View style={styles.card}>
                <Text style={styles.label}>NÃO PODE SER PAGO</Text>
                <Text style={styles.value}>{details.blockedReason}</Text>
              </View>
            ) : (
              <TouchableOpacity
                style={[styles.primaryButton, (amount <= 0 || isPaying) && styles.disabled]}
                onPress={() => void handlePay()}
                disabled={amount <= 0 || isPaying}
                activeOpacity={0.8}
              >
                {isPaying ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.primaryButtonText}>
                    Pagar {amount > 0 ? formatCurrency(amount) : ''} com biometria
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0c0e' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderColor: '#1f242d',
  },
  backButton: { paddingVertical: 6, paddingHorizontal: 8 },
  backButtonText: { color: '#9ca3af', fontSize: 14, fontWeight: '500' },
  topBarTitle: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  content: { padding: 16, gap: 14 },
  card: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 18,
    padding: 18,
    gap: 8,
  },
  label: { color: '#ff5500', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  value: { color: '#ffffff', fontSize: 14, lineHeight: 20 },
  muted: { color: '#8e929a', fontSize: 12, lineHeight: 18 },
  amount: { color: '#ffffff', fontSize: 30, fontWeight: '700' },
  amountInput: { color: '#ffffff', fontSize: 30, fontWeight: '700', paddingVertical: 4 },
  row: { gap: 2, paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#1d212b' },
  rowLabel: { color: '#8e929a', fontSize: 11 },
  rowValue: { color: '#ffffff', fontSize: 14 },
  primaryButton: {
    backgroundColor: '#ff5500',
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#2a303c',
    borderRadius: 16,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryButtonText: { color: '#d1d5db', fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.4 },
});
