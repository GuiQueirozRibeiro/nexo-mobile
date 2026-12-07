/**
 * useVoiceInput: transforma a fala do usuário em texto com o reconhecimento
 * nativo do aparelho (Speech no iOS, SpeechRecognizer no Android).
 *
 * - O texto parcial aparece enquanto a pessoa fala (`partialText`).
 * - Quando a fala termina, `onFinalText` recebe a frase completa.
 * - Nenhum áudio é gravado em arquivo nem enviado ao BFF: só o texto segue.
 */

import { useCallback, useRef, useState } from 'react';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { speechErrorMessage } from './speech-errors';

export interface VoiceInputState {
  readonly isListening: boolean;
  readonly partialText: string;
  readonly error: string | null;
  readonly start: () => Promise<void>;
  readonly stop: () => void;
  readonly cancel: () => void;
}

export function useVoiceInput(onFinalText: (text: string) => void): VoiceInputState {
  const [isListening, setIsListening] = useState(false);
  const [partialText, setPartialText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const finalTextRef = useRef('');
  const cancelledRef = useRef(false);

  useSpeechRecognitionEvent('start', () => {
    setIsListening(true);
  });

  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results[0]?.transcript ?? '';
    setPartialText(transcript);
    // Guarda sempre o último texto: em iOS antigos o resultado final só chega
    // depois do `stop()`, e o parcial mais recente já é a frase inteira.
    if (transcript) finalTextRef.current = transcript;
  });

  useSpeechRecognitionEvent('error', (event) => {
    setError(speechErrorMessage(event.error));
  });

  useSpeechRecognitionEvent('end', () => {
    setIsListening(false);
    const text = finalTextRef.current.trim();
    finalTextRef.current = '';
    setPartialText('');
    if (text && !cancelledRef.current) onFinalText(text);
  });

  const start = useCallback(async () => {
    setError(null);
    setPartialText('');
    finalTextRef.current = '';
    cancelledRef.current = false;

    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!permission.granted) {
      setError(speechErrorMessage('not-allowed'));
      return;
    }
    if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      setError(speechErrorMessage('service-not-allowed'));
      return;
    }

    ExpoSpeechRecognitionModule.start({
      lang: 'pt-BR',
      interimResults: true,
      continuous: false,
      addsPunctuation: true,
      maxAlternatives: 1,
    });
  }, []);

  // Para de ouvir e entrega o que já foi reconhecido.
  const stop = useCallback(() => {
    ExpoSpeechRecognitionModule.stop();
  }, []);

  // Para de ouvir e descarta o texto.
  const cancel = useCallback(() => {
    cancelledRef.current = true;
    ExpoSpeechRecognitionModule.abort();
  }, []);

  return { isListening, partialText, error, start, stop, cancel };
}
