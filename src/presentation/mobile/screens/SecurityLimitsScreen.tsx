/**
 * SecurityLimitsScreen.tsx: limites de transferência e preferências.
 *
 * - "Válido agora" vem do servidor, que é quem aplica os limites.
 * - O usuário pode definir um limite diário próprio, sempre abaixo do teto do
 *   servidor. Reduzir vale na hora; aumentar só depois de 24 horas, com aviso
 *   por push e pedido de biometria aqui no app.
 * - A preferência de comprovante por e-mail também fica aqui.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type {
  MobilePendingRaise,
  MobilePreferences,
  MobileTransferLimits,
  NexoBffApiDataSource,
} from '../../../data';

interface SecurityLimitsScreenProps {
  readonly bffClient: NexoBffApiDataSource;
  /** Pede biometria; `true` quando confirmada. */
  readonly onAuthorize: (reason: string) => Promise<boolean>;
  readonly onBack: () => void;
}

const formatCurrency = (val: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

const toInput = (value: number | null): string => (value === null ? '' : String(Math.round(value)));

/** Campo vazio = teto do servidor. Devolve `undefined` quando o texto é inválido. */
function parseLimitInput(text: string, cap: number): number | null | undefined {
  const digits = text.replace(/\D/g, '');
  if (!digits) return null;
  const value = parseInt(digits, 10);
  if (!Number.isFinite(value) || value < 1) return undefined;
  return value >= cap ? null : value;
}

function describePending(pending: MobilePendingRaise | null): string | null {
  if (!pending) return null;
  const when = new Date(pending.effectiveAtIso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const target = pending.valueBrl === null ? 'o teto do servidor' : formatCurrency(pending.valueBrl);
  return `Aumento para ${target} agendado para ${when}.`;
}

export const SecurityLimitsScreen: React.FC<SecurityLimitsScreenProps> = ({
  bffClient,
  onAuthorize,
  onBack,
}) => {
  const [limits, setLimits] = useState<MobileTransferLimits | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<MobilePreferences | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [dayText, setDayText] = useState('');
  const [nightText, setNightText] = useState('');
  const [emailReceipts, setEmailReceipts] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const applyPrefs = useCallback((value: MobilePreferences) => {
    setPrefs(value);
    setDayText(toInput(value.dayDailyLimitBrl));
    setNightText(toInput(value.nightDailyLimitBrl));
    setEmailReceipts(value.emailReceipts);
  }, []);

  const loadLimits = useCallback(async () => {
    const result = await bffClient.fetchTransferLimits();
    if (result.isRight()) {
      setLimits(result.value);
      setError(null);
    } else {
      setError(result.value.message);
    }
  }, [bffClient]);

  useEffect(() => {
    let isMounted = true;
    void loadLimits();
    void bffClient.fetchPreferences().then((result) => {
      if (!isMounted) return;
      if (result.isRight()) applyPrefs(result.value);
      else setPrefsError(result.value.message);
    });
    return () => {
      isMounted = false;
    };
  }, [applyPrefs, bffClient, loadLimits]);

  const available =
    limits && limits.spentTodayBrl !== null
      ? Math.max(0, limits.dailyBrl - limits.spentTodayBrl)
      : null;

  const handleSave = async () => {
    if (!prefs || isSaving) return;
    const day = parseLimitInput(dayText, prefs.serverLimits.day.dailyBrl);
    const night = parseLimitInput(nightText, prefs.serverLimits.night.dailyBrl);
    if (day === undefined || night === undefined) {
      Alert.alert('Valor inválido', 'Use valores inteiros a partir de R$ 1. Deixe vazio para usar o teto.');
      return;
    }

    const effective = (value: number | null, cap: number) => value ?? cap;
    const isRaise =
      effective(day, prefs.serverLimits.day.dailyBrl) >
        effective(prefs.dayDailyLimitBrl, prefs.serverLimits.day.dailyBrl) ||
      effective(night, prefs.serverLimits.night.dailyBrl) >
        effective(prefs.nightDailyLimitBrl, prefs.serverLimits.night.dailyBrl);

    if (isRaise && !(await onAuthorize('Confirme para aumentar seu limite PIX'))) return;

    setIsSaving(true);
    const result = await bffClient.updatePreferences({
      dayDailyLimitBrl: day,
      nightDailyLimitBrl: night,
      emailReceipts,
    });
    setIsSaving(false);
    if (result.isLeft()) {
      Alert.alert('Preferências não salvas', result.value.message);
      return;
    }
    applyPrefs(result.value);
    void loadLimits();
    Alert.alert(
      'Preferências salvas',
      isRaise
        ? 'Reduções valem agora. O aumento só vale daqui a 24 horas, e você recebe um aviso.'
        : 'As mudanças já valem.',
    );
  };

  const pendingNotes = prefs
    ? [describePending(prefs.pendingDay), describePending(prefs.pendingNight)].filter(
        (note): note is string => note !== null,
      )
    : [];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Limites e preferências</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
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
          <Text style={styles.securitySettingsTitle}>SEUS LIMITES DIÁRIOS</Text>
          {!prefs && (
            <Text style={styles.securityDesc}>{prefsError ?? 'Carregando preferências...'}</Text>
          )}
          {prefs && (
            <>
              <View style={styles.prefRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.securityName}>Durante o dia</Text>
                  <Text style={styles.securityDesc}>
                    Teto do servidor: {formatCurrency(prefs.serverLimits.day.dailyBrl)}
                  </Text>
                </View>
                <TextInput
                  style={styles.prefInput}
                  value={dayText}
                  onChangeText={setDayText}
                  keyboardType="number-pad"
                  placeholder="Teto"
                  placeholderTextColor="#6b7280"
                  maxLength={9}
                />
              </View>
              <View style={styles.divider} />
              <View style={styles.prefRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.securityName}>
                    À noite ({prefs.serverLimits.nightStartHour}h às {prefs.serverLimits.nightEndHour}h)
                  </Text>
                  <Text style={styles.securityDesc}>
                    Teto do servidor: {formatCurrency(prefs.serverLimits.night.dailyBrl)}
                  </Text>
                </View>
                <TextInput
                  style={styles.prefInput}
                  value={nightText}
                  onChangeText={setNightText}
                  keyboardType="number-pad"
                  placeholder="Teto"
                  placeholderTextColor="#6b7280"
                  maxLength={9}
                />
              </View>
              {pendingNotes.map((note) => (
                <Text key={note} style={styles.pendingText}>⏳ {note}</Text>
              ))}
              <View style={styles.divider} />
              <View style={styles.securityRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.securityName}>Comprovante por e-mail</Text>
                  <Text style={styles.securityDesc}>
                    Envia o comprovante de cada PIX ou boleto pago. O alerta de
                    segurança por e-mail continua sempre ligado.
                  </Text>
                </View>
                <Switch
                  value={emailReceipts}
                  onValueChange={setEmailReceipts}
                  trackColor={{ true: '#ff5500', false: '#2a2f3c' }}
                />
              </View>
              <TouchableOpacity
                style={[styles.saveButton, isSaving && { opacity: 0.5 }]}
                onPress={() => void handleSave()}
                disabled={isSaving}
              >
                {isSaving ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.saveButtonText}>Salvar preferências</Text>
                )}
              </TouchableOpacity>
              <Text style={styles.securityDesc}>
                Deixe vazio para usar o teto do servidor. Reduzir vale na hora;
                aumentar vale depois de 24 horas.
              </Text>
            </>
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
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  prefInput: {
    width: 110,
    backgroundColor: '#181b24',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#ffffff',
    fontSize: 15,
    textAlign: 'right',
  },
  pendingText: {
    color: '#fbbf24',
    fontSize: 12,
    lineHeight: 17,
  },
  saveButton: {
    backgroundColor: '#ff5500',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  saveButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});

