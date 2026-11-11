/**
 * SecurityLimitsScreen.tsx: limites de transferência em vigor.
 *
 * Os valores vêm do servidor, que é quem aplica os limites. A tela não guarda
 * nenhum valor próprio nem simula pedidos de aumento.
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  ScrollView,
} from 'react-native';
import type { MobileTransferLimits, NexoBffApiDataSource } from '../../../data';

interface SecurityLimitsScreenProps {
  readonly bffClient: NexoBffApiDataSource;
  readonly onBack: () => void;
}

const formatCurrency = (val: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

export const SecurityLimitsScreen: React.FC<SecurityLimitsScreenProps> = ({
  bffClient,
  onBack,
}) => {
  const [limits, setLimits] = useState<MobileTransferLimits | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    void bffClient.fetchTransferLimits().then((result) => {
      if (!isMounted) return;
      if (result.isRight()) setLimits(result.value);
      else setError(result.value.message);
    });
    return () => {
      isMounted = false;
    };
  }, [bffClient]);

  const available =
    limits && limits.spentTodayBrl !== null
      ? Math.max(0, limits.dailyBrl - limits.spentTodayBrl)
      : null;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Limites de transferência</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.bacenBadgeCard}>
          <View style={styles.bacenBadgeHeader}>
            <Text style={styles.bacenShieldIcon}>🛡️</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.bacenTitle}>Limites aplicados no servidor</Text>
              <Text style={styles.bacenSubtitle}>
                Toda transferência é conferida no servidor antes de ir ao Asaas. À
                noite valem limites menores.
              </Text>
            </View>
          </View>
        </View>

        {!limits && (
          <View style={styles.limitCard}>
            <Text style={styles.limitDescription}>
              {error ?? 'Consultando limites...'}
            </Text>
          </View>
        )}

        {limits && (
          <>
            <View style={styles.limitCard}>
              <View style={styles.limitHeader}>
                <View>
                  <Text style={styles.limitTimeTag}>VÁLIDO AGORA</Text>
                  <Text style={styles.limitName}>Por transferência</Text>
                </View>
                <Text style={styles.limitValue}>
                  {formatCurrency(limits.perTransferBrl)}
                </Text>
              </View>
              <Text style={styles.limitDescription}>
                Valor máximo de uma única transferência neste horário.
              </Text>
            </View>

            <View style={styles.limitCard}>
              <View style={styles.limitHeader}>
                <View>
                  <Text style={styles.limitTimeTag}>VÁLIDO AGORA</Text>
                  <Text style={styles.limitName}>Total do dia</Text>
                </View>
                <Text style={styles.limitValue}>{formatCurrency(limits.dailyBrl)}</Text>
              </View>
              <Text style={styles.limitDescription}>
                {limits.spentTodayBrl === null
                  ? 'O servidor não conseguiu ler o total transferido hoje. Enquanto isso, novas transferências ficam bloqueadas.'
                  : `Já transferido hoje: ${formatCurrency(limits.spentTodayBrl)}. Disponível: ${formatCurrency(available ?? 0)}.`}
              </Text>
            </View>
          </>
        )}

        <View style={styles.securitySettingsCard}>
          <Text style={styles.securitySettingsTitle}>PROTEÇÕES ATIVAS</Text>
          <View style={styles.securityRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.securityName}>Biometria em toda transferência</Text>
              <Text style={styles.securityDesc}>
                O aplicativo pede biometria ou a senha do aparelho antes de enviar.
              </Text>
            </View>
          </View>
          <View style={styles.divider} />
          <View style={styles.securityRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.securityName}>Bloqueio ao sair do aplicativo</Text>
              <Text style={styles.securityDesc}>
                Ao voltar do segundo plano, o aplicativo pede o desbloqueio de novo.
              </Text>
            </View>
          </View>
        </View>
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
    borderBottomColor: '#1a1d24',
  },
  backButton: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  backButtonText: {
    color: '#ff5500',
    fontSize: 14,
    fontWeight: '600',
  },
  topBarTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  content: {
    padding: 20,
    gap: 16,
  },
  bacenBadgeCard: {
    backgroundColor: 'rgba(255, 85, 0, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 85, 0, 0.25)',
    borderRadius: 20,
    padding: 16,
  },
  bacenBadgeHeader: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  bacenShieldIcon: {
    fontSize: 28,
  },
  bacenTitle: {
    color: '#ff5500',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  bacenSubtitle: {
    color: '#9ca3af',
    fontSize: 11,
    lineHeight: 16,
  },
  limitCard: {
    backgroundColor: '#12141a',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#1d212b',
    gap: 10,
  },
  limitHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  limitTimeTag: {
    fontSize: 9,
    fontWeight: '700',
    color: '#ff5500',
    letterSpacing: 1,
    marginBottom: 2,
  },
  limitName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
  },
  limitValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#ffffff',
  },
  limitDescription: {
    fontSize: 11,
    color: '#8e929a',
    lineHeight: 16,
  },
  adjustButton: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  adjustButtonText: {
    color: '#ff5500',
    fontSize: 12,
    fontWeight: '600',
  },
  securitySettingsCard: {
    backgroundColor: '#12141a',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#1d212b',
    gap: 14,
    marginTop: 4,
  },
  securitySettingsTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8e929a',
    letterSpacing: 1.2,
  },
  securityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  securityName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#ffffff',
    marginBottom: 2,
  },
  securityDesc: {
    fontSize: 11,
    color: '#8e929a',
    lineHeight: 15,
  },
  statusActiveBadge: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusActiveText: {
    color: '#10b981',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  divider: {
    height: 1,
    backgroundColor: '#1d212b',
  },
});

