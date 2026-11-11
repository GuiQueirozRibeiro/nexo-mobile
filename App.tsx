/**
 * App.tsx: ponto de entrada do Nexo Finance Mobile (React Native + Expo).
 *
 * - Sessão real: login no Firebase Auth, refresh token no cofre do aparelho.
 * - Bloqueio por biometria ao abrir e ao voltar do segundo plano.
 * - Todos os dados e operações passam pelo BFF, sempre com o token do usuário.
 * - Nenhuma tela recebe dado de exemplo: sem resposta do servidor, a tela mostra
 *   o estado vazio ou o erro.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  type AppStateStatus,
  StyleSheet,
  View,
} from 'react-native';
import { registerRootComponent } from 'expo';
import { fetch as expoFetch } from 'expo/fetch';
import { StatusBar } from 'expo-status-bar';
import {
  type AuthSession,
  AuthSessionService,
  DeviceSecureStore,
} from './src/core';
import {
  AssistantChatDataSource,
  type AssistantPixAction,
  type MobileAlert,
  type MobileOverview,
  NexoBffApiDataSource,
  type StreamingFetch,
} from './src/data';
import { AppLockScreen } from './src/presentation/mobile/screens/AppLockScreen';
import { AssistantScreen } from './src/presentation/mobile/screens/AssistantScreen';
import { DashboardScreen } from './src/presentation/mobile/screens/DashboardScreen';
import {
  PayCodeScreen,
  type PayCodeTarget,
} from './src/presentation/mobile/screens/PayCodeScreen';
import { PixQrScannerScreen } from './src/presentation/mobile/screens/PixQrScannerScreen';
import {
  type PixTransferPrefill,
  PixTransferScreen,
} from './src/presentation/mobile/screens/PixTransferScreen';
import { SecurityLimitsScreen } from './src/presentation/mobile/screens/SecurityLimitsScreen';
import {
  type MobileTransaction,
  StatementScreen,
} from './src/presentation/mobile/screens/StatementScreen';

const authService = new AuthSessionService(
  new DeviceSecureStore(),
  process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
);

const bffClient = new NexoBffApiDataSource(() => authService.getIdToken());

const assistantChat = new AssistantChatDataSource(
  bffClient.baseUrl,
  () => bffClient.buildAuthHeaders(),
  expoFetch as unknown as StreamingFetch,
);

const ASSISTANT_NAME =
  process.env.EXPO_PUBLIC_ASSISTANT_NAME?.trim() || 'Tino';

type ActiveScreen =
  | 'DASHBOARD'
  | 'PIX_TRANSFER'
  | 'PIX_QR_SCANNER'
  | 'PAY_CODE'
  | 'SECURITY_LIMITS'
  | 'STATEMENT'
  | 'ASSISTANT';

export default function App() {
  const [isRestoring, setIsRestoring] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLocked, setIsLocked] = useState(true);
  const [currentScreen, setCurrentScreen] = useState<ActiveScreen>('DASHBOARD');
  const [pixPrefill, setPixPrefill] = useState<PixTransferPrefill | undefined>();
  const [payTarget, setPayTarget] = useState<PayCodeTarget | null>(null);
  const [assistantQuestion, setAssistantQuestion] = useState<string | undefined>();
  const [alerts, setAlerts] = useState<readonly MobileAlert[]>([]);

  const [overview, setOverview] = useState<MobileOverview | null>(null);
  const [nexoBalance, setNexoBalance] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Recupera a sessão guardada no cofre do aparelho.
  useEffect(() => {
    let isMounted = true;
    void authService.restore().then((restored) => {
      if (!isMounted) return;
      setSession(restored);
      setIsRestoring(false);
    });
    return () => {
      isMounted = false;
    };
  }, []);

  // Bloqueia ao voltar do segundo plano. O estado "inactive" não conta: ele também
  // ocorre durante o Face ID e os diálogos de permissão, com o app ainda na tela.
  const wentToBackgroundRef = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState === 'background') {
          wentToBackgroundRef.current = true;
          authService.forgetIdToken();
        } else if (nextState === 'active' && wentToBackgroundRef.current) {
          wentToBackgroundRef.current = false;
          setIsLocked(true);
        }
      },
    );
    return () => {
      subscription.remove();
    };
  }, []);

  const refreshData = useCallback(async () => {
    setIsRefreshing(true);
    const [overviewResult, balanceResult, alertsResult] = await Promise.all([
      bffClient.fetchOverview(),
      bffClient.fetchAsaasBalance(),
      bffClient.fetchAlerts(),
    ]);
    // Falha ao buscar alertas não vira alerta falso: a lista só fica vazia.
    setAlerts(alertsResult.isRight() ? alertsResult.value : []);

    if (overviewResult.isRight()) {
      setOverview(overviewResult.value);
      setLoadError(null);
    } else {
      setLoadError(overviewResult.value.message);
    }
    // Quem não é titular da conta Nexo recebe recusa do servidor: o saldo fica indisponível.
    setNexoBalance(balanceResult.isRight() ? balanceResult.value : null);
    setIsRefreshing(false);
  }, []);

  const handleUnlock = useCallback(
    (unlocked: AuthSession) => {
      setSession(unlocked);
      setIsLocked(false);
      void refreshData();
    },
    [refreshData],
  );

  const handleSignOut = useCallback(() => {
    void authService.signOut();
    setSession(null);
    setOverview(null);
    setAlerts([]);
    setNexoBalance(null);
    setLoadError(null);
    setPixPrefill(undefined);
    setPayTarget(null);
    setAssistantQuestion(undefined);
    setCurrentScreen('DASHBOARD');
    setIsLocked(true);
  }, []);

  const goToDashboard = useCallback(() => {
    setPixPrefill(undefined);
    setPayTarget(null);
    setAssistantQuestion(undefined);
    setCurrentScreen('DASHBOARD');
  }, []);

  const openPayCode = useCallback((target: PayCodeTarget) => {
    setPayTarget(target);
    setCurrentScreen('PAY_CODE');
  }, []);

  const openTransfer = useCallback((prefill?: PixTransferPrefill) => {
    setPixPrefill(prefill);
    setCurrentScreen('PIX_TRANSFER');
  }, []);

  const handleAssistantPix = useCallback(
    (action: AssistantPixAction) => {
      openTransfer({
        pixKey: action.pixKey,
        amount: action.amountBrl,
        description: action.description,
      });
    },
    [openTransfer],
  );

  const statementTransactions = useMemo<readonly MobileTransaction[]>(
    () =>
      (overview?.transactions ?? []).map((tx) => ({
        id: tx.id,
        description: tx.title,
        amount: tx.amount,
        category: tx.categoryLabel,
        date: new Date(tx.dateIso).toLocaleDateString('pt-BR'),
        dateIso: tx.dateIso,
        type: tx.type === 'INCOME' ? 'CREDIT' : 'DEBIT',
        bankName: tx.institution,
      })),
    [overview],
  );

  if (isRestoring) {
    return (
      <View style={[styles.root, styles.centered]}>
        <StatusBar style="light" />
        <ActivityIndicator color="#ff5500" />
      </View>
    );
  }

  if (isLocked || !session) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <AppLockScreen
          authService={authService}
          session={session}
          onUnlockSuccess={handleUnlock}
          onSignOut={handleSignOut}
        />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      {currentScreen === 'DASHBOARD' && (
        <DashboardScreen
          userName={session.displayName}
          assistantName={ASSISTANT_NAME}
          overview={overview}
          alerts={alerts}
          onOpenAlert={(alert) => {
            setAssistantQuestion(alert.followUpQuestion);
            setCurrentScreen('ASSISTANT');
          }}
          nexoBalance={nexoBalance}
          loadError={loadError}
          isRefreshing={isRefreshing}
          onRefresh={() => void refreshData()}
          onOpenPix={() => openTransfer()}
          onOpenLimits={() => setCurrentScreen('SECURITY_LIMITS')}
          onOpenStatement={() => setCurrentScreen('STATEMENT')}
          onOpenQrScanner={() => setCurrentScreen('PIX_QR_SCANNER')}
          onOpenAssistant={() => setCurrentScreen('ASSISTANT')}
          onLockApp={() => setIsLocked(true)}
          onSignOut={handleSignOut}
        />
      )}

      {currentScreen === 'PIX_TRANSFER' && (
        <PixTransferScreen
          bffClient={bffClient}
          payerName={session.displayName}
          prefill={pixPrefill}
          onBack={goToDashboard}
          onTransferDone={() => void refreshData()}
        />
      )}

      {currentScreen === 'PIX_QR_SCANNER' && (
        <PixQrScannerScreen
          onBack={goToDashboard}
          onPixKey={(pixKey) => openTransfer({ pixKey })}
          onPayPixQr={(payload) => openPayCode({ kind: 'PIX_QR', payload })}
          onPayBoleto={(digitableLine) => openPayCode({ kind: 'BILL', digitableLine })}
        />
      )}

      {currentScreen === 'PAY_CODE' && payTarget && (
        <PayCodeScreen
          bffClient={bffClient}
          target={payTarget}
          onBack={goToDashboard}
          onPaid={() => void refreshData()}
        />
      )}

      {currentScreen === 'SECURITY_LIMITS' && (
        <SecurityLimitsScreen bffClient={bffClient} onBack={goToDashboard} />
      )}

      {currentScreen === 'STATEMENT' && (
        <StatementScreen onBack={goToDashboard} transactions={statementTransactions} />
      )}

      {currentScreen === 'ASSISTANT' && (
        <AssistantScreen
          assistantName={ASSISTANT_NAME}
          chat={assistantChat}
          initialQuestion={assistantQuestion}
          onBack={goToDashboard}
          onReviewPix={handleAssistantPix}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0b0c0e',
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});

registerRootComponent(App);
