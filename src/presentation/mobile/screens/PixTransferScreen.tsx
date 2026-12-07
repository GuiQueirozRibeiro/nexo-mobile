/**
 * PixTransferScreen.tsx: transferência PIX por chave.
 *
 * - Os limites exibidos vêm do servidor, que é quem decide se a transferência passa.
 * - A confirmação exige biometria no aparelho.
 * - O comprovante mostra apenas o que o Asaas devolveu. Se o servidor recusar ou
 *   a resposta não chegar, a tela informa o erro e não gera comprovante.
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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BiometricSecurityService, type BiometricCapability } from '../../../core';
import { type PixKeyType, PixKeyValidator } from '../../../domain';
import type { MobileTransferLimits, NexoBffApiDataSource } from '../../../data';
import { PixReceiptScreen, type PixReceiptData } from './PixReceiptScreen';

export interface PixTransferPrefill {
  readonly pixKey: string;
  readonly amount?: number;
  readonly description?: string;
  /** Nome do recebedor lido do QR Code, quando houver. */
  readonly recipientName?: string;
}

interface PixTransferScreenProps {
  readonly bffClient: NexoBffApiDataSource;
  readonly payerName: string;
  readonly prefill?: PixTransferPrefill;
  readonly onBack: () => void;
  readonly onTransferDone: () => void;
  /** Modo Rua: devolve a recusa para o valor, ou `null` quando pode seguir. */
  readonly checkStreetMode: (amountBrl: number) => Promise<string | null>;
}

const formatCurrency = (val: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

/** Identificador do pedido de transferência (32 caracteres hexadecimais). */
function createIdempotencyKey(): string {
  let key = '';
  for (let index = 0; index < 32; index += 1) {
    key += Math.floor(Math.random() * 16).toString(16);
  }
  return key;
}

export const PixTransferScreen: React.FC<PixTransferScreenProps> = ({
  bffClient,
  payerName,
  prefill,
  onBack,
  onTransferDone,
  checkStreetMode,
}) => {
  const [amountRaw, setAmountRaw] = useState(
    prefill?.amount ? String(Math.round(prefill.amount * 100)) : '',
  );
  const [pixKey, setPixKey] = useState(prefill?.pixKey ?? '');
  const [description, setDescription] = useState(prefill?.description ?? '');
  const [isLoading, setIsLoading] = useState(false);
  const [capabilities, setCapabilities] = useState<BiometricCapability | null>(null);
  const [limits, setLimits] = useState<MobileTransferLimits | null>(null);
  const [limitsError, setLimitsError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<PixReceiptData | null>(null);

  // Um identificador por pedido. Ele só muda quando o usuário altera valor ou
  // chave, então repetir o toque no mesmo pedido não gera segunda transferência.
  const idempotencyKeyRef = useRef(createIdempotencyKey());

  const biometricService = React.useMemo(
    () => new BiometricSecurityService(),
    [],
  );

  useEffect(() => {
    let isMounted = true;
    void biometricService.getCapabilities().then((cap) => {
      if (isMounted) setCapabilities(cap);
    });
    void bffClient.fetchTransferLimits().then((result) => {
      if (!isMounted) return;
      if (result.isRight()) {
        setLimits(result.value);
      } else {
        setLimitsError(result.value.message);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [biometricService, bffClient]);

  const keyValidation = PixKeyValidator.detectAndValidate(pixKey);
  // O validador do domínio não tem o tipo CNPJ: 14 dígitos só com pontuação de
  // documento são tratados aqui como CNPJ, que é como o gateway espera.
  const keyDigits = pixKey.replace(/\D/g, '');
  const looksLikeCnpj = keyDigits.length === 14 && /^[\d./-]+$/.test(pixKey.trim());
  const validKey: {
    readonly type: PixKeyType | 'CNPJ';
    readonly value: string;
  } | null = looksLikeCnpj
    ? { type: 'CNPJ', value: keyDigits }
    : keyValidation.isRight()
      ? keyValidation.value
      : null;

  const amountDigits = amountRaw.replace(/\D/g, '');
  const currentAmount = amountDigits ? parseInt(amountDigits, 10) / 100 : 0;

  const availableToday =
    limits && limits.spentTodayBrl !== null
      ? Math.max(0, limits.dailyBrl - limits.spentTodayBrl)
      : null;
  const exceedsLimit = limits !== null && currentAmount > limits.perTransferBrl;

  const handleConfirmPix = async () => {
    if (!validKey || currentAmount <= 0 || isLoading) return;

    const streetRefusal = await checkStreetMode(currentAmount);
    if (streetRefusal) {
      Alert.alert('Modo Rua ligado', streetRefusal);
      return;
    }

    const authResult = await biometricService.authenticatePixTransfer({
      amountFormatted: formatCurrency(currentAmount),
      recipientName: validKey.value,
    });
    if (authResult.isLeft()) {
      Alert.alert('Autenticação recusada', authResult.value.message);
      return;
    }

    setIsLoading(true);
    const transferResult = await bffClient.executePixTransfer({
      amount: currentAmount,
      pixKey: validKey.value,
      pixKeyType: validKey.type,
      description: description.trim() || 'Transferência PIX Nexo',
      idempotencyKey: idempotencyKeyRef.current,
    });
    setIsLoading(false);

    if (transferResult.isLeft()) {
      Alert.alert('Transferência não realizada', transferResult.value.message);
      return;
    }

    setReceipt({
      transferId: transferResult.value.transferId,
      endToEndId: transferResult.value.endToEndId,
      status: transferResult.value.status,
      receiptUrl: transferResult.value.receiptUrl,
      amount: currentAmount,
      recipientName: prefill?.recipientName ?? null,
      recipientKey: validKey.value,
      payerName,
      timestampIso: new Date().toISOString(),
      description: description.trim() || undefined,
    });
    onTransferDone();
  };

  if (receipt) {
    return (
      <PixReceiptScreen
        receipt={receipt}
        onClose={() => {
          setReceipt(null);
          onBack();
        }}
      />
    );
  }

  const canSubmit = validKey !== null && currentAmount > 0 && !isLoading && !exceedsLimit;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Transferência PIX</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.inputLabel}>LIMITES AGORA</Text>
          {limits ? (
            <Text style={styles.scheduleSubText}>
              Por transferência: {formatCurrency(limits.perTransferBrl)}
              {'\n'}
              Disponível hoje:{' '}
              {availableToday === null ? 'não informado' : formatCurrency(availableToday)} de{' '}
              {formatCurrency(limits.dailyBrl)}
            </Text>
          ) : (
            <Text style={styles.scheduleSubText}>
              {limitsError ?? 'Consultando limites no servidor...'}
            </Text>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.inputLabel}>VALOR</Text>
          <TextInput
            style={styles.amountInput}
            placeholder="R$ 0,00"
            placeholderTextColor="#4b5563"
            keyboardType="numeric"
            value={amountDigits ? formatCurrency(currentAmount) : ''}
            onChangeText={(value) => {
              setAmountRaw(value);
              idempotencyKeyRef.current = createIdempotencyKey();
            }}
          />
          {exceedsLimit && limits && (
            <Text style={styles.scheduleSubText}>
              Acima do limite por transferência neste horário (
              {formatCurrency(limits.perTransferBrl)}).
            </Text>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.labelRow}>
            <Text style={styles.inputLabel}>CHAVE PIX DO DESTINATÁRIO</Text>
            {validKey && <Text style={styles.validKeyBadge}>✓ {validKey.type}</Text>}
          </View>
          <TextInput
            style={styles.textInput}
            placeholder="CPF, CNPJ, e-mail, telefone ou chave aleatória"
            placeholderTextColor="#4b5563"
            autoCapitalize="none"
            autoCorrect={false}
            value={pixKey}
            onChangeText={(value) => {
              setPixKey(value);
              idempotencyKeyRef.current = createIdempotencyKey();
            }}
          />
          {prefill?.recipientName && (
            <Text style={styles.scheduleSubText}>
              Recebedor informado no QR Code: {prefill.recipientName}
            </Text>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.inputLabel}>IDENTIFICAÇÃO (OPCIONAL)</Text>
          <TextInput
            style={styles.textInput}
            placeholder="Ex.: aluguel, almoço, serviço"
            placeholderTextColor="#4b5563"
            maxLength={140}
            value={description}
            onChangeText={setDescription}
          />
        </View>

        <View style={styles.securityBanner}>
          <Text style={styles.securityBannerIcon}>{capabilities?.icon ?? '🔒'}</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.securityBannerTitle}>Confirmação por biometria</Text>
            <Text style={styles.securityBannerText}>
              O envio só acontece depois da sua confirmação neste aparelho, e o
              servidor confere os limites antes de mandar ao Asaas.
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.primaryButton, !canSubmit && styles.disabledButton]}
          onPress={() => void handleConfirmPix()}
          disabled={!canSubmit}
          activeOpacity={0.8}
        >
          {isLoading ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.primaryButtonText}>
              {capabilities?.icon ?? '🔒'} Transferir {currentAmount > 0 ? formatCurrency(currentAmount) : ''}
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0b0c0e',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderColor: '#1f242d',
  },
  backButton: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  backButtonText: {
    color: '#9ca3af',
    fontSize: 14,
    fontWeight: '500',
  },
  topBarTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  content: {
    padding: 16,
    gap: 14,
  },
  bannerBox: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  bannerEmoji: {
    fontSize: 32,
    marginBottom: 4,
  },
  bannerTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
  },
  bannerSub: {
    color: '#9ca3af',
    fontSize: 12,
  },
  card: {
    backgroundColor: '#12151c',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1f242d',
  },
  inputLabel: {
    color: '#9ca3af',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginBottom: 8,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  validKeyBadge: {
    color: '#10b981',
    fontSize: 11,
    fontWeight: '700',
  },
  amountInput: {
    color: '#ffffff',
    fontSize: 32,
    fontWeight: '700',
    paddingVertical: 8,
  },
  textInput: {
    color: '#ffffff',
    fontSize: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: '#2d3340',
  },
  favoritesRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 4,
  },
  favChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#1a1f2c',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  favChipActive: {
    borderColor: '#ff5500',
    backgroundColor: 'rgba(255, 85, 0, 0.1)',
  },
  favAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#ff5500',
    alignItems: 'center',
    justifyContent: 'center',
  },
  favAvatarText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  favName: {
    color: '#e5e7eb',
    fontSize: 12,
    fontWeight: '500',
  },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scheduleSubText: {
    color: '#6b7280',
    fontSize: 11,
  },
  toggleBtn: {
    backgroundColor: '#1a1f2c',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  toggleBtnActive: {
    borderColor: '#ff5500',
    backgroundColor: 'rgba(255, 85, 0, 0.15)',
  },
  toggleBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  securityBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 85, 0, 0.08)',
    borderRadius: 12,
    padding: 12,
    gap: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 85, 0, 0.2)',
  },
  securityBannerIcon: {
    fontSize: 20,
  },
  securityBannerTitle: {
    color: '#ff5500',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  securityBannerText: {
    color: '#9ca3af',
    fontSize: 11,
    lineHeight: 15,
  },
  primaryButton: {
    backgroundColor: '#ff5500',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    shadowColor: '#ff5500',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  disabledButton: {
    backgroundColor: '#262d3d',
    shadowOpacity: 0,
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
});
