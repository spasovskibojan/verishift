import type { FetchFn } from "@verishift/core";

const TIMEOUT_MS = 10_000;

export interface TelegramConfig {
  token: string;
  chatId: string;
  fetch: FetchFn;
}

export interface TelegramMessage {
  text: string;
  // Part of the text from another site. Shown as a code block, so Telegram makes no links from it.
  quote?: { offset: number; length: number };
  button?: { label: string; url: string };
}

export type SendResult =
  | { status: "sent" }
  // Telegram doesn't accept this message, or doesn't know the chat.
  | { status: "rejected"; error: string }
  // No message can be sent now: a wrong token, a blocked bot or too many messages.
  | { status: "unavailable"; error: string }
  // Nobody knows whether the message arrived.
  | { status: "unclear"; error: string };

// The token is part of the URL and can be in the text of an error. So no error or URL ever leaves this function,
// only fixed texts and status codes.
export async function sendMessage(
  { token, chatId, fetch }: TelegramConfig,
  message: TelegramMessage,
  isSilent: boolean,
): Promise<SendResult> {
  let status: number;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message.text,
        disable_notification: isSilent,
        link_preview_options: { is_disabled: true },
        ...(message.quote && { entities: [{ type: "pre", ...message.quote }] }),
        ...(message.button && {
          reply_markup: { inline_keyboard: [[{ text: message.button.label, url: message.button.url }]] },
        }),
      }),
    });
    status = response.status;
    // The answer has arrived, so a problem with the rest of it changes nothing.
    await response.body?.cancel().catch(() => {});
  } catch {
    return { status: "unclear", error: "no_answer" };
  }

  const error = `http_${status}`;
  if (status === 200) return { status: "sent" };
  if (status === 400) return { status: "rejected", error };
  return { status: status >= 500 ? "unclear" : "unavailable", error };
}
