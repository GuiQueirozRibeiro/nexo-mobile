/**
 * Mensagens em português para os erros do reconhecimento de fala.
 *
 * Fica separado do hook para ser testado sem o módulo nativo.
 */

const MESSAGES: Readonly<Record<string, string>> = {
  'not-allowed':
    'Sem permissão para usar o microfone. Libere o acesso nos ajustes do aparelho.',
  'service-not-allowed':
    'O reconhecimento de fala está desligado neste aparelho.',
  'language-not-supported':
    'O aparelho não reconhece fala em português. Escreva a pergunta.',
  'no-speech': 'Não ouvi nada. Toque no microfone e fale de novo.',
  'speech-timeout': 'Não ouvi nada. Toque no microfone e fale de novo.',
  network: 'Sem conexão para transcrever a fala. Tente de novo.',
  'audio-capture': 'Não consegui usar o microfone. Feche outros apps que usam áudio.',
  busy: 'O microfone está ocupado. Tente de novo em instantes.',
};

/** Códigos que significam "o usuário parou": não mostram mensagem. */
const SILENT_CODES = new Set(['aborted']);

export function speechErrorMessage(code: string): string | null {
  if (SILENT_CODES.has(code)) return null;
  return MESSAGES[code] ?? 'Não consegui entender o áudio. Tente de novo.';
}
