/**
 * SecuritySettingsScreen.tsx: bloqueio por biometria, Modo Rua e alertas.
 *
 * - Cada mudança é salva na hora. Mudanças que afrouxam a proteção pedem
 *   biometria antes (quem decide é o `onSave`, no App).
 * - Modo Rua: fora das redes Wi-Fi cadastradas, PIX e boleto acima do teto são
 *   recusados no app. Os limites do servidor continuam valendo sempre.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  GRACE_OPTIONS,
  INACTIVITY_OPTIONS,
  MAX_TRUSTED_NETWORKS,
  type NetworkSnapshot,
  STREET_CAP_OPTIONS,
  type SecuritySettings,
  currentTrustedNetwork,
  evaluateStreetMode,
  normalizeNetworkName,
  sameNetwork,
} from '../../../core';
import type { NetworkContextService } from '../../../core/security/network-context.service';

interface SecuritySettingsScreenProps {
  readonly settings: SecuritySettings;
  /** Salva; devolve mensagem de erro ou `null`. Pede biometria quando afrouxa. */
  readonly onSave: (next: SecuritySettings) => Promise<string | null>;
  readonly network: NetworkContextService;
  readonly pushEnabled: boolean;
  /** Liga ou desliga os alertas; devolve mensagem de erro ou `null`. */
  readonly onTogglePush: (enable: boolean) => Promise<string | null>;
  /** Abre a exclusão da conta (pedido da Apple: excluir dentro do app). */
  readonly onOpenAccountDeletion: () => void;
  readonly onBack: () => void;
}

const formatCurrency = (value: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(value);

const graceLabel = (seconds: number): string =>
  seconds === 0 ? 'Na hora' : seconds < 120 ? '1 min' : `${seconds / 60} min`;

export const SecuritySettingsScreen: React.FC<SecuritySettingsScreenProps> = ({
  settings,
  onSave,
  network,
  pushEnabled,
  onTogglePush,
  onOpenAccountDeletion,
  onBack,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [isPushBusy, setIsPushBusy] = useState(false);
  const [current, setCurrent] = useState<NetworkSnapshot | null>(null);
  const [hasNamePermission, setHasNamePermission] = useState<boolean | null>(null);

  const refreshNetwork = useCallback(async () => {
    const [snapshot, permission] = await Promise.all([
      network.current(),
      network.hasNetworkNamePermission(),
    ]);
    setCurrent(snapshot);
    setHasNamePermission(permission);
  }, [network]);

  useEffect(() => {
    void refreshNetwork();
  }, [refreshNetwork]);

  const save = async (next: SecuritySettings) => {
    if (isSaving) return;
    setIsSaving(true);
    const error = await onSave(next);
    setIsSaving(false);
    if (error) Alert.alert('Configuração não alterada', error);
  };

  const street = settings.streetMode;
  const status = current ? evaluateStreetMode(street, current) : null;
  const currentSsid = current?.isWifi && current.ssid ? normalizeNetworkName(current.ssid) : null;
  const currentNetwork = current ? currentTrustedNetwork(current) : null;
  const isCurrentTrusted =
    currentNetwork !== null && street.trustedNetworks.some((n) => sameNetwork(n, currentNetwork));
  const canAddCurrent =
    currentNetwork !== null &&
    !isCurrentTrusted &&
    street.trustedNetworks.length < MAX_TRUSTED_NETWORKS;

  const handleAllowNetworkName = async () => {
    const granted = await network.requestNetworkNamePermission();
    if (!granted) {
      Alert.alert(
        'Permissão negada',
        'Sem a localização, o app não consegue ler o nome do Wi-Fi e o Modo Rua trata toda rede como desconhecida.',
      );
    }
    await refreshNetwork();
  };

  const handleTogglePush = async (enable: boolean) => {
    setIsPushBusy(true);
    const error = await onTogglePush(enable);
    setIsPushBusy(false);
    if (error) Alert.alert('Alertas', error);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Segurança</Text>
        <View style={styles.topBarSpacer}>{isSaving && <ActivityIndicator color="#ff5500" />}</View>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.sectionTitle}>BLOQUEIO DO APLICATIVO</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowName}>Pedir biometria ao abrir</Text>
              <Text style={styles.rowDesc}>Face ID, digital ou a senha do aparelho.</Text>
            </View>
            <Switch
              value={settings.lockOnLaunch}
              onValueChange={(value) => void save({ ...settings, lockOnLaunch: value })}
              trackColor={{ true: '#ff5500', false: '#2a2f3c' }}
              disabled={isSaving}
            />
          </View>
          <View style={styles.divider} />
          <Text style={styles.rowName}>Bloquear ao voltar do segundo plano</Text>
          <View style={styles.chips}>
            {GRACE_OPTIONS.map((seconds) => (
              <TouchableOpacity
                key={seconds}
                style={[styles.chip, settings.backgroundGraceSeconds === seconds && styles.chipActive]}
                onPress={() => void save({ ...settings, backgroundGraceSeconds: seconds })}
                disabled={isSaving}
              >
                <Text style={styles.chipText}>{graceLabel(seconds)}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.divider} />
          <Text style={styles.rowName}>Bloquear depois de parado</Text>
          <View style={styles.chips}>
            {INACTIVITY_OPTIONS.map((minutes) => (
              <TouchableOpacity
                key={minutes}
                style={[styles.chip, settings.inactivityMinutes === minutes && styles.chipActive]}
                onPress={() => void save({ ...settings, inactivityMinutes: minutes })}
                disabled={isSaving}
              >
                <Text style={styles.chipText}>{minutes} min</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.hint}>
            PIX e boleto sempre pedem biometria, com qualquer configuração. No
            alternador de apps, a tela fica coberta.
          </Text>
        </View>

        <Text style={styles.sectionTitle}>MODO RUA</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowName}>Teto reduzido fora de casa</Text>
              <Text style={styles.rowDesc}>
                Fora das redes Wi-Fi seguras, cada PIX ou boleto fica limitado a{' '}
                {formatCurrency(street.capBrl)}.
              </Text>
            </View>
            <Switch
              value={street.enabled}
              onValueChange={(value) =>
                void save({ ...settings, streetMode: { ...street, enabled: value } })
              }
              trackColor={{ true: '#ff5500', false: '#2a2f3c' }}
              disabled={isSaving}
            />
          </View>

          {status && street.enabled && (
            <View style={[styles.statusBox, status.restricted ? styles.statusOn : styles.statusOff]}>
              <Text style={styles.statusText}>
                {status.restricted
                  ? `Restrito agora. ${status.reason}`
                  : `Sem restrição agora. ${status.reason}`}
              </Text>
            </View>
          )}

          <View style={styles.divider} />
          <Text style={styles.rowName}>Teto por operação</Text>
          <View style={styles.chips}>
            {STREET_CAP_OPTIONS.map((cap) => (
              <TouchableOpacity
                key={cap}
                style={[styles.chip, street.capBrl === cap && styles.chipActive]}
                onPress={() => void save({ ...settings, streetMode: { ...street, capBrl: cap } })}
                disabled={isSaving}
              >
                <Text style={styles.chipText}>{formatCurrency(cap)}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.divider} />
          <Text style={styles.rowName}>Redes Wi-Fi seguras</Text>
          {street.trustedNetworks.length === 0 && (
            <Text style={styles.rowDesc}>Nenhuma rede cadastrada.</Text>
          )}
          {street.trustedNetworks.map((network) => (
            <View key={`${network.ssid}|${network.bssid}`} style={styles.networkRow}>
              <Text style={styles.networkName}>
                📶 {network.ssid}{' '}
                <Text style={styles.networkBssid}>roteador …{network.bssid.slice(-5)}</Text>
              </Text>
              <TouchableOpacity
                onPress={() =>
                  void save({
                    ...settings,
                    streetMode: {
                      ...street,
                      trustedNetworks: street.trustedNetworks.filter(
                        (n) => !sameNetwork(n, network),
                      ),
                    },
                  })
                }
                disabled={isSaving}
              >
                <Text style={styles.removeText}>Remover</Text>
              </TouchableOpacity>
            </View>
          ))}

          {hasNamePermission === false ? (
            <TouchableOpacity style={styles.secondaryButton} onPress={() => void handleAllowNetworkName()}>
              <Text style={styles.secondaryButtonText}>Permitir ler o nome do Wi-Fi</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.secondaryButton, !canAddCurrent && styles.buttonDisabled]}
              disabled={!canAddCurrent || isSaving}
              onPress={() =>
                currentNetwork &&
                void save({
                  ...settings,
                  streetMode: {
                    ...street,
                    trustedNetworks: [...street.trustedNetworks, currentNetwork],
                  },
                })
              }
            >
              <Text style={styles.secondaryButtonText}>
                {currentNetwork
                  ? isCurrentTrusted
                    ? `${currentNetwork.ssid} já é segura`
                    : `Adicionar a rede atual (${currentNetwork.ssid})`
                  : currentSsid
                    ? 'Roteador da rede indisponível'
                    : current?.isWifi
                      ? 'Nome da rede indisponível'
                      : 'Conecte-se ao Wi-Fi para adicionar'}
              </Text>
            </TouchableOpacity>
          )}
          <Text style={styles.hint}>
            Cada rede segura fica presa ao roteador: um Wi-Fi com o mesmo nome em
            outro lugar não conta. Com mais de um roteador em casa, adicione a rede
            perto de cada um. Adicionar rede, aumentar o teto ou desligar o Modo
            Rua pede biometria. A localização só é usada para ler o Wi-Fi e não é
            guardada.
          </Text>
        </View>

        <Text style={styles.sectionTitle}>ALERTAS NO CELULAR</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowName}>Notificações da conta</Text>
              <Text style={styles.rowDesc}>
                PIX recebido, PIX enviado, aumento de limite e aparelho novo.
                Desligar pede biometria.
              </Text>
            </View>
            {isPushBusy ? (
              <ActivityIndicator color="#ff5500" />
            ) : (
              <Switch
                value={pushEnabled}
                onValueChange={(value) => void handleTogglePush(value)}
                trackColor={{ true: '#ff5500', false: '#2a2f3c' }}
              />
            )}
          </View>
        </View>

        <Text style={styles.sectionTitle}>CONTA</Text>
        <View style={styles.card}>
          <Text style={styles.rowDesc}>
            Apaga seu perfil e seus dados no Nexo, no app e no portal. Pede a palavra EXCLUIR e
            biometria (ou senha e código por e-mail). Não pode ser desfeito.
          </Text>
          <TouchableOpacity
            style={styles.dangerButton}
            onPress={onOpenAccountDeletion}
            accessibilityRole="button"
          >
            <Text style={styles.dangerButtonText}>Excluir minha conta</Text>
          </TouchableOpacity>
        </View>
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
    borderBottomColor: '#1a1d24',
  },
  backButton: { paddingVertical: 6, paddingHorizontal: 8 },
  backButtonText: { color: '#ff5500', fontSize: 14, fontWeight: '600' },
  topBarTitle: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  topBarSpacer: { width: 60, alignItems: 'flex-end' },
  content: { padding: 16, gap: 10, paddingBottom: 40 },
  sectionTitle: { color: '#8e929a', fontSize: 11, fontWeight: '700', letterSpacing: 1, marginTop: 8 },
  card: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowText: { flex: 1, gap: 2 },
  rowName: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  rowDesc: { color: '#8e929a', fontSize: 12, lineHeight: 17 },
  divider: { height: 1, backgroundColor: '#1d212b' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: '#2a2f3c',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipActive: { borderColor: '#ff5500', backgroundColor: '#2a160b' },
  chipText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
  hint: { color: '#6b7280', fontSize: 11, lineHeight: 16 },
  statusBox: { borderRadius: 10, padding: 10 },
  statusOn: { backgroundColor: '#2a160b' },
  statusOff: { backgroundColor: '#0f1f17' },
  statusText: { color: '#ffffff', fontSize: 12 },
  networkRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  networkName: { color: '#d1d5db', fontSize: 13, flex: 1 },
  networkBssid: { color: '#6b7280', fontSize: 11 },
  removeText: { color: '#f87171', fontSize: 12, fontWeight: '600' },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#ff5500',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryButtonText: { color: '#ff5500', fontSize: 13, fontWeight: '600' },
  buttonDisabled: { opacity: 0.4 },
  dangerButton: {
    borderWidth: 1,
    borderColor: '#dc2626',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  dangerButtonText: { color: '#f87171', fontSize: 13, fontWeight: '700' },
});
