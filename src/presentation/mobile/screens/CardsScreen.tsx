/**
 * CardsScreen.tsx: cartões de crédito cadastrados no portal.
 *
 * Os dados vêm do snapshot do usuário no Firestore, pelo BFF
 * (`/api/v1/mobile/overview`). A tela só mostra: cadastro e edição ficam no
 * portal web. Nenhum cartão de exemplo aparece.
 */

import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileCreditCard } from '../../../data';

interface CardsScreenProps {
  readonly cards: readonly MobileCreditCard[];
  readonly loadError: string | null;
  readonly onBack: () => void;
}

const formatCurrency = (value: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

const BRAND_LABELS: Readonly<Record<string, string>> = {
  MASTERCARD_BLACK: 'Mastercard Black',
  VISA_INFINITE: 'Visa Infinite',
  ELO_NANQUIM: 'Elo Nanquim',
};

const INVOICE_LABELS: Readonly<Record<MobileCreditCard['invoiceStatus'], string>> = {
  OPEN: 'Fatura aberta',
  CLOSED: 'Fatura fechada',
  PAID: 'Fatura paga',
};

export const CardsScreen: React.FC<CardsScreenProps> = ({ cards, loadError, onBack }) => {
  const totalUsed = cards.reduce((sum, card) => sum + card.usedAmount, 0);
  const totalLimit = cards.reduce((sum, card) => sum + card.totalLimit, 0);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Cartões</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {loadError && <Text style={styles.errorText}>{loadError}</Text>}

        {cards.length === 0 && !loadError && (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Nenhum cartão cadastrado</Text>
            <Text style={styles.emptyText}>
              Cadastre seus cartões no portal Nexo (Minha Conta). Eles aparecem aqui
              com limite usado, fechamento e vencimento.
            </Text>
          </View>
        )}

        {cards.length > 0 && (
          <View style={styles.summaryCard}>
            <Text style={styles.summaryLabel}>USADO EM TODOS OS CARTÕES</Text>
            <Text style={styles.summaryValue}>{formatCurrency(totalUsed)}</Text>
            <Text style={styles.summaryHint}>
              de {formatCurrency(totalLimit)} em limite total
            </Text>
          </View>
        )}

        {cards.map((card) => {
          const ratio = card.totalLimit > 0 ? Math.min(1, card.usedAmount / card.totalLimit) : 0;
          const available = Math.max(0, card.totalLimit - card.usedAmount);
          return (
            <View key={card.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardName}>{card.cardName}</Text>
                  <Text style={styles.cardMeta}>
                    {[BRAND_LABELS[card.brand] ?? card.brand, card.lastFourDigits && `final ${card.lastFourDigits}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.invoiceBadge,
                    card.invoiceStatus === 'CLOSED' && styles.invoiceClosed,
                    card.invoiceStatus === 'PAID' && styles.invoicePaid,
                  ]}
                >
                  <Text style={styles.invoiceText}>{INVOICE_LABELS[card.invoiceStatus]}</Text>
                </View>
              </View>

              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.round(ratio * 100)}%` }]} />
              </View>
              <View style={styles.amountRow}>
                <Text style={styles.amountLabel}>Usado {formatCurrency(card.usedAmount)}</Text>
                <Text style={styles.amountLabel}>Disponível {formatCurrency(available)}</Text>
              </View>
              <Text style={styles.cardMeta}>
                Fecha dia {card.closingDay} · Vence dia {card.dueDay}
              </Text>
            </View>
          );
        })}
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
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  errorText: { color: '#fca5a5', fontSize: 13 },
  emptyCard: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 16,
    padding: 18,
    gap: 6,
  },
  emptyTitle: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  emptyText: { color: '#8e929a', fontSize: 13, lineHeight: 19 },
  summaryCard: {
    backgroundColor: 'rgba(255, 85, 0, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 85, 0, 0.25)',
    borderRadius: 16,
    padding: 16,
    gap: 2,
  },
  summaryLabel: { color: '#ff5500', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  summaryValue: { color: '#ffffff', fontSize: 24, fontWeight: '800' },
  summaryHint: { color: '#8e929a', fontSize: 12 },
  card: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  cardName: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  cardMeta: { color: '#8e929a', fontSize: 12 },
  invoiceBadge: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: '#1f2937',
  },
  invoiceClosed: { backgroundColor: '#3b2a0b' },
  invoicePaid: { backgroundColor: '#0f2a1d' },
  invoiceText: { color: '#ffffff', fontSize: 10, fontWeight: '700' },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: '#1d212b', overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: '#ff5500' },
  amountRow: { flexDirection: 'row', justifyContent: 'space-between' },
  amountLabel: { color: '#d1d5db', fontSize: 12 },
});
