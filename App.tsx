/**
 * App.tsx: ponto de entrada do Nexo Finance Mobile (React Native + Expo).
 *
 * - Sessão real: login no Firebase Auth, refresh token no cofre do aparelho.
 * - Bloqueio por biometria ao abrir, ao voltar do segundo plano e por
 *   inatividade, conforme as configurações de segurança do usuário.
 * - Tela coberta no alternador de apps.
 * - Modo Rua: teto por operação fora das redes Wi-Fi seguras.
 * - Push real: o aparelho é cadastrado no BFF e o servidor envia os alertas.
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
  Text,
  View,
} from 'react-native';
import { registerRootComponent } from 'expo';
import { fetch as expoFetch } from 'expo/fetch';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  type AuthSession,
  AuthSessionService,
  BiometricSecurityService,
  DEFAULT_SECURITY_SETTINGS,
  DeviceSecureStore,
  type SecuritySettings,
  SecuritySettingsStore,
  ValidationFailure,
  evaluateStreetMode,
  isLoosening,
  left,
  shouldLockOnResume,
  streetModeRefusal,
} from './src/core';
import {
  PushRegistrationService,
  installForegroundNotificationHandler,
} from './src/core/notifications/push-registration.service';
import { NetworkContextService } from './src/core/security/network-context.service';
import type { AccountDeletionDeps } from './src/core/account/account-deletion.flow';
import {
  AssistantChatDataSource,
  type AssistantPixAction,
  type MobileAlert,
  type MobileOverview,
  NexoBffApiDataSource,
  type StreamingFetch,
} from './src/data';
import { AccountDeletionScreen } from './src/presentation/mobile/screens/AccountDeletionScreen';
import { AppLockScreen } from './src/presentation/mobile/screens/AppLockScreen';
import { AssistantScreen } from './src/presentation/mobile/screens/AssistantScreen';
import { CardsScreen } from './src/presentation/mobile/screens/CardsScreen';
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
import { SavingsBoxesScreen } from './src/presentation/mobile/screens/SavingsBoxesScreen';
import { SecurityLimitsScreen } from './src/presentation/mobile/screens/SecurityLimitsScreen';
import { SecuritySettingsScreen } from './src/presentation/mobile/screens/SecuritySettingsScreen';
import {
  type MobileTransaction,
  StatementScreen,
} from './src/presentation/mobile/screens/StatementScreen';

const secureStore = new DeviceSecureStore();

const authService = new AuthSessionService(
  secureStore,
  process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
);

const bffClient = new NexoBffApiDataSource(
  () => authService.getIdToken(),
  undefined,
  () => authService.getFreshIdToken(),
);
const settingsStore = new SecuritySettingsStore(secureStore);
const networkService = new NetworkContextService();
const biometricService = new BiometricSecurityService();
const pushService = new PushRegistrationService(bffClient, secureStore);

installForegroundNotificationHandler();

/** Intervalo da checagem de inatividade. */
const INACTIVITY_TICK_MS = 15_000;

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
  | 'ASSISTANT'
  | 'CARDS'
  | 'SAVINGS'
  | 'SECURITY_SETTINGS'
  | 'ACCOUNT_DELETION';

/** Tela aberta ao tocar numa notificação, conforme o `kind` enviado pelo servidor. */
function screenForNotification(kind: unknown): ActiveScreen | null {
  if (kind === 'PIX_IN' || kind === 'PIX_OUT' || kind === 'PIX_FAILED') return 'STATEMENT';
  if (kind === 'SECURITY') return 'SECURITY_SETTINGS';
  return null;
}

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

  const [settings, setSettings] = useState<SecuritySettings>(DEFAULT_SECURITY_SETTINGS);
  const settingsRef = useRef<SecuritySettings>(DEFAULT_SECURITY_SETTINGS);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [isCovered, setIsCovered] = useState(false);
  const [pendingScreen, setPendingScreen] = useState<ActiveScreen | null>(null);

  const applySettings = useCallback((next: SecuritySettings) => {
    settingsRef.current = next;
    setSettings(next);
  }, []);

  // Recupera a sessão e as configurações de segurança do usuário. Com
  // "Pedir biometria ao abrir" desligado, o app abre direto.
  const refreshDataRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    let isMounted = true;
    void (async () => {
      const restored = await authService.restore();
      const loaded = restored
        ? await settingsStore.load(restored.uid)
        : DEFAULT_SECURITY_SETTINGS;
      if (!isMounted) return;
      applySettings(loaded);
      setSession(restored);
      if (restored && !loaded.lockOnLaunch) {
        setIsLocked(false);
        void refreshDataRef.current();
      }
      setIsRestoring(false);
    })();
    return () => {
      isMounted = false;
    };
  }, [applySettings]);

  // Segundo plano: cobre a tela (alternador de apps) e, ao voltar, bloqueia se
  // passou do tempo escolhido. "inactive" só cobre: também ocorre durante o
  // Face ID e os diálogos de permissão, com o app ainda na tela.
  const backgroundedAtRef = useRef<number | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState === 'inactive') {
          setIsCovered(true);
        } else if (nextState === 'background') {
          setIsCovered(true);
          backgroundedAtRef.current = Date.now();
          authService.forgetIdToken();
        } else if (nextState === 'active') {
          setIsCovered(false);
          const since = backgroundedAtRef.current;
          backgroundedAtRef.current = null;
          if (since !== null && shouldLockOnResume(settingsRef.current, since, Date.now())) {
            setIsLocked(true);
          }
        }
      },
    );
    return () => {
      subscription.remove();
    };
  }, []);

  // Inatividade: qualquer toque renova o prazo.
  const lastTouchRef = useRef(Date.now());
  const markActivity = useCallback(() => {
    lastTouchRef.current = Date.now();
    return false;
  }, []);
  useEffect(() => {
    if (isLocked) return;
    lastTouchRef.current = Date.now();
    const timer = setInterval(() => {
      const limitMs = settingsRef.current.inactivityMinutes * 60_000;
      if (Date.now() - lastTouchRef.current >= limitMs) setIsLocked(true);
    }, INACTIVITY_TICK_MS);
    return () => clearInterval(timer);
  }, [isLocked]);

  // Toque numa notificação: abre a tela certa depois do desbloqueio.
  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) => {
      const target = screenForNotification(response?.notification.request.content.data?.kind);
      if (target) setPendingScreen(target);
    };
    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined);
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!isLocked && session && pendingScreen) {
      setCurrentScreen(pendingScreen);
      setPendingScreen(null);
    }
  }, [isLocked, pendingScreen, session]);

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
  refreshDataRef.current = refreshData;

  /** Pede biometria (ou senha do aparelho). */
  const authorize = useCallback(async (reason: string): Promise<boolean> => {
    const result = await biometricService.authenticateAppUnlock({ promptMessage: reason });
    return result.isRight();
  }, []);

  const handleSaveSettings = useCallback(
    async (next: SecuritySettings): Promise<string | null> => {
      if (!session) return 'Sessão encerrada.';
      if (
        isLoosening(settingsRef.current, next) &&
        !(await authorize('Confirme para mudar a segurança'))
      ) {
        return 'Biometria não confirmada. Nada foi alterado.';
      }
      try {
        await settingsStore.save(session.uid, next);
        applySettings(await settingsStore.load(session.uid));
        return null;
      } catch {
        return 'Não foi possível salvar no cofre do aparelho.';
      }
    },
    [applySettings, authorize, session],
  );

  const checkStreetMode = useCallback(async (amountBrl: number) => {
    const street = settingsRef.current.streetMode;
    if (!street.enabled) return null;
    return streetModeRefusal(evaluateStreetMode(street, await networkService.current()), amountBrl);
  }, []);

  const handleTogglePush = useCallback(
    async (enable: boolean): Promise<string | null> => {
      // Desligar alertas também afrouxa a proteção: quem pega o celular não pode
      // silenciar o aviso de PIX sem o dono.
      if (!enable && !(await authorize('Confirme para desligar os alertas da conta'))) {
        return 'Biometria não confirmada. Os alertas continuam ligados.';
      }
      const result = enable ? await pushService.enable() : await pushService.disable();
      setPushEnabled(await pushService.isEnabled());
      return result.isLeft() ? result.value.message : null;
    },
    [authorize],
  );

  // Uma vez por abertura do app: atualiza o cadastro do aparelho se o push está ligado.
  const pushSyncedRef = useRef(false);
  useEffect(() => {
    if (isLocked || !session || pushSyncedRef.current) return;
    pushSyncedRef.current = true;
    void pushService.refresh().then(async () => setPushEnabled(await pushService.isEnabled()));
  }, [isLocked, session]);

  const handleUnlock = useCallback(
    (unlocked: AuthSession) => {
      setSession(unlocked);
      setIsLocked(false);
      void settingsStore.load(unlocked.uid).then(applySettings);
      void refreshData();
    },
    [applySettings, refreshData],
  );

  /** Zera o estado da tela e volta ao login. Não mexe no cofre nem no servidor. */
  const resetToLogin = useCallback(() => {
    pushSyncedRef.current = false;
    setPushEnabled(false);
    applySettings(DEFAULT_SECURITY_SETTINGS);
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
  }, [applySettings]);

  const handleSignOut = useCallback(() => {
    // Descadastra o aparelho antes de apagar o token da sessão: `signOut` só
    // roda depois que o pedido ao servidor terminar (com sucesso ou não).
    void (async () => {
      await pushService.disable().catch(() => undefined);
      await authService.signOut();
    })();
    resetToLogin();
  }, [resetToLogin]);

  /** Peças do fluxo de exclusão de conta, presas à sessão atual. */
  const accountDeletionDeps = useMemo<AccountDeletionDeps | null>(() => {
    if (!session) return null;
    const { uid, email } = session;
    return {
      api: bffClient,
      hasBiometrics: async () => {
        const caps = await biometricService.getCapabilities();
        return caps.hasHardware && caps.isEnrolled && caps.primaryType !== 'NONE';
      },
      confirmBiometrics: () =>
        biometricService.authenticateAppUnlock({
          promptMessage: 'Confirme a exclusão da sua conta',
          allowDevicePasscode: false,
        }),
      verifyPassword: async (password) => {
        const result = await authService.signIn(email, password);
        if (result.isRight() && result.value.uid !== uid) {
          await authService.signOut();
          return left(new ValidationFailure('A senha não é desta conta.'));
        }
        return result;
      },
      clearLocalData: async () => {
        // O servidor já apagou a conta e os aparelhos: limpa só o cofre local.
        await settingsStore.clear(uid).catch(() => undefined);
        await pushService.forgetLocal().catch(() => undefined);
        await Notifications.setBadgeCountAsync(0).catch(() => undefined);
        await authService.signOut();
      },
    };
  }, [session]);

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

  const privacyCover = isCovered ? (
    <View style={[StyleSheet.absoluteFill, styles.cover]} pointerEvents="none">
      <Text style={styles.coverBrand}>NEXO</Text>
    </View>
  ) : null;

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
        {privacyCover}
      </View>
    );
  }

  return (
    <View
      style={styles.root}
      onStartShouldSetResponderCapture={markActivity}
      onTouchStart={markActivity}
    >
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
          onOpenCards={() => setCurrentScreen('CARDS')}
          onOpenSavings={() => setCurrentScreen('SAVINGS')}
          onOpenSecurity={() => setCurrentScreen('SECURITY_SETTINGS')}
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
          checkStreetMode={checkStreetMode}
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
          checkStreetMode={checkStreetMode}
        />
      )}

      {currentScreen === 'SECURITY_LIMITS' && (
        <SecurityLimitsScreen
          bffClient={bffClient}
          onAuthorize={authorize}
          onBack={goToDashboard}
        />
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

      {currentScreen === 'CARDS' && (
        <CardsScreen
          cards={overview?.creditCards ?? []}
          loadError={loadError}
          onBack={goToDashboard}
        />
      )}

      {currentScreen === 'SAVINGS' && (
        <SavingsBoxesScreen bffClient={bffClient} onBack={goToDashboard} />
      )}

      {currentScreen === 'SECURITY_SETTINGS' && (
        <SecuritySettingsScreen
          settings={settings}
          onSave={handleSaveSettings}
          network={networkService}
          pushEnabled={pushEnabled}
          onTogglePush={handleTogglePush}
          onOpenAccountDeletion={() => setCurrentScreen('ACCOUNT_DELETION')}
          onBack={goToDashboard}
        />
      )}

      {currentScreen === 'ACCOUNT_DELETION' && accountDeletionDeps && (
        <AccountDeletionScreen
          deps={accountDeletionDeps}
          email={session.email}
          onBack={() => setCurrentScreen('SECURITY_SETTINGS')}
          onDeleted={resetToLogin}
        />
      )}

      {privacyCover}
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
  cover: {
    backgroundColor: '#0b0c0e',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
  coverBrand: {
    color: '#ff5500',
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 6,
  },
});

function AppRoot() {
  return (
    <SafeAreaProvider>
      <App />
    </SafeAreaProvider>
  );
}

registerRootComponent(AppRoot);
