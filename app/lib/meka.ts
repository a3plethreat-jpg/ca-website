/**
 * Forwards website inquiries and merch orders to the Base44 agent "Meka" so the team
 * can monitor them in one conversation. Server-only: BASE44_TOKEN must never reach the browser.
 *
 * Env:
 *   BASE44_TOKEN            Base44 personal access token (required; without it nothing is sent)
 *   BASE44_AGENT_ID         defaults to the Meka agent
 *   BASE44_CONVERSATION_ID  defaults to Meka's monitoring conversation
 *
 * Best-effort: errors are logged and never fail the visitor's submission.
 * Each message spends Base44 credits.
 */
const DEFAULT_AGENT = "6a64a470ad13a5716f787fc2";
const DEFAULT_CONVERSATION = "6a64a475c2ba4e8b61ffab74";

export function mekaConfigured(): boolean {
  return Boolean(process.env.BASE44_TOKEN?.trim());
}

export async function forwardToMeka(kind: "order" | "inquiry", body: string): Promise<boolean> {
  const token = process.env.BASE44_TOKEN?.trim();
  if (!token) return false;
  const agent = process.env.BASE44_AGENT_ID?.trim() || DEFAULT_AGENT;
  const convo = process.env.BASE44_CONVERSATION_ID?.trim() || DEFAULT_CONVERSATION;
  const header =
    kind === "order"
      ? "[WEBSITE MERCH ORDER] New order from coachatriplethreat.com. Log it and remind the team to confirm stock, total and payment. Do not reply to the customer directly."
      : "[WEBSITE CAMP INQUIRY] New inquiry from coachatriplethreat.com. Log it and flag anything urgent for the team. Do not reply to the sender directly.";
  try {
    const res = await fetch(
      `https://app.base44.com/api/agents/${encodeURIComponent(agent)}/conversations/${encodeURIComponent(convo)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "user", content: `${header}\n\n${body}` }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) {
      console.warn(`[meka] forward failed: HTTP ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[meka] forward error", err);
    return false;
  }
}
