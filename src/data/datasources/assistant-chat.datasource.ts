/**
 * Cliente do assistente financeiro (`/api/assistant/chat`).
 *
 * O servidor responde em NDJSON: um evento JSON por linha, enviado conforme o
 * modelo gera o texto. Este cliente lê o corpo da resposta em partes e entrega
 * cada evento assim que a linha fecha.
 *
 * O `fetch` é injetado porque o `fetch` padrão do React Native não expõe o corpo
 * como stream; o aplicativo passa o de `expo/fetch`.
 */

export interface AssistantChatMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface AssistantPixAction {
  readonly kind: 'PIX_TRANSFER';
  readonly pixKey: string;
  readonly amountBrl: number;
  readonly description: string;
}

export type AssistantStreamEvent =
  | { readonly type: 'text'; readonly delta: string }
  | { readonly type: 'tool'; readonly name: string }
  | { readonly type: 'action'; readonly action: AssistantPixAction }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'done' };

interface StreamingResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly body: {
    getReader(): {
      read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>;
    };
  } | null;
  text(): Promise<string>;
}

export type StreamingFetch = (
  url: string,
  init: {
    readonly method: 'POST';
    readonly headers: Record<string, string>;
    readonly body: string;
    readonly signal?: AbortSignal;
  },
) => Promise<StreamingResponse>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Converte uma linha do stream em evento. Linha desconhecida ou inválida é ignorada. */
export function parseAssistantEventLine(line: string): AssistantStreamEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;

  switch (raw.type) {
    case 'text':
      return typeof raw.delta === 'string' ? { type: 'text', delta: raw.delta } : null;
    case 'tool':
      return typeof raw.name === 'string' ? { type: 'tool', name: raw.name } : null;
    case 'error':
      return typeof raw.message === 'string'
        ? { type: 'error', message: raw.message }
        : null;
    case 'done':
      return { type: 'done' };
    case 'action': {
      const action = raw.action;
      if (
        isRecord(action) &&
        action.kind === 'PIX_TRANSFER' &&
        typeof action.pixKey === 'string' &&
        typeof action.amountBrl === 'number' &&
        action.amountBrl > 0
      ) {
        return {
          type: 'action',
          action: {
            kind: 'PIX_TRANSFER',
            pixKey: action.pixKey,
            amountBrl: action.amountBrl,
            description:
              typeof action.description === 'string' ? action.description : '',
          },
        };
      }
      return null;
    }
    default:
      return null;
  }
}

export class AssistantChatDataSource {
  public constructor(
    private readonly _baseUrl: string,
    private readonly _buildAuthHeaders: () => Promise<Record<string, string> | null>,
    private readonly _fetch: StreamingFetch,
  ) {}

  /**
   * Envia a conversa e entrega os eventos conforme chegam.
   * Sempre termina com um evento `done` ou `error`.
   */
  public async streamReply(
    messages: readonly AssistantChatMessage[],
    onEvent: (event: AssistantStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const headers = await this._buildAuthHeaders();
    if (!headers) {
      onEvent({ type: 'error', message: 'Sessão encerrada. Entre novamente.' });
      return;
    }

    let response: StreamingResponse;
    try {
      response = await this._fetch(`${this._baseUrl}/api/assistant/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ messages }),
        signal,
      });
    } catch {
      onEvent({ type: 'error', message: 'Sem conexão com o assistente.' });
      return;
    }

    if (!response.ok) {
      let message = `O assistente respondeu com HTTP ${response.status}.`;
      try {
        const parsed: unknown = JSON.parse(await response.text());
        if (isRecord(parsed) && typeof parsed.error === 'string') {
          message = parsed.error;
        }
      } catch {
        // Mantém a mensagem com o código HTTP.
      }
      onEvent({ type: 'error', message });
      return;
    }

    if (!response.body) {
      onEvent({ type: 'error', message: 'Resposta do assistente sem conteúdo.' });
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;

    const emit = (line: string): void => {
      const event = parseAssistantEventLine(line);
      if (!event) return;
      if (event.type === 'done' || event.type === 'error') finished = true;
      onEvent(event);
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        // Uma parte da rede pode trazer meia linha: só processa linhas fechadas.
        let newlineIndex = buffer.indexOf('\n');
        while (newlineIndex >= 0) {
          emit(buffer.slice(0, newlineIndex));
          buffer = buffer.slice(newlineIndex + 1);
          newlineIndex = buffer.indexOf('\n');
        }
      }
      emit(buffer);
    } catch {
      if (!finished) {
        onEvent({ type: 'error', message: 'A conexão com o assistente caiu.' });
      }
      return;
    }

    if (!finished) {
      onEvent({ type: 'done' });
    }
  }
}
