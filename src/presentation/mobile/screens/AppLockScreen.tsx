/**
 * AppLockScreen.tsx: entrada e desbloqueio do aplicativo.
 *
 * Dois estados, ambos com verificação real:
 * 1. Sem sessão no aparelho: login com e-mail e senha, validado pelo Firebase Auth.
 * 2. Com sessão: desbloqueio por biometria (ou senha do aparelho). Quem preferir
 *    digitar a senha da conta passa pela mesma validação do Firebase, e a senha
 *    precisa ser da conta que está neste aparelho.
 *
 * Recuperação de senha: e-mail de redefinição enviado pelo Firebase.
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  type AuthSession,
  type AuthSessionService,
  BiometricSecurityService,
  type BiometricCapability,
} from '../../../core';

interface AppLockScreenProps {
  readonly authService: AuthSessionService;
  /** Sessão guardada no aparelho. `null` exige login com e-mail e senha. */
  readonly session: AuthSession | null;
  readonly onUnlockSuccess: (session: AuthSession) => void;
  readonly onSignOut: () => void;
}

export const AppLockScreen: React.FC<AppLockScreenProps> = ({
  authService,
  session,
  onUnlockSuccess,
  onSignOut,
}) => {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<BiometricCapability | null>(null);
  const [isBiometricPending, setIsBiometricPending] = useState(false);
  const [showPasswordLogin, setShowPasswordLogin] = useState(false);

  const [loginEmail, setLoginEmail] = useState(session?.email ?? '');
  const [loginPassword, setLoginPassword] = useState('');
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);

  const biometricService = React.useMemo(
    () => new BiometricSecurityService(),
    [],
  );

  const isMountedRef = useRef(true);
  const pendingRef = useRef(false);

  const triggerBiometricUnlock = useCallback(
    async (allowDevicePasscode: boolean) => {
      if (!session || pendingRef.current) return;
      pendingRef.current = true;
      setIsBiometricPending(true);
      setErrorMessage(null);

      const result = await biometricService.authenticateAppUnlock({
        allowDevicePasscode,
      });

      pendingRef.current = false;
      if (!isMountedRef.current) return;
      setIsBiometricPending(false);

      if (result.isRight() && result.value) {
        onUnlockSuccess(session);
      } else if (result.isLeft()) {
        setErrorMessage(result.value.message);
      }
    },
    [biometricService, onUnlockSuccess, session],
  );

  // Com sessão no aparelho, pede a biometria assim que a tela abre.
  useEffect(() => {
    isMountedRef.current = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    void biometricService.getCapabilities().then((cap) => {
      if (!isMountedRef.current) return;
      setCapabilities(cap);
      if (session) {
        timer = setTimeout(() => {
          if (isMountedRef.current) void triggerBiometricUnlock(false);
        }, 150);
      }
    });

    return () => {
      isMountedRef.current = false;
      if (timer) clearTimeout(timer);
    };
    // Roda uma vez por montagem: a tela é remontada a cada bloqueio.
  }, []);

  const handlePasswordLoginSubmit = async () => {
    if (isSubmittingLogin) return;
    setErrorMessage(null);
    setIsSubmittingLogin(true);

    const expectedUid = session?.uid ?? null;
    const result = await authService.signIn(loginEmail, loginPassword);

    if (!isMountedRef.current) return;
    setIsSubmittingLogin(false);
    setLoginPassword('');

    if (result.isLeft()) {
      setErrorMessage(result.value.message);
      return;
    }
    // Desbloqueio por senha só vale para a conta que já está neste aparelho.
    if (expectedUid && result.value.uid !== expectedUid) {
      await authService.signOut();
      onSignOut();
      return;
    }
    onUnlockSuccess(result.value);
  };

  const handleForgotPassword = async () => {
    const result = await authService.sendPasswordReset(loginEmail);
    if (result.isLeft()) {
      setErrorMessage(result.value.message);
      return;
    }
    Alert.alert(
      'Verifique seu e-mail',
      'Se houver uma conta com esse e-mail, enviamos um link para redefinir a senha.',
    );
  };

  const handleUseAnotherAccount = () => {
    Alert.alert(
      'Sair desta conta',
      'A sessão deste aparelho será encerrada e será preciso entrar com e-mail e senha.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Sair', style: 'destructive', onPress: onSignOut },
      ],
    );
  };

  const biometricLabel = capabilities?.shortLabel ?? 'biometria';
  const biometricIcon = capabilities?.icon ?? '🔒';

  // =========================================================================
  // LOGIN COM E-MAIL E SENHA (sem sessão, ou por escolha do usuário)
  // =========================================================================
  if (!session || showPasswordLogin) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.contentBox}>
          <View style={styles.brandBadge}>
            <Text style={styles.brandBadgeText}>NEXO FINANCE</Text>
          </View>
          <Text style={styles.greetingTitle}>
            {session ? 'Entrar com senha' : 'Acesse sua conta'}
          </Text>
          <Text style={styles.subtitle}>
            {authService.isConfigured
              ? 'Use o e-mail e a senha da sua conta Nexo'
              : 'Aplicativo sem configuração de autenticação'}
          </Text>

          <View style={styles.formCard}>
            <Text style={styles.inputLabel}>E-MAIL</Text>
            <TextInput
              style={styles.textInput}
              placeholder="voce@exemplo.com"
              placeholderTextColor="#6b7280"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="username"
              editable={!session}
              value={loginEmail}
              onChangeText={setLoginEmail}
            />

            <Text style={[styles.inputLabel, { marginTop: 16 }]}>SENHA</Text>
            <TextInput
              style={styles.textInput}
              placeholder="Digite sua senha"
              placeholderTextColor="#6b7280"
              secureTextEntry
              textContentType="password"
              value={loginPassword}
              onChangeText={setLoginPassword}
              onSubmitEditing={() => void handlePasswordLoginSubmit()}
            />

            {errorMessage && <Text style={styles.errorText}>{errorMessage}</Text>}

            <TouchableOpacity
              style={[
                styles.primaryButton,
                { marginTop: 24 },
                isSubmittingLogin && styles.buttonDisabled,
              ]}
              onPress={() => void handlePasswordLoginSubmit()}
              disabled={isSubmittingLogin}
              activeOpacity={0.8}
            >
              {isSubmittingLogin ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.primaryButtonText}>Entrar</Text>
              )}
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.textLink}
            onPress={() => void handleForgotPassword()}
            activeOpacity={0.7}
          >
            <Text style={styles.textLinkLabel}>Esqueci minha senha</Text>
          </TouchableOpacity>

          {session && (
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => {
                setShowPasswordLogin(false);
                setErrorMessage(null);
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.secondaryButtonText}>Voltar para a biometria</Text>
            </TouchableOpacity>
          )}
        </View>
      </SafeAreaView>
    );
  }

  // =========================================================================
  // DESBLOQUEIO POR BIOMETRIA (sessão já existe no aparelho)
  // =========================================================================
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.contentBox}>
        <View style={styles.brandBadge}>
          <Text style={styles.brandBadgeText}>NEXO FINANCE</Text>
        </View>

        <Text style={styles.greetingTitle}>Olá, {session.displayName}</Text>
        <Text style={styles.subtitle}>{session.email}</Text>

        <TouchableOpacity
          style={styles.biometricCircle}
          onPress={() => void triggerBiometricUnlock(false)}
          activeOpacity={0.85}
        >
          <Text style={styles.biometricIcon}>{biometricIcon}</Text>
          {isBiometricPending && (
            <ActivityIndicator
              size="large"
              color="#ff5500"
              style={styles.spinnerOverlay}
            />
          )}
        </TouchableOpacity>

        <Text style={styles.statusLabel}>
          {isBiometricPending
            ? `Aguardando ${biometricLabel}...`
            : `Toque para acessar com ${biometricLabel}`}
        </Text>

        {errorMessage && <Text style={styles.errorText}>{errorMessage}</Text>}

        <View style={styles.actionButtonGroup}>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => void triggerBiometricUnlock(false)}
            activeOpacity={0.8}
            disabled={isBiometricPending}
          >
            <Text style={styles.primaryButtonIcon}>{biometricIcon}</Text>
            <Text style={styles.primaryButtonText}>Acessar com {biometricLabel}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.devicePasscodeButton}
            onPress={() => void triggerBiometricUnlock(true)}
            activeOpacity={0.8}
          >
            <Text style={styles.devicePasscodeIcon}>📱</Text>
            <Text style={styles.devicePasscodeText}>Usar senha do aparelho</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.emailPasswordButton}
            onPress={() => {
              setShowPasswordLogin(true);
              setErrorMessage(null);
            }}
            activeOpacity={0.7}
          >
            <Text style={styles.emailPasswordText}>Entrar com a senha da conta</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.footerLink}
          onPress={handleUseAnotherAccount}
          activeOpacity={0.7}
        >
          <Text style={styles.footerLinkText}>Acessar outra conta</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#090a0d',
  },
  contentBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  brandBadge: {
    backgroundColor: 'rgba(255, 85, 0, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 85, 0, 0.3)',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 5,
    marginBottom: 16,
  },
  brandBadgeText: {
    color: '#ff5500',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2,
  },
  greetingTitle: {
    fontSize: 26,
    fontWeight: '700',
    color: '#ffffff',
    letterSpacing: -0.5,
    marginBottom: 6,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    color: '#9ca3af',
    textAlign: 'center',
    marginBottom: 28,
  },
  biometricCircle: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(255, 85, 0, 0.08)',
    borderWidth: 2,
    borderColor: 'rgba(255, 85, 0, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    position: 'relative',
    shadowColor: '#ff5500',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
  },
  biometricIcon: {
    fontSize: 56,
  },
  spinnerOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  },
  statusLabel: {
    color: '#9ca3af',
    fontSize: 13,
    fontWeight: '500',
    marginBottom: 24,
  },
  errorText: {
    color: '#ef4444',
    fontSize: 12,
    textAlign: 'center',
    marginBottom: 16,
    paddingHorizontal: 12,
  },
  actionButtonGroup: {
    width: '100%',
    gap: 12,
    marginTop: 8,
  },
  primaryButton: {
    width: '100%',
    backgroundColor: '#ff5500',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 16,
    gap: 8,
    shadowColor: '#ff5500',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  primaryButtonIcon: {
    fontSize: 18,
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  devicePasscodeButton: {
    width: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 16,
    gap: 8,
  },
  devicePasscodeIcon: {
    fontSize: 16,
  },
  devicePasscodeText: {
    color: '#e5e7eb',
    fontSize: 14,
    fontWeight: '600',
  },
  emailPasswordButton: {
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emailPasswordText: {
    color: '#9ca3af',
    fontSize: 13,
    fontWeight: '500',
  },
  footerLink: {
    marginTop: 32,
    paddingVertical: 8,
  },
  footerLinkText: {
    color: '#6b7280',
    fontSize: 12,
    fontWeight: '500',
  },
  formCard: {
    width: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 20,
    padding: 20,
    marginTop: 10,
    marginBottom: 20,
  },
  inputLabel: {
    color: '#9ca3af',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.5,
    marginBottom: 8,
  },
  textInput: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: '#ffffff',
    fontSize: 14,
  },
  textLink: {
    paddingVertical: 8,
    marginBottom: 16,
  },
  textLinkLabel: {
    color: '#ff5500',
    fontSize: 13,
    fontWeight: '600',
  },
  secondaryButton: {
    paddingVertical: 12,
  },
  secondaryButtonText: {
    color: '#9ca3af',
    fontSize: 13,
    fontWeight: '500',
  },
  cameraBox: {
    width: '100%',
    height: 240,
    backgroundColor: '#050507',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#ff5500',
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 24,
    padding: 20,
  },
  cameraFrameIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  cameraInstruction: {
    color: '#9ca3af',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  loadingOverlay: {
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    color: '#e5e7eb',
    fontSize: 12,
    fontWeight: '500',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
});
