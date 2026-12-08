/**
 * Instant Telegram ping to the team when an inquiry or merch order arrives. Server-only.
 *
 * Env (both required, otherwise nothing is sent):
 *   TELEGRAM_BOT_TOKEN  token of a bot made with @BotFather
 *   TELEGRAM_CHAT_ID    chat/group/channel id that should receive the pings
 *
 * Best-effort: failures are logged and never fail the visitor's submission.
 */
export function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim());
}

export async function notifyTelegram(kind: "order" | "inquiry", body: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chat = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chat) return false;
  const title = kind === "order" ? "🛒 NEW MERCH ORDER" : "🏀 NEW CAMP INQUIRY";
  const text = `${title}\n\n${body}`.slice(0, 3900); // Telegram limit is 4096
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // plain text on purpose: no parse_mode, so visitor-typed characters can't break the message
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.warn(`[telegram] notify failed: HTTP ${res.status}`);
    return res.ok;
  } catch {
    console.warn("[telegram] notify error"); // no error object: its URL contains the bot token
    return false;
  }
}
