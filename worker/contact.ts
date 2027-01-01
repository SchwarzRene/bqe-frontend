// Messages from the former contact form (the page and POST /api/contact are on
// the branch archive/university-project). Nothing new is stored; messages
// already in D1 stay readable in the admin terminal (`messages`) until this
// daily clean-up has deleted them.

import type { Env } from "./env";

export const UNANSWERED_DAYS = 180; // a message nobody answered is deleted after this long

/**
 * The retention the privacy policy promises: 30 days after the answer, and
 * never longer than UNANSWERED_DAYS for a message nobody marked answered.
 * Run daily by cron.
 */
export async function pruneContact(env: Env): Promise<void> {
  const oldest = new Date(Date.now() - UNANSWERED_DAYS * 86_400_000).toISOString();
  await env.DB.batch([
    // answered_at is ISO from the admin terminal, or datetime('now') from the
    // command line; datetime() reads both.
    env.DB.prepare("DELETE FROM contact_messages WHERE answered_at IS NOT NULL AND datetime(answered_at) < datetime('now', '-30 days')"),
    env.DB.prepare("DELETE FROM contact_messages WHERE created_at < ?").bind(oldest),
    env.DB.prepare("UPDATE contact_messages SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < ?").bind(
      new Date(Date.now() - 86_400_000).toISOString(),
    ),
  ]);
}
