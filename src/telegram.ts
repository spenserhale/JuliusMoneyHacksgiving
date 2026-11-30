import { postJson, ProviderError, type Fetch } from "./http";

export interface TelegramConfig {
  /** Bot API base. Holds the bot token locally and a credential-free gateway URL on a Sprite. */
  baseURL: string;
  chatId: string;
  /** Present on a Sprite, where Telegram calls the webhook. Local mode polls instead. */
  webhookSecret?: string;
}

export interface Button {
  text: string;
  data: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: { id: string; from: { id: number }; message?: TelegramMessage; data?: string };
}

interface TelegramMessage {
  message_id: number;
  from?: { id: number };
  chat: { id: number; type: string };
  text?: string;
  reply_to_message?: { message_id: number };
}

export type Telegram = ReturnType<typeof createTelegram>;

const maxText = 4_000;

export function createTelegram(baseURL: string, fetch?: Fetch) {
  async function call<Result>(method: string, body: unknown, timeoutMs = 8_000): Promise<Result> {
    const reply = await postJson(`${baseURL}/${method}`, body, { provider: "Telegram", fetch, timeoutMs }) as {
      ok?: boolean;
      result?: Result;
    } | null;
    if (reply?.ok !== true) throw new Error("Telegram did not accept the request.");
    return reply.result as Result;
  }

  return {
    getMe: () => call<{ username: string }>("getMe", {}),
    getUpdates: (offset: number, waitSeconds: number) => call<TelegramUpdate[]>("getUpdates", {
      offset, timeout: waitSeconds, allowed_updates: ["message", "callback_query"],
    }, (waitSeconds + 10) * 1000),
    setWebhook: (url: string, secret: string) => call<boolean>("setWebhook", {
      url, secret_token: secret, max_connections: 1, allowed_updates: ["message", "callback_query"],
    }),
    deleteWebhook: () => call<boolean>("deleteWebhook", {}),
    async send(chatId: string, text: string, buttons: Button[][] = []): Promise<number> {
      const { message_id } = await call<{ message_id: number }>("sendMessage", {
        chat_id: chatId,
        text: text.slice(0, maxText),
        link_preview_options: { is_disabled: true },
        ...keyboard(buttons),
      });
      return message_id;
    },
    /** Replaces a card's text and removes its buttons. */
    edit: (chatId: string, messageId: number, text: string) => call("editMessageText", {
      chat_id: chatId, message_id: messageId, text: text.slice(0, maxText), reply_markup: { inline_keyboard: [] },
    }),
    acknowledge: (callbackId: string, text: string) => call("answerCallbackQuery", {
      callback_query_id: callbackId, text: text.slice(0, 200),
    }),
  };
}

function keyboard(buttons: Button[][]) {
  if (!buttons.length) return {};
  return {
    reply_markup: {
      inline_keyboard: buttons.map((row) => row.map(({ text, data }) => ({ text, callback_data: data }))),
    },
  };
}

/** Reads owner messages for a local run, where Telegram cannot reach a webhook. */
export function pollUpdates(telegram: Telegram, handle: (update: TelegramUpdate) => Promise<void>) {
  let stopped = false;
  let offset = 0;
  const stop = Promise.withResolvers<void>();
  const loop = (async () => {
    while (!stopped) {
      try {
        const updates = await Promise.race([telegram.getUpdates(offset, 25), stop.promise]);
        for (const update of updates ?? []) {
          await handle(update);
          offset = update.update_id + 1;
        }
      } catch (error) {
        if (stopped) return;
        // Retrying cannot clear a webhook. Another poller may just be an earlier run closing.
        const description = error instanceof ProviderError && (error.body as { description?: unknown } | undefined)?.description;
        if (typeof description === "string" && description.includes("webhook is active")) {
          console.error("Telegram polling stopped. This bot has a webhook. Use a separate bot for local runs.");
          return;
        }
        console.error("Telegram polling failed. Retrying.");
        await Promise.race([Bun.sleep(5_000), stop.promise]);
      }
    }
  })();
  return async () => {
    stopped = true;
    stop.resolve();
    await loop;
  };
}
