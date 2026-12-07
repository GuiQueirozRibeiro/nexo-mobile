/**
 * DashboardScreen.tsx: painel inicial do aplicativo.
 *
 * Tela só de apresentação: recebe os dados reais já carregados (contas conectadas
 * e lançamentos lidos do servidor) e não cria nenhum valor por conta própria.
 * Sem dados, mostra o estado vazio ou o erro devolvido pelo servidor.
 */

import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAlert, MobileOverview } from '../../../data';

interface DashboardScreenProps {
  readonly userName: string;
  readonly assistantName: string;
  readonly overview: MobileOverview | null;
  /** Alertas calculados no servidor. Lista vazia quando não há nada a avisar. */
  readonly alerts: readonly MobileAlert[];
  readonly onOpenAlert: (alert: MobileAlert) => void;
  /** Saldo da conta Nexo no Asaas. `null` quando o usuário não é titular ou a leitura falhou. */
  readonly nexoBalance: number | null;
  readonly loadError: string | null;
  readonly isRefreshing: boolean;
  readonly onRefresh: () => void;
  readonly onOpenPix: () => void;
  readonly onOpenLimits: () => void;
  readonly onOpenStatement: () => void;
  readonly onOpenQrScanner: () => void;
  readonly onOpenAssistant: () => void;
  readonly onOpenCards: () => void;
  readonly onOpenSavings: () => void;
  readonly onOpenSecurity: () => void;
  readonly onLockApp: () => void;
  readonly onSignOut: () => void;
}

const RECENT_TRANSACTIONS_COUNT = 6;

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  userName,
  assistantName,
  overview,
  alerts,
  onOpenAlert,
  nexoBalance,
  loadError,
  isRefreshing,
  onRefresh,
  onOpenPix,
  onOpenLimits,
  onOpenStatement,
  onOpenQrScanner,
  onOpenAssistant,
  onOpenCards,
  onOpenSavings,
  onOpenSecurity,
  onLockApp,
  onSignOut,
}) => {
  const [hideBalances, setHideBalances] = useState(false);

  const accounts = overview?.accounts ?? [];
  const transactions = overview?.transactions ?? [];

  const summary = useMemo(() => {
    const monthPrefix = new Date().toISOString().slice(0, 7);
    let incomeCents = 0;
    let expenseCents = 0;
    let count = 0;
    for (const tx of transactions) {
      if (!tx.dateIso.startsWith(monthPrefix)) continue;
      count += 1;
      const cents = Math.round(tx.amount * 100);
      if (tx.type === 'INCOME') incomeCents += cents;
      else expenseCents += cents;
    }
    const consolidatedCents = accounts
      .filter((acc) => acc.consentStatus === 'AUTHORIZED')
      .reduce((sum, acc) => sum + Math.round(acc.balance * 100), 0);
    return {
      consolidated: consolidatedCents / 100,
      income: incomeCents / 100,
      expense: expenseCents / 100,
      count,
    };
  }, [accounts, transactions]);

  const formatCurrency = (val: number): string => {
    if (hideBalances) return '••••••';
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(val);
  };

  const formatDate = (iso: string): string => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  };

  const handleConnectBank = () => {
    Alert.alert(
      'Conectar banco',
      'A conexão de bancos por Open Finance é feita no portal web (nexo.eximiatech.com.br). As contas conectadas lá aparecem aqui ao atualizar.',
    );
  };

  const handleSignOut = () => {
    Alert.alert('Sair da conta', 'Será preciso entrar com e-mail e senha de novo.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive', onPress: onSignOut },
    ]);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.userInfo}>
          <TouchableOpacity
            style={styles.avatarCircle}
            onPress={handleSignOut}
            activeOpacity={0.8}
          >
            <Text style={styles.avatarText}>
              {userName.slice(0, 2).toUpperCase()}
            </Text>
          </TouchableOpacity>
          <View>
            <Text style={styles.greeting}>Olá, {userName}</Text>
            {overview?.updatedAtIso && (
              <View style={styles.cloudBadge}>
                <View style={styles.cloudDot} />
                <Text style={styles.cloudText}>
                  Dados de {formatDate(overview.updatedAtIso)}
                </Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => setHideBalances((prev) => !prev)}
            activeOpacity={0.7}
          >
            <Text style={styles.iconText}>{hideBalances ? '👁️' : '🕶️'}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.iconButton}
            onPress={onLockApp}
            activeOpacity={0.7}
          >
            <Text style={styles.iconText}>🔒</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            tintColor="#ff5500"
          />
        }
      >
        {loadError && (
          <TouchableOpacity
            style={styles.kycBanner}
            onPress={onRefresh}
            activeOpacity={0.8}
          >
            <View style={styles.kycBannerLeft}>
              <Text style={styles.kycBannerIcon}>⚠️</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.kycBannerTitle}>
                  Não foi possível carregar seus dados
                </Text>
                <Text style={styles.kycBannerSubtitle}>
                  {loadError} Toque para tentar de novo.
                </Text>
              </View>
            </View>
          </TouchableOpacity>
        )}

        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>SALDO DAS CONTAS CONECTADAS</Text>
          <Text style={styles.balanceValue}>
            {formatCurrency(summary.consolidated)}
          </Text>

          <View style={styles.balanceMetricsRow}>
            <View>
              <Text style={styles.metricLabel}>Entradas no mês</Text>
              <Text style={styles.metricValueGreen}>
                {formatCurrency(summary.income)}
              </Text>
            </View>
            <View style={styles.metricDivider} />
            <View>
              <Text style={styles.metricLabel}>Saídas no mês</Text>
              <Text style={styles.metricValue}>
                {formatCurrency(summary.expense)}
              </Text>
            </View>
            <View style={styles.metricDivider} />
            <View>
              <Text style={styles.metricLabel}>Conta Nexo</Text>
              <Text style={styles.metricValueAccent}>
                {nexoBalance === null ? 'Indisponível' : formatCurrency(nexoBalance)}
              </Text>
            </View>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickActionsContainer}
        >
          {[
            { id: 'pix', label: 'Transferir Pix', icon: '⚡', onPress: onOpenPix },
            { id: 'scan', label: 'Ler QR ou boleto', icon: '📷', onPress: onOpenQrScanner },
            { id: 'assistant', label: assistantName, icon: '✨', onPress: onOpenAssistant },
            { id: 'statement', label: 'Extrato', icon: '📄', onPress: onOpenStatement },
            { id: 'cards', label: 'Cartões', icon: '💳', onPress: onOpenCards },
            { id: 'savings', label: 'Caixinhas', icon: '🎯', onPress: onOpenSavings },
            { id: 'limits', label: 'Limites', icon: '📊', onPress: onOpenLimits },
            { id: 'security', label: 'Segurança', icon: '🛡️', onPress: onOpenSecurity },
            { id: 'bank', label: 'Conectar banco', icon: '🏛️', onPress: handleConnectBank },
          ].map((act) => (
            <TouchableOpacity
              key={act.id}
              style={styles.quickActionButton}
              onPress={act.onPress}
              activeOpacity={0.7}
            >
              <View style={styles.quickActionCircle}>
                <Text style={styles.quickActionIcon}>{act.icon}</Text>
              </View>
              <Text style={styles.quickActionLabel}>{act.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {alerts.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {assistantName} encontrou {alerts.length}{' '}
                {alerts.length === 1 ? 'ponto de atenção' : 'pontos de atenção'}
              </Text>
            </View>
            {alerts.map((alert) => (
              <TouchableOpacity
                key={alert.id}
                style={styles.kycBanner}
                onPress={() => onOpenAlert(alert)}
                activeOpacity={0.8}
              >
                <View style={styles.kycBannerLeft}>
                  <Text style={styles.kycBannerIcon}>
                    {alert.severity === 'CRITICAL' ? '🚨' : '⚠️'}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.kycBannerTitle}>{alert.title}</Text>
                    <Text style={styles.kycBannerSubtitle}>{alert.message}</Text>
                  </View>
                </View>
                <Text style={styles.kycBannerArrow}>→</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Contas conectadas</Text>
            <TouchableOpacity onPress={handleConnectBank}>
              <Text style={styles.sectionActionText}>+ Adicionar</Text>
            </TouchableOpacity>
          </View>

          {accounts.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                {overview
                  ? 'Nenhuma conta conectada ainda.'
                  : 'Carregando suas contas...'}
              </Text>
            </View>
          ) : (
            accounts.map((acc) => (
              <View key={acc.id} style={styles.bankCard}>
                <View style={styles.bankCardHeader}>
                  <Text style={styles.bankName}>{acc.nickname}</Text>
                  <Text style={styles.bankBalance}>
                    {formatCurrency(acc.balance)}
                  </Text>
                </View>
                <Text style={styles.bankCoordinates}>
                  {acc.institutionName}
                  {acc.consentStatus === 'AUTHORIZED'
                    ? ''
                    : ' • consentimento inativo, fora do saldo'}
                </Text>
              </View>
            ))
          )}
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>
              Últimos lançamentos ({summary.count} no mês)
            </Text>
            <TouchableOpacity onPress={onOpenStatement}>
              <Text style={styles.sectionActionText}>Ver todos →</Text>
            </TouchableOpacity>
          </View>

          {transactions.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                {overview ? 'Nenhum lançamento registrado.' : 'Carregando lançamentos...'}
              </Text>
            </View>
          ) : (
            transactions.slice(0, RECENT_TRANSACTIONS_COUNT).map((tx) => (
              <View key={tx.id} style={styles.txRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.txDescription}>{tx.title}</Text>
                  <Text style={styles.txCategory}>
                    {tx.categoryLabel} • {formatDate(tx.dateIso)}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.txAmount,
                    tx.type === 'INCOME' ? styles.txCredit : styles.txDebit,
                  ]}
                >
                  {tx.type === 'INCOME' ? '+ ' : '- '}
                  {formatCurrency(tx.amount)}
                </Text>
              </View>
            ))
          )}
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
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#171a22',
  },
  userInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#1a1d26',
    borderWidth: 1.5,
    borderColor: '#ff5500',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  avatarText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  avatarKycBadge: {
    position: 'absolute',
    bottom: -1,
    right: -1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#10b981',
    borderWidth: 2,
    borderColor: '#0b0c0e',
  },
  greeting: {
    fontSize: 16,
    fontWeight: '700',
    color: '#ffffff',
  },
  cloudBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  cloudDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#ff5500',
  },
  cloudText: {
    fontSize: 11,
    color: '#8e929a',
  },
  headerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#15171f',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#212530',
  },
  iconText: {
    fontSize: 16,
  },
  scrollContent: {
    padding: 20,
    gap: 20,
  },
  balanceCard: {
    backgroundColor: '#12141c',
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: '#1f232f',
  },
  balanceLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8e929a',
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  balanceValue: {
    fontSize: 34,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: -0.5,
    marginBottom: 18,
  },
  balanceMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#1d212b',
  },
  metricLabel: {
    fontSize: 11,
    color: '#8e929a',
    marginBottom: 2,
  },
  metricValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },
  metricValueGreen: {
    fontSize: 13,
    fontWeight: '700',
    color: '#10b981',
  },
  metricValueAccent: {
    fontSize: 13,
    fontWeight: '700',
    color: '#ff5500',
  },
  metricDivider: {
    width: 1,
    height: 24,
    backgroundColor: '#1d212b',
  },
  quickActionsContainer: {
    flexDirection: 'row',
    gap: 16,
    paddingVertical: 4,
  },
  quickActionButton: {
    alignItems: 'center',
    width: 76,
  },
  quickActionCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#151821',
    borderWidth: 1,
    borderColor: '#242938',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
    position: 'relative',
  },
  quickActionIcon: {
    fontSize: 24,
  },
  actionBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#ff5500',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 8,
  },
  actionBadgeText: {
    color: '#ffffff',
    fontSize: 8,
    fontWeight: '700',
  },
  quickActionLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#d1d5db',
    textAlign: 'center',
  },
  kycBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255, 85, 0, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 85, 0, 0.25)',
    borderRadius: 18,
    padding: 16,
  },
  kycBannerLeft: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    flex: 1,
  },
  kycBannerIcon: {
    fontSize: 24,
  },
  kycBannerTitle: {
    color: '#ff5500',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  kycBannerSubtitle: {
    color: '#9ca3af',
    fontSize: 11,
    lineHeight: 15,
  },
  kycBannerArrow: {
    color: '#ff5500',
    fontSize: 18,
    fontWeight: '700',
    marginLeft: 8,
  },
  savingsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#12141c',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1f232f',
  },
  savingsCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  savingsIconContainer: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 85, 0, 0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  savingsIcon: {
    fontSize: 22,
  },
  savingsBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  savingsCardTitle: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  savingsCdiPill: {
    backgroundColor: 'rgba(0, 210, 106, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(0, 210, 106, 0.4)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  savingsCdiPillText: {
    color: '#00d26a',
    fontSize: 10,
    fontWeight: '700',
  },
  savingsCardSubtitle: {
    color: '#8e929a',
    fontSize: 11,
    lineHeight: 15,
  },
  savingsCardArrow: {
    color: '#8e929a',
    fontSize: 16,
    fontWeight: '700',
    marginLeft: 8,
  },
  section: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  sectionSubtitle: {
    fontSize: 11,
    color: '#8e929a',
  },
  sectionActionText: {
    fontSize: 12,
    color: '#ff5500',
    fontWeight: '600',
  },
  emptyCard: {
    backgroundColor: '#12141a',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#1d212b',
    alignItems: 'center',
    gap: 10,
  },
  emptyText: {
    color: '#8e929a',
    fontSize: 12,
    textAlign: 'center',
  },
  connectButtonSmall: {
    backgroundColor: '#ff5500',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  connectButtonText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  bankCard: {
    backgroundColor: '#12141a',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1d212b',
    gap: 4,
  },
  bankCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  bankName: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  bankBalance: {
    color: '#ff5500',
    fontSize: 13,
    fontWeight: '700',
  },
  bankCoordinates: {
    color: '#8e929a',
    fontSize: 11,
  },
  txRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#12141a',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#1d212b',
  },
  txDescription: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  txCategory: {
    color: '#8e929a',
    fontSize: 11,
    marginTop: 2,
  },
  txAmount: {
    fontSize: 13,
    fontWeight: '700',
  },
  txCredit: {
    color: '#10b981',
  },
  txDebit: {
    color: '#ffffff',
  },
});
