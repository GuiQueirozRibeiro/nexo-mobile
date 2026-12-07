/**
 * AssistantScreen.tsx: conversa com o assistente financeiro.
 *
 * - As respostas vêm do servidor (`/api/assistant/chat`) em streaming e aparecem
 *   conforme o modelo escreve.
 * - O texto recebido é acumulado e aplicado à tela em intervalos curtos, para não
 *   redesenhar a lista a cada pedaço que chega da rede.
 * - Quando o assistente prepara um PIX, a tela mostra a proposta. O envio só
 *   acontece na tela de transferência, depois da biometria.
 * - O microfone transcreve a fala no próprio aparelho e envia o texto como
 *   pergunta. O áudio não sai do aparelho.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ScrollViewInstance } from 'react-native';
import type {
  AssistantChatDataSource,
  AssistantChatMessage,
  AssistantPixAction,
  AssistantStreamEvent,
} from '../../../data';
import { useVoiceInput } from '../hooks/useVoiceInput';

interface ChatItem {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly action?: AssistantPixAction;
  readonly isError?: boolean;
}

interface AssistantScreenProps {
  readonly assistantName: string;
  readonly chat: AssistantChatDataSource;
  /** Pergunta enviada automaticamente ao abrir (por exemplo, vinda de um alerta). */
  readonly initialQuestion?: string;
  readonly onBack: () => void;
  readonly onReviewPix: (action: AssistantPixAction) => void;
}

const FLUSH_INTERVAL_MS = 40;
const MAX_HISTORY_MESSAGES = 20;

const TOOL_STATUS: Readonly<Record<string, string>> = {
  visao_geral: 'Lendo saldos e fluxo do período...',
  gastos_por_categoria: 'Somando gastos por categoria...',
  evolucao_mensal: 'Comparando os meses...',
  buscar_transacoes: 'Procurando lançamentos...',
  assinaturas_recorrentes: 'Conferindo assinaturas...',
  cobrancas_duplicadas: 'Procurando cobranças duplicadas...',
  projecao_de_saldo: 'Projetando o saldo...',
  simular_investimento: 'Consultando o CDI e simulando...',
  preparar_pix: 'Preparando o PIX para sua confirmação...',
};

const SUGGESTIONS: readonly string[] = [
  'Como foram meus gastos nos últimos 3 meses?',
  'Tenho alguma cobrança duplicada?',
  'Alguma assinatura subiu de preço?',
  'Meu saldo aguenta até a próxima receita?',
];

const formatCurrency = (value: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

export const AssistantScreen: React.FC<AssistantScreenProps> = ({
  assistantName,
  chat,
  initialQuestion,
  onBack,
  onReviewPix,
}) => {
  const [items, setItems] = useState<readonly ChatItem[]>([]);
  const [inputText, setInputText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);

  const scrollRef = useRef<ScrollViewInstance>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pendingTextRef = useRef('');
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    };
  }, []);

  const patchItem = useCallback(
    (id: string, patch: (item: ChatItem) => ChatItem) => {
      setItems((prev) => prev.map((item) => (item.id === id ? patch(item) : item)));
    },
    [],
  );

  const flushPendingText = useCallback(
    (replyId: string) => {
      flushTimerRef.current = null;
      const chunk = pendingTextRef.current;
      if (!chunk || !isMountedRef.current) return;
      pendingTextRef.current = '';
      patchItem(replyId, (item) => ({ ...item, text: item.text + chunk }));
    },
    [patchItem],
  );

  const handleSend = async (preset?: string) => {
    const text = (preset ?? inputText).trim();
    if (!text || isStreaming) return;

    const stamp = Date.now();
    const userItem: ChatItem = { id: `u-${stamp}`, role: 'user', text };
    const replyId = `a-${stamp}`;
    const replyItem: ChatItem = { id: replyId, role: 'assistant', text: '' };

    const history: AssistantChatMessage[] = [...items, userItem]
      .filter((item) => !item.isError && item.text.trim().length > 0)
      .slice(-MAX_HISTORY_MESSAGES)
      .map((item) => ({ role: item.role, text: item.text }));

    setItems((prev) => [...prev, userItem, replyItem]);
    setInputText('');
    setIsStreaming(true);
    setStatusText('Pensando...');
    pendingTextRef.current = '';

    const controller = new AbortController();
    abortRef.current = controller;

    const onEvent = (event: AssistantStreamEvent): void => {
      if (!isMountedRef.current) return;
      switch (event.type) {
        case 'text':
          setStatusText(null);
          pendingTextRef.current += event.delta;
          if (!flushTimerRef.current) {
            flushTimerRef.current = setTimeout(
              () => flushPendingText(replyId),
              FLUSH_INTERVAL_MS,
            );
          }
          break;
        case 'tool':
          setStatusText(TOOL_STATUS[event.name] ?? 'Consultando seus dados...');
          break;
        case 'action':
          patchItem(replyId, (item) => ({ ...item, action: event.action }));
          break;
        case 'error':
          pendingTextRef.current = '';
          patchItem(replyId, (item) => ({
            ...item,
            text: item.text ? `${item.text}\n\n${event.message}` : event.message,
            isError: true,
          }));
          break;
        case 'done':
          break;
      }
    };

    await chat.streamReply(history, onEvent, controller.signal);

    if (!isMountedRef.current) return;
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
    }
    flushPendingText(replyId);
    // Resposta sem texto e sem ação: remove o balão vazio.
    setItems((prev) =>
      prev.filter(
        (item) => item.id !== replyId || item.text.length > 0 || item.action !== undefined,
      ),
    );
    setStatusText(null);
    setIsStreaming(false);
  };

  const voice = useVoiceInput((spoken) => {
    void handleSend(spoken);
  });

  const handleMicPress = () => {
    if (voice.isListening) {
      voice.stop();
    } else if (!isStreaming) {
      void voice.start();
    }
  };

  // Vindo de um alerta: envia a pergunta uma única vez ao abrir.
  const sentInitialRef = useRef(false);
  useEffect(() => {
    if (initialQuestion && !sentInitialRef.current) {
      sentInitialRef.current = true;
      void handleSend(initialQuestion);
    }
    // `handleSend` muda a cada render; a trava acima garante o envio único.
  });

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>{assistantName}</Text>
        <View style={{ width: 60 }} />
      </View>

      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.chatContent}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          {items.length === 0 && (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>Pergunte sobre o seu dinheiro</Text>
              <Text style={styles.emptyText}>
                As respostas usam os lançamentos reais da sua conta Nexo e dos bancos
                que você conectou. O padrão são os últimos 3 meses; peça um período
                maior se quiser.
              </Text>
              <View style={styles.suggestionsGrid}>
                {SUGGESTIONS.map((suggestion) => (
                  <TouchableOpacity
                    key={suggestion}
                    style={styles.suggestionPill}
                    onPress={() => void handleSend(suggestion)}
                  >
                    <Text style={styles.suggestionText}>{suggestion}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {items.map((item) => {
            const isAssistant = item.role === 'assistant';
            if (isAssistant && !item.text && !item.action) {
              return null;
            }
            return (
              <View
                key={item.id}
                style={[
                  styles.messageWrapper,
                  isAssistant ? styles.messageLeft : styles.messageRight,
                ]}
              >
                <View
                  style={[
                    styles.messageBubble,
                    isAssistant ? styles.bubbleAssistant : styles.bubbleUser,
                    item.isError && styles.bubbleError,
                  ]}
                >
                  {item.text.length > 0 && (
                    <Text style={styles.messageText} selectable>
                      {item.text}
                    </Text>
                  )}

                  {item.action && (
                    <View style={styles.actionCard}>
                      <Text style={styles.actionLabel}>PIX PREPARADO</Text>
                      <Text style={styles.actionAmount}>
                        {formatCurrency(item.action.amountBrl)}
                      </Text>
                      <Text style={styles.actionKey}>para {item.action.pixKey}</Text>
                      <TouchableOpacity
                        style={styles.actionButton}
                        onPress={() => item.action && onReviewPix(item.action)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.actionButtonText}>Revisar e confirmar</Text>
                      </TouchableOpacity>
                      <Text style={styles.actionHint}>
                        Nada foi enviado. A confirmação é sua, com biometria.
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            );
          })}

          {statusText && (
            <View style={[styles.messageWrapper, styles.messageLeft]}>
              <View style={[styles.messageBubble, styles.bubbleAssistant]}>
                <Text style={styles.statusText}>{statusText}</Text>
              </View>
            </View>
          )}
        </ScrollView>

        {(voice.isListening || voice.error) && (
          <View style={styles.voiceBanner}>
            {voice.isListening ? (
              <>
                <View style={styles.voiceDot} />
                <Text style={styles.voiceBannerText} numberOfLines={2}>
                  {voice.partialText || 'Ouvindo... fale sua pergunta'}
                </Text>
                <TouchableOpacity onPress={voice.cancel} accessibilityRole="button">
                  <Text style={styles.voiceCancelText}>Cancelar</Text>
                </TouchableOpacity>
              </>
            ) : (
              <Text style={styles.voiceErrorText}>{voice.error}</Text>
            )}
          </View>
        )}

        <View style={styles.inputContainer}>
          <TouchableOpacity
            style={[
              styles.micButton,
              voice.isListening && styles.micButtonActive,
              isStreaming && styles.sendButtonDisabled,
            ]}
            onPress={handleMicPress}
            disabled={isStreaming && !voice.isListening}
            accessibilityRole="button"
            accessibilityLabel={voice.isListening ? 'Parar e enviar' : 'Perguntar por voz'}
          >
            <Text style={styles.micButtonText}>{voice.isListening ? '■' : '🎙'}</Text>
          </TouchableOpacity>
          <TextInput
            style={styles.textInput}
            placeholder={voice.isListening ? 'Ouvindo...' : 'Escreva ou fale sua pergunta'}
            placeholderTextColor="#6b7280"
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={() => void handleSend()}
            editable={!isStreaming && !voice.isListening}
            maxLength={2000}
            returnKeyType="send"
          />
          <TouchableOpacity
            style={[
              styles.sendButton,
              (!inputText.trim() || isStreaming) && styles.sendButtonDisabled,
            ]}
            onPress={() => void handleSend()}
            disabled={!inputText.trim() || isStreaming}
          >
            <Text style={styles.sendButtonText}>➤</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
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
  keyboardContainer: { flex: 1 },
  chatContent: { padding: 16, gap: 12 },
  emptyState: { gap: 10, paddingVertical: 12 },
  emptyTitle: { color: '#ffffff', fontSize: 17, fontWeight: '700' },
  emptyText: { color: '#8e929a', fontSize: 13, lineHeight: 19 },
  suggestionsGrid: { gap: 6, marginTop: 8 },
  suggestionPill: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  suggestionText: { color: '#d1d5db', fontSize: 13 },
  messageWrapper: { flexDirection: 'row' },
  messageLeft: { justifyContent: 'flex-start' },
  messageRight: { justifyContent: 'flex-end' },
  messageBubble: {
    maxWidth: '86%',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  bubbleAssistant: {
    backgroundColor: '#161922',
    borderWidth: 1,
    borderColor: '#242938',
  },
  bubbleUser: { backgroundColor: '#ff5500' },
  bubbleError: { borderColor: '#7f1d1d' },
  messageText: { color: '#ffffff', fontSize: 14, lineHeight: 20 },
  statusText: { color: '#8e929a', fontSize: 12, fontStyle: 'italic' },
  actionCard: {
    backgroundColor: '#0b0c0e',
    borderWidth: 1,
    borderColor: '#ff5500',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  actionLabel: { color: '#ff5500', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  actionAmount: { color: '#ffffff', fontSize: 22, fontWeight: '700' },
  actionKey: { color: '#d1d5db', fontSize: 13 },
  actionButton: {
    backgroundColor: '#ff5500',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  actionButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  actionHint: { color: '#8e929a', fontSize: 11, marginTop: 4 },
  inputContainer: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: '#12141a',
    borderTopWidth: 1,
    borderTopColor: '#1d212b',
    gap: 8,
    alignItems: 'center',
  },
  textInput: {
    flex: 1,
    backgroundColor: '#181b24',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: '#ffffff',
    fontSize: 14,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#ff5500',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: { opacity: 0.4 },
  micButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#181b24',
    borderWidth: 1,
    borderColor: '#2a2f3c',
    justifyContent: 'center',
    alignItems: 'center',
  },
  micButtonActive: { backgroundColor: '#7f1d1d', borderColor: '#ef4444' },
  micButtonText: { color: '#ffffff', fontSize: 16 },
  voiceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#161922',
    borderTopWidth: 1,
    borderTopColor: '#242938',
  },
  voiceDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#ef4444' },
  voiceBannerText: { flex: 1, color: '#ffffff', fontSize: 13 },
  voiceCancelText: { color: '#ff5500', fontSize: 13, fontWeight: '600' },
  voiceErrorText: { flex: 1, color: '#fca5a5', fontSize: 12 },
  sendButtonText: { color: '#ffffff', fontSize: 16 },
});
