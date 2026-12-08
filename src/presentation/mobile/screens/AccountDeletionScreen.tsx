/**
 * AccountDeletionScreen.tsx: exclusão da conta pelo próprio usuário.
 *
 * Passos: explicação e palavra EXCLUIR → biometria (ou senha e código por
 * e-mail) → servidor exclui → cofre do aparelho limpo → login.
 * Regras do fluxo: `src/core/account/account-deletion.flow.ts`.
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  type AccountDeletionDeps,
  type FlowOutcome,
  deleteWithBiometrics,
  deleteWithCode,
  isConfirmationWord,
  resendCode,
  verifyPasswordAndSendCode,
} from '../../../core/account/account-deletion.flow';

interface AccountDeletionScreenProps {
  readonly deps: AccountDeletionDeps;
  readonly email: string;
  readonly onBack: () => void;
  /** Chamado depois que a conta foi excluída e o cofre foi limpo. */
  readonly onDeleted: () => void;
}

type Step = 'intro' | 'password' | 'code' | 'done';

export const AccountDeletionScreen: React.FC<AccountDeletionScreenProps> = ({
  deps,
  email,
  onBack,
  onDeleted,
}) => {
  const [step, setStep] = useState<Step>('intro');
  const [word, setWord] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [hasBiometrics, setHasBiometrics] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [supportEmail, setSupportEmail] = useState<string | null>(null);

  useEffect(() => {
    void deps.hasBiometrics().then(setHasBiometrics);
  }, [deps]);

  const apply = (outcome: FlowOutcome) => {
    if (outcome.kind === 'deleted') {
      setStep('done');
      return;
    }
    if (outcome.kind === 'code_sent') {
      setMessage(null);
      setSupportEmail(null);
      setPassword('');
      setInfo(`Enviamos um código para ${outcome.emailMasked}. Ele vale ${outcome.expiresInMinutes} minutos.`);
      setStep('code');
      return;
    }
    setMessage(outcome.message);
    setSupportEmail(outcome.supportEmail);
  };

  const run = async (action: () => Promise<FlowOutcome>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      apply(await action());
    } finally {
      setBusy(false);
    }
  };

  const openSupport = () => {
    const to = supportEmail ?? '';
    if (!to) return;
    void Linking.openURL(`mailto:${to}?subject=${encodeURIComponent('Exclusão de conta Nexo')}`);
  };

  const wordOk = isConfirmationWord(word);

  if (step === 'done') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.doneBox}>
          <Text style={styles.doneTitle}>Conta excluída</Text>
          <Text style={styles.paragraph}>
            Seus dados foram apagados e este aparelho saiu da conta. Obrigado por ter usado o Nexo.
          </Text>
          <TouchableOpacity style={styles.primaryButton} onPress={onDeleted} accessibilityRole="button">
            <Text style={styles.primaryButtonText}>Voltar ao início</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton} disabled={busy}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Excluir conta</Text>
        <View style={styles.topBarSpacer}>{busy && <ActivityIndicator color="#f87171" />}</View>
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Text style={styles.cardTitle}>O que acontece</Text>
            <Text style={styles.paragraph}>
              • Seu perfil, tabelas, caixinhas, aparelhos e preferências são apagados.{'\n'}
              • O login {email ? `(${email}) ` : ''}deixa de existir, no app e no portal.{'\n'}
              • Registros de transações e de segurança ficam guardados pelo prazo legal, sem seu
              nome, e-mail ou IP.{'\n'}
              • Não é possível desfazer.
            </Text>
            <Text style={styles.hint}>
              Se houver saldo ou pagamento em andamento, a exclusão é recusada e indicamos o suporte.
            </Text>
          </View>

          {step === 'intro' && (
            <View style={styles.card}>
              <Text style={styles.label}>Digite EXCLUIR para confirmar</Text>
              <TextInput
                value={word}
                onChangeText={setWord}
                autoCapitalize="characters"
                autoCorrect={false}
                style={styles.input}
                placeholder="EXCLUIR"
                placeholderTextColor="#4b5563"
                accessibilityLabel="Palavra de confirmação"
              />
              {hasBiometrics && (
                <TouchableOpacity
                  style={[styles.dangerButton, (!wordOk || busy) && styles.buttonDisabled]}
                  disabled={!wordOk || busy}
                  onPress={() => void run(() => deleteWithBiometrics(deps))}
                  accessibilityRole="button"
                >
                  <Text style={styles.dangerButtonText}>Excluir com biometria</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[
                  hasBiometrics ? styles.secondaryButton : styles.dangerButton,
                  (!wordOk || busy) && styles.buttonDisabled,
                ]}
                disabled={!wordOk || busy}
                onPress={() => {
                  setMessage(null);
                  setStep('password');
                }}
                accessibilityRole="button"
              >
                <Text style={hasBiometrics ? styles.secondaryButtonText : styles.dangerButtonText}>
                  {hasBiometrics ? 'Usar senha e código por e-mail' : 'Continuar com senha e código'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {step === 'password' && (
            <View style={styles.card}>
              <Text style={styles.label}>Senha da conta</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                textContentType="password"
                style={styles.input}
                accessibilityLabel="Senha da conta"
              />
              <Text style={styles.hint}>Depois enviamos um código para o e-mail da conta.</Text>
              <TouchableOpacity
                style={[styles.dangerButton, (!password || busy) && styles.buttonDisabled]}
                disabled={!password || busy}
                onPress={() => void run(() => verifyPasswordAndSendCode(deps, password))}
                accessibilityRole="button"
              >
                <Text style={styles.dangerButtonText}>Enviar código</Text>
              </TouchableOpacity>
            </View>
          )}

          {step === 'code' && (
            <View style={styles.card}>
              {info && <Text style={styles.paragraph}>{info}</Text>}
              <Text style={styles.label}>Código recebido por e-mail</Text>
              <TextInput
                value={code}
                onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                maxLength={6}
                style={[styles.input, styles.codeInput]}
                accessibilityLabel="Código de 6 números"
              />
              <TouchableOpacity
                style={[styles.dangerButton, (code.length !== 6 || busy) && styles.buttonDisabled]}
                disabled={code.length !== 6 || busy}
                onPress={() => void run(() => deleteWithCode(deps, code))}
                accessibilityRole="button"
              >
                <Text style={styles.dangerButtonText}>Excluir definitivamente</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryButton, busy && styles.buttonDisabled]}
                disabled={busy}
                onPress={() => void run(() => resendCode(deps))}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>Reenviar código</Text>
              </TouchableOpacity>
            </View>
          )}

          {message && (
            <View style={styles.errorBox} accessibilityLiveRegion="polite">
              <Text style={styles.errorText}>{message}</Text>
              {supportEmail && (
                <TouchableOpacity onPress={openSupport} accessibilityRole="link">
                  <Text style={styles.supportLink}>Falar com o suporte</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0c0e' },
  flex: { flex: 1 },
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
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  card: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  cardTitle: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  paragraph: { color: '#d1d5db', fontSize: 13, lineHeight: 20 },
  hint: { color: '#8e929a', fontSize: 12, lineHeight: 17 },
  label: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderColor: '#2a2f3c',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#ffffff',
    fontSize: 15,
  },
  codeInput: { letterSpacing: 8, textAlign: 'center', fontSize: 20 },
  dangerButton: { backgroundColor: '#dc2626', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  dangerButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#2a2f3c',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  secondaryButtonText: { color: '#d1d5db', fontSize: 13, fontWeight: '600' },
  primaryButton: { backgroundColor: '#ff5500', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  primaryButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  buttonDisabled: { opacity: 0.4 },
  errorBox: { backgroundColor: '#2a1212', borderRadius: 12, padding: 12, gap: 8 },
  errorText: { color: '#fca5a5', fontSize: 13, lineHeight: 19 },
  supportLink: { color: '#ff5500', fontSize: 13, fontWeight: '700' },
  doneBox: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  doneTitle: { color: '#ffffff', fontSize: 22, fontWeight: '700' },
});
