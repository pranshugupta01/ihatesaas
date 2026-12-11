import { normalizeSafeHttpUrl } from './url.js';

export interface NotifyEnv {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  NOTIFY_WEBHOOK_URL?: string;
  RESEND_API_KEY?: string;
  OWNER_EMAIL?: string;
  RESEND_FROM_EMAIL?: string;
}

export interface NotifyField {
  label: string;
  value: string;
}

export interface NotifyPayload {
  title: string;
  message: string;
  url?: string;
  fields?: NotifyField[];
}

export interface NotifyResult {
  sent: string[];
  failures: Array<{ channel: string; error: string }>;
}

function formatPlainText(payload: NotifyPayload): string {
  const lines = [payload.title, '', payload.message];
  if (payload.fields && payload.fields.length > 0) {
    lines.push('');
    for (const f of payload.fields) {
      lines.push(`${f.label}: ${f.value}`);
    }
  }
  if (payload.url) {
    lines.push('', payload.url);
  }
  return lines.join('\n');
}

function isDiscordWebhook(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'discord.com' || host === 'discordapp.com' || host.endsWith('.discord.com');
  } catch {
    return false;
  }
}

export async function sendNotification(
  env: NotifyEnv,
  payload: NotifyPayload,
): Promise<NotifyResult> {
  const sent: string[] = [];
  const failures: Array<{ channel: string; error: string }> = [];
  const text = formatPlainText(payload);

  const tasks: Array<Promise<void>> = [];

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: env.TELEGRAM_CHAT_ID,
                text,
                disable_web_page_preview: true,
              }),
              signal: AbortSignal.timeout(5000),
            },
          );
          if (!res.ok) {
            failures.push({ channel: 'telegram', error: `HTTP ${res.status}` });
            return;
          }
          sent.push('telegram');
        } catch (err) {
          failures.push({
            channel: 'telegram',
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })(),
    );
  }

  if (env.NOTIFY_WEBHOOK_URL) {
    const safeWebhookUrl = normalizeSafeHttpUrl(env.NOTIFY_WEBHOOK_URL);
    if (!safeWebhookUrl) {
      failures.push({ channel: 'webhook', error: 'Invalid webhook URL scheme' });
    } else {
      tasks.push(
        (async () => {
          try {
            const body = isDiscordWebhook(safeWebhookUrl)
              ? { content: text.slice(0, 1900) }
              : { text };
            const res = await fetch(safeWebhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(5000),
            });
            if (!res.ok) {
              failures.push({ channel: 'webhook', error: `HTTP ${res.status}` });
              return;
            }
            sent.push('webhook');
          } catch (err) {
            failures.push({
              channel: 'webhook',
              error: err instanceof Error ? err.message : String(err),
            });
          }
        })(),
      );
    }
  }

  if (env.RESEND_API_KEY && env.OWNER_EMAIL) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: env.RESEND_FROM_EMAIL || 'ihatesaas <onboarding@resend.dev>',
              to: [env.OWNER_EMAIL],
              subject: payload.title,
              text,
            }),
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) {
            failures.push({ channel: 'resend', error: `HTTP ${res.status}` });
            return;
          }
          sent.push('resend');
        } catch (err) {
          failures.push({
            channel: 'resend',
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })(),
    );
  }

  await Promise.all(tasks);
  return { sent, failures };
}
