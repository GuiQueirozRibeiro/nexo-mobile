/**
 * PixQrScannerScreen.tsx: leitura de QR Code PIX e de boletos pela câmera.
 *
 * - QR PIX: a câmera lê o código, o CRC é conferido e os dados saem do próprio QR.
 * - Boleto: a câmera lê o código de barras (ou o usuário digita a linha) e todos os
 *   dígitos verificadores são conferidos. Valor e vencimento saem do código.
 * - Copia e Cola: mesmo leitor do QR, a partir do texto colado.
 *
 * Não há leitura simulada nem valor de exemplo: sem código válido, nada avança.
 */

import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  Alert,
  Linking,
  Platform,
  Share,
} from 'react-native';
import {
  type BarcodeScanningResult,
  CameraView,
  useCameraPermissions,
} from 'expo-camera';
import {
  BRAZILIAN_BANKS,
  BoletoParserService,
  type ParsedBoleto,
  type ParsedPixQrCode,
  PixEmvParserService,
} from '../../../core';

interface PixQrScannerScreenProps {
  readonly onBack: () => void;
  /** Chamado com um QR estático ou uma chave válida, prontos para a tela de transferência. */
  readonly onPixDecoded: (parsed: ParsedPixQrCode) => void;
}

type ScannerTab = 'QR_SCAN' | 'BOLETO' | 'PASTE';

const formatCurrency = (val: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

const formatDate = (iso: string): string => {
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
};

function bankNameFor(code: string | null): string | null {
  if (!code) return null;
  return BRAZILIAN_BANKS.find((bank) => bank.code === code)?.name ?? `Banco ${code}`;
}

export const PixQrScannerScreen: React.FC<PixQrScannerScreenProps> = ({
  onBack,
  onPixDecoded,
}) => {
  const [activeTab, setActiveTab] = useState<ScannerTab>('QR_SCAN');
  const [pastedCode, setPastedCode] = useState('');
  const [boletoDigits, setBoletoDigits] = useState('');
  const [boleto, setBoleto] = useState<ParsedBoleto | null>(null);
  const [dynamicQr, setDynamicQr] = useState<ParsedPixQrCode | null>(null);
  const [permission, requestPermission] = useCameraPermissions();

  // Trava para a câmera não disparar várias leituras do mesmo código.
  const scanLockRef = useRef(false);
  const [isScanLocked, setIsScanLocked] = useState(false);

  const lockScan = () => {
    scanLockRef.current = true;
    setIsScanLocked(true);
  };
  const unlockScan = () => {
    scanLockRef.current = false;
    setIsScanLocked(false);
  };

  const switchTab = (tab: ScannerTab) => {
    setActiveTab(tab);
    setBoleto(null);
    setDynamicQr(null);
    unlockScan();
  };

  const handlePixCode = (code: string) => {
    const parsed = PixEmvParserService.parse(code);
    if (!parsed.isValid) {
      Alert.alert('Código não aceito', parsed.error ?? 'Código PIX inválido.', [
        { text: 'OK', onPress: unlockScan },
      ]);
      return;
    }
    if (parsed.kind === 'DYNAMIC_QR') {
      setDynamicQr(parsed);
      return;
    }
    onPixDecoded(parsed);
  };

  const handleBoletoCode = (code: string) => {
    const result = BoletoParserService.parse(code);
    if (!result.ok) {
      Alert.alert('Boleto não aceito', result.error, [
        { text: 'OK', onPress: unlockScan },
      ]);
      return;
    }
    setBoleto(result.boleto);
  };

  const handleQrScanned = (event: BarcodeScanningResult) => {
    if (scanLockRef.current) return;
    lockScan();
    handlePixCode(event.data);
  };

  const handleBoletoScanned = (event: BarcodeScanningResult) => {
    if (scanLockRef.current) return;
    const digits = event.data.replace(/\D/g, '');
    // A câmera pode enxergar outros códigos na folha; só interessa o de 44 dígitos.
    if (digits.length !== 44) return;
    lockScan();
    handleBoletoCode(digits);
  };

  const renderCamera = (mode: 'QR' | 'BOLETO') => {
    if (!permission) {
      return <Text style={styles.scanInstruction}>Verificando acesso à câmera...</Text>;
    }
    if (!permission.granted) {
      return (
        <View style={styles.cameraContainer}>
          <Text style={styles.scanInstruction}>
            O Nexo Finance precisa da câmera para ler o código.
          </Text>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() =>
              permission.canAskAgain
                ? void requestPermission()
                : void Linking.openSettings()
            }
            activeOpacity={0.8}
          >
            <Text style={styles.primaryButtonText}>
              {permission.canAskAgain ? 'Permitir câmera' : 'Abrir ajustes do aparelho'}
            </Text>
          </TouchableOpacity>
        </View>
      );
    }

    // iOS: o formato do boleto (intercalado 2 de 5) só entra na leitura padrão do
    // módulo, sem lista de formatos. Android: o formato ITF cobre o boleto.
    const barcodeSettings =
      mode === 'QR'
        ? { barcodeTypes: ['qr' as const] }
        : Platform.OS === 'android'
          ? { barcodeTypes: ['itf14' as const] }
          : undefined;

    return (
      <View style={styles.cameraContainer}>
        <View style={mode === 'QR' ? localStyles.cameraSquare : localStyles.cameraWide}>
          <CameraView
            key={mode}
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={barcodeSettings}
            onBarcodeScanned={
              isScanLocked
                ? undefined
                : mode === 'QR'
                  ? handleQrScanned
                  : handleBoletoScanned
            }
          />
        </View>
        <Text style={styles.scanInstruction}>
          {mode === 'QR'
            ? 'Aponte a câmera para o QR Code PIX'
            : 'Aponte para o código de barras do boleto, com o aparelho deitado'}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Ler código</Text>
        <View style={{ width: 60 }} />
      </View>

      <View style={styles.tabSelector}>
        {(
          [
            ['QR_SCAN', '📷 QR PIX'],
            ['BOLETO', '📄 Boleto'],
            ['PASTE', '📋 Copia e Cola'],
          ] as const
        ).map(([tab, label]) => (
          <TouchableOpacity
            key={tab}
            style={[styles.tabButton, activeTab === tab && styles.tabButtonActive]}
            onPress={() => switchTab(tab)}
          >
            <Text
              style={[
                styles.tabButtonText,
                activeTab === tab && styles.tabButtonTextActive,
              ]}
            >
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {activeTab === 'QR_SCAN' && !dynamicQr && renderCamera('QR')}

        {dynamicQr && (
          <View style={styles.boletoCard}>
            <Text style={styles.sectionHeader}>QR CODE DINÂMICO</Text>
            {dynamicQr.merchantName && (
              <Text style={styles.sectionSub}>Recebedor: {dynamicQr.merchantName}</Text>
            )}
            {dynamicQr.merchantCity && (
              <Text style={styles.sectionSub}>Cidade: {dynamicQr.merchantCity}</Text>
            )}
            {dynamicQr.amount !== undefined && (
              <Text style={styles.sectionSub}>
                Valor: {formatCurrency(dynamicQr.amount)}
              </Text>
            )}
            <Text style={styles.sectionSub}>
              O código é válido, mas o pagamento de QR dinâmico (cobrança com
              vencimento ou valor definido pelo recebedor) ainda não está habilitado
              no aplicativo. Nada foi pago.
            </Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => {
                setDynamicQr(null);
                unlockScan();
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.primaryButtonText}>Ler outro código</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeTab === 'BOLETO' && !boleto && (
          <>
            {renderCamera('BOLETO')}
            <View style={styles.boletoCard}>
              <Text style={styles.sectionHeader}>OU DIGITE A LINHA</Text>
              <Text style={styles.sectionSub}>
                47 dígitos para boleto bancário, 48 para água, luz, telefone e tributos.
              </Text>
              <TextInput
                style={styles.boletoInput}
                placeholder="00000.00000 00000.000000 00000.000000 0 00000000000000"
                placeholderTextColor="#4b5563"
                keyboardType="numeric"
                multiline
                value={boletoDigits}
                onChangeText={setBoletoDigits}
              />
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={() => handleBoletoCode(boletoDigits)}
                activeOpacity={0.8}
              >
                <Text style={styles.primaryButtonText}>Conferir boleto</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {activeTab === 'BOLETO' && boleto && (
          <View style={styles.boletoCard}>
            <Text style={styles.sectionHeader}>
              {boleto.kind === 'BANK_SLIP' ? 'BOLETO BANCÁRIO' : 'CONTA OU TRIBUTO'}
            </Text>
            {bankNameFor(boleto.bankCode) && (
              <Text style={styles.sectionSub}>
                Banco emissor: {bankNameFor(boleto.bankCode)}
              </Text>
            )}
            <Text style={styles.sectionSub}>
              Valor:{' '}
              {boleto.amount === null
                ? 'não informado no código'
                : formatCurrency(boleto.amount)}
            </Text>
            <Text style={styles.sectionSub}>
              Vencimento:{' '}
              {boleto.dueDateIso === null
                ? 'não informado no código'
                : formatDate(boleto.dueDateIso)}
            </Text>
            <Text style={styles.sectionSub} selectable>
              Linha digitável: {boleto.digitableLine}
            </Text>
            <Text style={styles.sectionSub}>
              Os dígitos verificadores conferem. O pagamento de boletos pelo
              aplicativo ainda não está habilitado. Nada foi pago.
            </Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => void Share.share({ message: boleto.digitableLine })}
              activeOpacity={0.8}
            >
              <Text style={styles.primaryButtonText}>Compartilhar linha digitável</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.simulateScanButton}
              onPress={() => {
                setBoleto(null);
                setBoletoDigits('');
                unlockScan();
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.simulateScanText}>Ler outro boleto</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeTab === 'PASTE' && !dynamicQr && (
          <View style={styles.pasteCard}>
            <Text style={styles.sectionHeader}>PIX COPIA E COLA</Text>
            <Text style={styles.sectionSub}>
              Cole o código completo, que começa com 000201.
            </Text>
            <TextInput
              style={styles.pasteInput}
              placeholder="00020126580014br.gov.bcb.pix..."
              placeholderTextColor="#4b5563"
              autoCapitalize="none"
              autoCorrect={false}
              multiline
              value={pastedCode}
              onChangeText={setPastedCode}
            />
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => handlePixCode(pastedCode)}
              activeOpacity={0.8}
            >
              <Text style={styles.primaryButtonText}>Continuar</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const localStyles = StyleSheet.create({
  cameraSquare: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
  cameraWide: {
    width: '100%',
    height: 180,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
});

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
  },
  tabSelector: {
    flexDirection: 'row',
    padding: 8,
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: '#141822',
    borderRadius: 12,
    gap: 6,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  tabButtonActive: {
    backgroundColor: '#ff5500',
  },
  tabButtonText: {
    color: '#9ca3af',
    fontSize: 12,
    fontWeight: '600',
  },
  tabButtonTextActive: {
    color: '#ffffff',
  },
  content: {
    padding: 16,
    gap: 16,
  },
  cameraContainer: {
    alignItems: 'center',
    paddingVertical: 20,
  },
  viewfinderBox: {
    width: 250,
    height: 250,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  corner: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderColor: '#ff5500',
  },
  cornerTL: {
    top: 8,
    left: 8,
    borderTopWidth: 3,
    borderLeftWidth: 3,
  },
  cornerTR: {
    top: 8,
    right: 8,
    borderTopWidth: 3,
    borderRightWidth: 3,
  },
  cornerBL: {
    bottom: 8,
    left: 8,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
  },
  cornerBR: {
    bottom: 8,
    right: 8,
    borderBottomWidth: 3,
    borderRightWidth: 3,
  },
  laserScanLine: {
    width: '90%',
    height: 2,
    backgroundColor: '#ff5500',
    shadowColor: '#ff5500',
    shadowOpacity: 0.8,
    shadowRadius: 6,
  },
  scanInstruction: {
    color: '#9ca3af',
    fontSize: 13,
    marginTop: 18,
    textAlign: 'center',
  },
  simulateScanButton: {
    marginTop: 18,
    backgroundColor: 'rgba(255, 85, 0, 0.12)',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 85, 0, 0.3)',
  },
  simulateScanText: {
    color: '#ff5500',
    fontSize: 13,
    fontWeight: '600',
  },
  boletoCard: {
    backgroundColor: '#12151c',
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  pasteCard: {
    backgroundColor: '#12151c',
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  sectionHeader: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1,
  },
  sectionSub: {
    color: '#9ca3af',
    fontSize: 12,
    lineHeight: 16,
  },
  boletoInput: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderWidth: 1,
    borderColor: '#262d3d',
    borderRadius: 12,
    padding: 12,
    color: '#ffffff',
    fontSize: 13,
    fontFamily: 'monospace',
    minHeight: 70,
  },
  pasteInput: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderWidth: 1,
    borderColor: '#262d3d',
    borderRadius: 12,
    padding: 12,
    color: '#ffffff',
    fontSize: 13,
    fontFamily: 'monospace',
    minHeight: 90,
  },
  primaryButton: {
    backgroundColor: '#ff5500',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
