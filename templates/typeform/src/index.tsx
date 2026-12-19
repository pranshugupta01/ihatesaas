import { Hono } from 'hono';
import {
  adminBasePath,
  mountAdminArea,
  type AdminAuthBindings,
} from '../../_shared/auth.js';
import { Icon } from '../../_shared/icons.js';
import { sendNotification, type NotifyEnv } from '../../_shared/notify.js';
import { FAVICON_DATA_URI, getSharedCss, resolveTheme } from '../../_shared/themes.js';

export interface TypeformBindings extends AdminAuthBindings, NotifyEnv {
  DB: D1Database;
  THEME?: string;
}

interface FormField {
  id: string;
  ref?: string;
  type:
    | 'short_text'
    | 'long_text'
    | 'email'
    | 'number'
    | 'multiple_choice'
    | 'dropdown'
    | 'yes_no'
    | 'rating'
    | 'date';
  title: string;
  required: boolean;
  choices?: string[];
}

interface FormRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  theme: string | null;
  fields_json: string;
  created_at: string;
}

interface ResponseRow {
  id: string;
  form_id: string;
  answers_json: string;
  submitted_at: string;
}

const app = new Hono<{ Bindings: TypeformBindings }>();

function parseFields(fieldsJson: string): FormField[] {
  try {
    const parsed = JSON.parse(fieldsJson);
    return Array.isArray(parsed) ? (parsed as FormField[]) : [];
  } catch {
    return [];
  }
}

function escapeCsvCell(raw: unknown): string {
  let str =
    raw === null || raw === undefined
      ? ''
      : Array.isArray(raw)
        ? raw.join('; ')
        : typeof raw === 'object'
          ? JSON.stringify(raw)
          : String(raw);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

mountAdminArea(
  app,
  {
    appTitle: 'Forms',
    getTheme: (c) => c.env.THEME ?? 'midnight-dark',
  },
  (adminApp) => {
    adminApp.get('/', async (c) => {
      const base = adminBasePath(c.env);
      const theme = resolveTheme(c.env.THEME);
      const { results: forms } = await c.env.DB.prepare(
        'SELECT id, slug, title, description, theme, fields_json, created_at FROM forms ORDER BY created_at DESC',
      ).all<FormRow>();

      const selectedSlug = c.req.query('form') ?? forms[0]?.slug ?? '';
      const activeForm = forms.find((f) => f.slug === selectedSlug) ?? forms[0] ?? null;
      const fields = activeForm ? parseFields(activeForm.fields_json) : [];

      const responses = activeForm
        ? (
            await c.env.DB.prepare(
              'SELECT id, form_id, answers_json, submitted_at FROM responses WHERE form_id = ? ORDER BY submitted_at DESC LIMIT 200',
            )
              .bind(activeForm.id)
              .all<ResponseRow>()
          ).results
        : [];

      return c.html(
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Forms — Admin</title>
            <link rel="icon" href={FAVICON_DATA_URI} />
            <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
          </head>
          <body>
            <main class="container" style="max-width:1024px;">
              <header class="topbar">
                <div>
                  <h1 style="margin:0;font-size:1.25rem;">Forms Admin</h1>
                  <div class="muted tnum" style="font-size:0.8125rem;">
                    {forms.length} form(s) · {responses.length} submission(s) shown
                  </div>
                </div>
                <div class="topbar-actions">
                  {activeForm ? (
                    <>
                      <a href={`/f/${encodeURIComponent(activeForm.slug)}`} class="btn btn-sm">
                        <Icon name="arrow-up-right" size={14} /> Open Form
                      </a>
                      <a
                        href={`${base}/api/forms/${encodeURIComponent(activeForm.slug)}/export.csv`}
                        class="btn btn-sm btn-primary"
                      >
                        <Icon name="download" size={14} /> Export CSV
                      </a>
                    </>
                  ) : null}
                  <form method="post" action={`${base}/logout`}>
                    <button type="submit" class="btn btn-sm">Log out</button>
                  </form>
                </div>
              </header>

              {forms.length > 1 ? (
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">
                  {forms.map((f) => (
                    <a
                      key={f.id}
                      href={`${base}?form=${encodeURIComponent(f.slug)}`}
                      class={`btn btn-sm ${activeForm?.id === f.id ? 'btn-primary' : ''}`}
                    >
                      {f.title}
                    </a>
                  ))}
                </div>
              ) : null}

              <section class="card">
                <h2 style="margin:0 0 12px;font-size:1rem;">
                  {activeForm ? `${activeForm.title} — Submissions` : 'No Forms'}
                </h2>
                {activeForm ? (
                  <div class="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Submitted</th>
                          {fields.map((f) => (
                            <th key={f.id}>{f.title}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {responses.length === 0 ? (
                          <tr>
                            <td colspan={fields.length + 1} class="muted">
                              No submissions yet.
                            </td>
                          </tr>
                        ) : (
                          responses.map((r) => {
                            let ans: Record<string, unknown> = {};
                            try {
                              ans = JSON.parse(r.answers_json) as Record<string, unknown>;
                            } catch {
                              ans = {};
                            }
                            return (
                              <tr key={r.id}>
                                <td class="mono muted tnum" style="white-space:nowrap;font-size:0.75rem;">
                                  {r.submitted_at.slice(0, 19).replace('T', ' ')}
                                </td>
                                {fields.map((f) => (
                                  <td key={f.id}>{String(ans[f.id] ?? '')}</td>
                                ))}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>
            </main>
          </body>
        </html>,
      );
    });

    adminApp.get('/api/forms/:slug/export.csv', async (c) => {
      const slug = c.req.param('slug');
      const form = await c.env.DB.prepare(
        'SELECT id, slug, fields_json FROM forms WHERE slug = ?',
      )
        .bind(slug)
        .first<FormRow>();

      if (!form) {
        return c.json({ error: 'Form not found' }, 404);
      }

      const fields = parseFields(form.fields_json);
      const { results: responses } = await c.env.DB.prepare(
        'SELECT id, answers_json, submitted_at FROM responses WHERE form_id = ? ORDER BY submitted_at DESC',
      )
        .bind(form.id)
        .all<ResponseRow>();

      const headerRow = ['id', 'submitted_at', ...fields.map((f) => f.title)]
        .map(escapeCsvCell)
        .join(',');

      const dataRows = responses.map((r) => {
        let ans: Record<string, unknown> = {};
        try {
          ans = JSON.parse(r.answers_json) as Record<string, unknown>;
        } catch {
          ans = {};
        }
        return [r.id, r.submitted_at, ...fields.map((f) => ans[f.id] ?? '')]
          .map(escapeCsvCell)
          .join(',');
      });

      const safeSlug = form.slug.replace(/[^a-zA-Z0-9._-]/g, '-') || 'form';
      const csv = [headerRow, ...dataRows].join('\r\n') + '\r\n';
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${safeSlug}-responses.csv"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    });
  },
);

app.get('/', async (c) => {
  const { results: forms } = await c.env.DB.prepare(
    'SELECT id, slug, title, description, theme, fields_json, created_at FROM forms ORDER BY created_at DESC',
  ).all<FormRow>();

  if (forms.length === 1) {
    return c.redirect(`/f/${encodeURIComponent(forms[0]!.slug)}`, 302);
  }

  const theme = resolveTheme(forms[0]?.theme ?? c.env.THEME);
  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Forms</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
      </head>
      <body>
        <main class="container" style="max-width:640px;">
          <header class="topbar">
            <h1 style="margin:0;font-size:1.25rem;">Forms</h1>
          </header>
          {forms.length === 0 ? (
            <div class="card muted">No forms found.</div>
          ) : (
            <div style="display:grid;gap:12px;">
              {forms.map((f) => (
                <a
                  key={f.id}
                  href={`/f/${encodeURIComponent(f.slug)}`}
                  class="card"
                  style="text-decoration:none;display:flex;justify-content:space-between;align-items:center;"
                >
                  <div>
                    <div style="font-weight:600;">{f.title}</div>
                    {f.description ? (
                      <div class="muted" style="font-size:0.875rem;margin-top:4px;">{f.description}</div>
                    ) : null}
                  </div>
                  <Icon name="arrow-right" size={18} />
                </a>
              ))}
            </div>
          )}
        </main>
      </body>
    </html>,
  );
});

app.get('/f/:slug', async (c) => {
  const slug = c.req.param('slug');
  const form = await c.env.DB.prepare(
    'SELECT id, slug, title, description, theme, fields_json FROM forms WHERE slug = ?',
  )
    .bind(slug)
    .first<FormRow>();

  if (!form) {
    return c.notFound();
  }

  const theme = resolveTheme(form.theme ?? c.env.THEME);
  const fields = parseFields(form.fields_json);

  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{form.title}</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .progress-track { position: fixed; top: 0; left: 0; right: 0; height: 3px; background: var(--border); z-index: 20; }
          .progress-fill { height: 100%; width: 0%; background: var(--focus-accent); transition: width 240ms cubic-bezier(0.2, 0.8, 0.2, 1); }
          .flow-shell { min-height: 100vh; display: flex; flex-direction: column; justify-content: center; max-width: 620px; margin: 0 auto; padding: 48px 20px; }
          .flow-meta { display: flex; align-items: center; justify-content: space-between; margin-bottom: 28px; }
          .step-badge {
            padding: 3px 10px; border-radius: 9999px; border: 1px solid var(--border); background: var(--surface);
            font-size: 0.75rem; color: var(--text-muted); letter-spacing: 0.04em;
          }
          .q-step { display: none; }
          .q-step.active { display: block; animation: fadeIn 180ms cubic-bezier(0.2, 0.8, 0.2, 1); }
          @keyframes fadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
          .q-title { display: block; font-size: clamp(1.375rem, 3vw, 1.75rem); font-weight: 700; letter-spacing: -0.025em; margin-bottom: 20px; line-height: 1.25; }
          .q-input { width: 100%; padding: 12px 0; border: none; border-bottom: 2px solid var(--border-strong); background: transparent; color: var(--text); font-size: 1.125rem; border-radius: 0; transition: border-color 160ms ease; }
          .q-input:focus { outline: none; border-bottom-color: var(--focus-accent); }
          .q-textarea { width: 100%; min-height: 116px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--text); font-size: 1rem; resize: vertical; box-shadow: var(--shadow); }
          .q-textarea:focus { outline: none; border-color: var(--focus-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus-accent) 18%, transparent); }
          .choice-list { display: grid; gap: 10px; }
          .choice-btn {
            display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; min-height: 52px;
            padding: 12px 16px; border-radius: 12px; border: 1px solid var(--border);
            background: var(--surface); box-shadow: var(--shadow); cursor: pointer;
            transition: border-color 150ms ease, background-color 150ms ease, transform 150ms ease;
          }
          .choice-btn:hover { background: var(--surface-hover); border-color: var(--border-strong); transform: translateY(-1px); }
          .choice-btn[aria-checked="true"] { border-color: var(--focus-accent); background: color-mix(in srgb, var(--focus-accent) 10%, var(--surface)); }
          .keycap {
            width: 26px; height: 26px; border-radius: 7px; border: 1px solid var(--border-strong); background: var(--surface-elevated);
            display: grid; place-items: center; font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600; flex-shrink: 0;
          }
          .choice-btn[aria-checked="true"] .keycap { background: var(--focus-accent); color: #FFFFFF; border-color: transparent; }
          .rating-row { display: flex; gap: 10px; flex-wrap: wrap; }
          .rating-btn {
            width: 52px; height: 52px; border-radius: 12px; border: 1px solid var(--border);
            background: var(--surface); box-shadow: var(--shadow); font-weight: 600; cursor: pointer; font-family: var(--font-mono);
            transition: border-color 150ms ease, background-color 150ms ease, transform 150ms ease;
          }
          .rating-btn:hover { background: var(--surface-hover); transform: translateY(-1px); }
          .rating-btn[aria-checked="true"] { border-color: transparent; background: var(--accent); color: var(--accent-fg); }
          .flow-nav { display: flex; align-items: center; justify-content: space-between; margin-top: 30px; gap: 12px; }
          .field-err { color: var(--danger); font-size: 0.875rem; margin-top: 10px; min-height: 20px; }
          .done-card { display: none; text-align: left; }
          .done-card.active { display: block; }
        `,
          }}
        />
      </head>
      <body>
        <div
          class="progress-track"
          role="progressbar"
          aria-label="Form progress"
          aria-valuemin={0}
          aria-valuemax={fields.length}
          aria-valuenow={fields.length > 0 ? 1 : 0}
          id="progress-track"
        >
          <div class="progress-fill" id="progress-fill" />
        </div>

        <main class="flow-shell">
          <div class="flow-meta">
            <div>
              <div style="font-weight:700;font-size:0.9375rem;">{form.title}</div>
              {form.description ? (
                <div class="muted" style="font-size:0.8125rem;">{form.description}</div>
              ) : null}
            </div>
            <div class="step-badge mono tnum" id="step-counter">
              {fields.length > 0 ? `01 / ${String(fields.length).padStart(2, '0')}` : '00 / 00'}
            </div>
          </div>

          <form id="flow-form" novalidate>
            {fields.map((field, index) => {
              const inputId = `field-${field.id}`;
              return (
                <section
                  key={field.id}
                  class={`q-step ${index === 0 ? 'active' : ''}`}
                  data-index={index}
                  data-id={field.id}
                  data-type={field.type}
                  data-required={field.required ? '1' : '0'}
                >
                  <label class="q-title" for={inputId}>
                    {field.title}
                    {field.required ? <span style="color:var(--danger);" aria-hidden="true"> *</span> : null}
                  </label>

                  {field.type === 'long_text' ? (
                    <textarea
                      id={inputId}
                      name={field.id}
                      class="q-textarea"
                      placeholder="Type your answer... (Shift+Enter for new line)"
                    />
                  ) : field.type === 'multiple_choice' ? (
                    <div class="choice-list" role="radiogroup" aria-labelledby={inputId} id={inputId}>
                      {(field.choices ?? []).map((choice, cIdx) => {
                        const letter = String.fromCharCode(65 + cIdx);
                        return (
                          <button
                            key={choice}
                            type="button"
                            class="choice-btn"
                            role="radio"
                            aria-checked="false"
                            data-key={letter}
                            data-value={choice}
                          >
                            <span class="keycap">{letter}</span>
                            <span>{choice}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : field.type === 'yes_no' ? (
                    <div class="choice-list" role="radiogroup" id={inputId}>
                      <button type="button" class="choice-btn" role="radio" aria-checked="false" data-key="Y" data-value="Yes">
                        <span class="keycap">Y</span>
                        <span>Yes</span>
                      </button>
                      <button type="button" class="choice-btn" role="radio" aria-checked="false" data-key="N" data-value="No">
                        <span class="keycap">N</span>
                        <span>No</span>
                      </button>
                    </div>
                  ) : field.type === 'rating' ? (
                    <div class="rating-row" role="radiogroup" id={inputId}>
                      {[1, 2, 3, 4, 5].map((num) => (
                        <button
                          key={num}
                          type="button"
                          class="rating-btn"
                          role="radio"
                          aria-checked="false"
                          data-key={String(num)}
                          data-value={String(num)}
                        >
                          {num}
                        </button>
                      ))}
                    </div>
                  ) : field.type === 'dropdown' ? (
                    <select id={inputId} name={field.id} class="select">
                      <option value="">Choose an option...</option>
                      {(field.choices ?? []).map((choice) => (
                        <option key={choice} value={choice}>{choice}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={inputId}
                      name={field.id}
                      type={
                        field.type === 'email'
                          ? 'email'
                          : field.type === 'number'
                            ? 'number'
                            : field.type === 'date'
                              ? 'date'
                              : 'text'
                      }
                      class="q-input"
                      placeholder="Type your answer..."
                      required={field.required}
                    />
                  )}

                  <div class="field-err" role="alert" aria-live="polite" />
                </section>
              );
            })}

            {fields.length > 0 ? (
              <div class="flow-nav" id="flow-nav">
                <button type="button" class="btn" id="prev-btn" disabled>
                  <Icon name="arrow-left" size={16} /> Back
                </button>
                <div style="display:flex;align-items:center;gap:12px;">
                  <span class="muted mono" style="font-size:0.75rem;">Enter ↵</span>
                  <button type="button" class="btn btn-primary" id="next-btn">
                    <span id="next-label">Next</span> <Icon name="arrow-right" size={16} />
                  </button>
                </div>
              </div>
            ) : (
              <div class="card muted">This form has no questions yet.</div>
            )}
          </form>

          <section class="card done-card" id="done-card" aria-live="polite">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;color:var(--success);">
              <Icon name="check" size={22} />
              <h2 style="margin:0;font-size:1.25rem;color:var(--text);">Response recorded</h2>
            </div>
            <p class="muted" style="margin:0;">
              Thank you — your submission for <strong>{form.title}</strong> has been saved.
            </p>
          </section>
        </main>

        <script
          dangerouslySetInnerHTML={{
            __html: `
          (() => {
            const steps = Array.from(document.querySelectorAll('.q-step'));
            if (steps.length === 0) return;
            const prevBtn = document.getElementById('prev-btn');
            const nextBtn = document.getElementById('next-btn');
            const nextLabel = document.getElementById('next-label');
            const counter = document.getElementById('step-counter');
            const fill = document.getElementById('progress-fill');
            const track = document.getElementById('progress-track');
            const formEl = document.getElementById('flow-form');
            const doneCard = document.getElementById('done-card');
            const answers = {};
            let current = 0;

            function pad(n) { return String(n).padStart(2, '0'); }

            function focusStep(idx) {
              steps.forEach((s, i) => s.classList.toggle('active', i === idx));
              current = idx;
              counter.textContent = pad(idx + 1) + ' / ' + pad(steps.length);
              const pct = Math.round(((idx + 1) / steps.length) * 100);
              fill.style.width = pct + '%';
              track.setAttribute('aria-valuenow', String(idx + 1));
              prevBtn.disabled = idx === 0;
              nextLabel.textContent = idx === steps.length - 1 ? 'Submit' : 'Next';
              const target = steps[idx].querySelector('input, textarea, select, button');
              if (target) target.focus({ preventScroll: true });
            }

            function readStepValue(step) {
              const id = step.dataset.id;
              const type = step.dataset.type;
              if (type === 'multiple_choice' || type === 'yes_no' || type === 'rating') {
                return answers[id] ?? '';
              }
              const el = step.querySelector('input, textarea, select');
              const val = el ? el.value.trim() : '';
              answers[id] = type === 'number' && val !== '' ? Number(val) : val;
              return val;
            }

            function validateStep(step) {
              const errEl = step.querySelector('.field-err');
              errEl.textContent = '';
              const val = String(readStepValue(step) ?? '').trim();
              if (step.dataset.required === '1' && !val) {
                errEl.textContent = 'Please answer this question to continue.';
                return false;
              }
              if (step.dataset.type === 'email' && val && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(val)) {
                errEl.textContent = 'Please enter a valid email address.';
                return false;
              }
              return true;
            }

            async function submitForm() {
              nextBtn.disabled = true;
              const res = await fetch('/api/f/' + ${JSON.stringify(encodeURIComponent(form.slug)).replace(/</g, '\\u003c')} + '/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ answers }),
              });
              if (res.ok) {
                formEl.style.display = 'none';
                doneCard.classList.add('active');
                return;
              }
              const err = await res.json().catch(() => ({ error: 'Submission failed' }));
              steps[current].querySelector('.field-err').textContent = err.error || 'Submission failed';
              nextBtn.disabled = false;
            }

            function advance() {
              const step = steps[current];
              if (!validateStep(step)) return;
              if (current < steps.length - 1) {
                focusStep(current + 1);
              } else {
                submitForm();
              }
            }

            steps.forEach((step) => {
              const id = step.dataset.id;
              step.querySelectorAll('.choice-btn, .rating-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                  step.querySelectorAll('.choice-btn, .rating-btn').forEach((b) => b.setAttribute('aria-checked', 'false'));
                  btn.setAttribute('aria-checked', 'true');
                  const val = btn.getAttribute('data-value');
                  answers[id] = step.dataset.type === 'rating' ? Number(val) : val;
                  step.querySelector('.field-err').textContent = '';
                  setTimeout(() => advance(), 140);
                });
              });
            });

            prevBtn.addEventListener('click', () => {
              if (current > 0) focusStep(current - 1);
            });
            nextBtn.addEventListener('click', advance);

            document.addEventListener('keydown', (e) => {
              const activeStep = steps[current];
              if (!activeStep || formEl.style.display === 'none') return;
              if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement && e.shiftKey)) {
                e.preventDefault();
                advance();
                return;
              }
              const tag = e.target && e.target.tagName;
              if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
              const upper = e.key.toUpperCase();
              const shortcutBtn = activeStep.querySelector('[data-key="' + upper + '"]');
              if (shortcutBtn) {
                e.preventDefault();
                shortcutBtn.click();
              }
            });

            focusStep(0);
          })();
        `,
          }}
        />
      </body>
    </html>,
  );
});

app.post('/api/f/:slug/submit', async (c) => {
  const slug = c.req.param('slug');
  const form = await c.env.DB.prepare(
    'SELECT id, slug, title, fields_json FROM forms WHERE slug = ?',
  )
    .bind(slug)
    .first<FormRow>();

  if (!form) {
    return c.json({ error: 'Form not found' }, 404);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = (await c.req.json()) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return c.json({ error: 'Please send a valid JSON object.' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return c.json({ error: 'Please send valid JSON data.' }, 400);
  }

  const rawAnswers =
    body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)
      ? (body.answers as Record<string, unknown>)
      : {};

  const fields = parseFields(form.fields_json);
  const cleaned: Record<string, unknown> = {};
  const fieldErrors: Record<string, string> = {};

  for (const field of fields) {
    const val = rawAnswers[field.id];
    const isPrimitive =
      typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean';
    if (val !== undefined && val !== null && !isPrimitive && !Array.isArray(val)) {
      fieldErrors[field.id] = `Please enter a valid answer for ${field.title}.`;
      continue;
    }
    const strVal =
      val === null || val === undefined
        ? ''
        : Array.isArray(val)
          ? val.map((item) => (item === null || item === undefined ? '' : String(item))).join(', ').trim()
          : String(val).trim();

    if (field.required && strVal.length === 0) {
      fieldErrors[field.id] = `${field.title} is required.`;
      continue;
    }

    if (strVal.length > 0) {
      if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(strVal)) {
        fieldErrors[field.id] = 'Invalid email address.';
        continue;
      }
      if (field.type === 'number' && Number.isNaN(Number(strVal))) {
        fieldErrors[field.id] = 'Must be a valid number.';
        continue;
      }
    }

    if (val !== undefined) {
      cleaned[field.id] = field.type === 'number' && strVal !== '' ? Number(strVal) : val;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return c.json(
      {
        error: Object.values(fieldErrors)[0] ?? 'Validation failed',
        fieldErrors,
      },
      400,
    );
  }

  const responseId = crypto.randomUUID();
  const submittedAt = new Date().toISOString();
  await c.env.DB.prepare(
    'INSERT INTO responses (id, form_id, answers_json, submitted_at) VALUES (?, ?, ?, ?)',
  )
    .bind(responseId, form.id, JSON.stringify(cleaned), submittedAt)
    .run();

  const notifyPromise = sendNotification(c.env, {
    title: `New submission: ${form.title}`,
    message: `Form /f/${form.slug} received a new response.`,
    fields: fields.slice(0, 5).map((f) => ({
      label: f.title,
      value: String(cleaned[f.id] ?? '—'),
    })),
  });

  let hasCtx = false;
  try {
    c.executionCtx.waitUntil(notifyPromise);
    hasCtx = true;
  } catch {
    hasCtx = false;
  }
  if (!hasCtx) {
    await notifyPromise;
  }

  return c.json({ ok: true, id: responseId, submittedAt }, 201);
});

export default app;
