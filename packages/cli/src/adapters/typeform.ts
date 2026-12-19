import { z } from 'zod';
import {
  sqlJson,
  sqlNullableText,
  sqlText,
} from '../scaffold/sql-escape.js';
import type { AdapterInput, EscapeAdapter, ThemeName } from './types.js';
import {
  fetchWithFriendlyErrors,
  parseCsvFile,
  promptOptionalText,
  promptPasswordToken,
  promptSelectItems,
  slugify,
} from './utils.js';

export type SupportedFieldType =
  | 'short_text'
  | 'long_text'
  | 'email'
  | 'number'
  | 'multiple_choice'
  | 'dropdown'
  | 'yes_no'
  | 'rating'
  | 'date';

export interface NormalizedFormField {
  id: string;
  ref: string;
  type: SupportedFieldType;
  title: string;
  required: boolean;
  choices?: string[];
}

export interface ExtractedForm {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  theme: ThemeName;
  fields: NormalizedFormField[];
}

export interface ExtractedFormResponse {
  id: string;
  formId: string;
  answers: Record<string, unknown>;
  submittedAt: string;
}

export interface TypeformData {
  forms: ExtractedForm[];
  responses: ExtractedFormResponse[];
}

const SUPPORTED_TYPES = new Set<SupportedFieldType>([
  'short_text',
  'long_text',
  'email',
  'number',
  'multiple_choice',
  'dropdown',
  'yes_no',
  'rating',
  'date',
]);

const FormsListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
    }),
  ),
});

const FormDetailSchema = z.object({
  id: z.string(),
  title: z.string(),
  welcome_screens: z
    .array(
      z.object({
        title: z.string().optional(),
        properties: z.object({ description: z.string().optional() }).optional(),
      }),
    )
    .optional(),
  fields: z
    .array(
      z.object({
        id: z.string(),
        ref: z.string().optional(),
        type: z.string(),
        title: z.string(),
        validations: z.object({ required: z.boolean().optional() }).optional(),
        properties: z
          .object({
            choices: z.array(z.object({ label: z.string() })).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

const ResponsesSchema = z.object({
  items: z.array(
    z.object({
      response_id: z.string().optional(),
      token: z.string().optional(),
      submitted_at: z.string().optional(),
      answers: z
        .array(
          z.object({
            type: z.string(),
            field: z.object({ id: z.string(), ref: z.string().optional() }),
            text: z.string().optional(),
            email: z.string().optional(),
            number: z.number().optional(),
            boolean: z.boolean().optional(),
            date: z.string().optional(),
            choice: z.object({ label: z.string().optional() }).optional(),
            choices: z.object({ labels: z.array(z.string()).optional() }).optional(),
          }),
        )
        .nullable()
        .optional(),
    }),
  ),
});

function mapAnswerValue(
  answer: NonNullable<z.infer<typeof ResponsesSchema>['items'][number]['answers']>[number],
): unknown {
  if (answer.text !== undefined) return answer.text;
  if (answer.email !== undefined) return answer.email;
  if (answer.number !== undefined) return answer.number;
  if (answer.boolean !== undefined) return answer.boolean;
  if (answer.date !== undefined) return answer.date;
  if (answer.choice?.label !== undefined) return answer.choice.label;
  if (answer.choices?.labels !== undefined) return answer.choices.labels;
  return '';
}

function inferFieldTypeFromCsvValues(
  header: string,
  values: string[],
): SupportedFieldType {
  const lower = header.toLowerCase();
  if (lower.includes('email')) return 'email';
  if (lower.includes('date')) return 'date';
  if (lower.includes('notes') || lower.includes('message') || lower.includes('feedback')) {
    return 'long_text';
  }
  const nonEmpty = values.filter((v) => v.trim().length > 0);
  if (nonEmpty.length > 0 && nonEmpty.every((v) => !Number.isNaN(Number(v)))) {
    return 'number';
  }
  if (
    nonEmpty.length > 0 &&
    nonEmpty.every((v) => /^(yes|no|true|false)$/i.test(v.trim()))
  ) {
    return 'yes_no';
  }
  return 'short_text';
}

export function buildTypeformDemoData(theme: ThemeName): TypeformData {
  const formId = 'demo-feedback';
  return {
    forms: [
      {
        id: formId,
        slug: 'product-feedback',
        title: 'Product Feedback Survey',
        description: 'Takes 60 seconds — tell us what we should build next.',
        theme,
        fields: [
          {
            id: 'f_name',
            ref: 'name',
            type: 'short_text',
            title: 'What is your name?',
            required: true,
          },
          {
            id: 'f_email',
            ref: 'email',
            type: 'email',
            title: 'Where can we send a reply?',
            required: true,
          },
          {
            id: 'f_role',
            ref: 'role',
            type: 'multiple_choice',
            title: 'Which best describes you?',
            required: true,
            choices: ['Indie Founder', 'Software Engineer', 'Designer', 'Other'],
          },
          {
            id: 'f_rating',
            ref: 'rating',
            type: 'rating',
            title: 'How likely are you to recommend us (1-5)?',
            required: true,
          },
          {
            id: 'f_notes',
            ref: 'notes',
            type: 'long_text',
            title: 'Anything else we can improve?',
            required: false,
          },
        ],
      },
    ],
    responses: [
      {
        id: 'resp_demo_1',
        formId,
        answers: {
          f_name: 'Maya Lin',
          f_email: 'maya@example.com',
          f_role: 'Indie Founder',
          f_rating: 5,
          f_notes: 'Zero monthly SaaS fees is huge.',
        },
        submittedAt: '2026-12-01T10:15:00.000Z',
      },
    ],
  };
}

export async function extractTypeformFromCsv(
  filePath: string,
  theme: ThemeName,
  onWarn?: (msg: string) => void,
): Promise<TypeformData> {
  const rows = await parseCsvFile(filePath);
  if (rows.length === 0) {
    throw new Error(
      `Typeform CSV file "${filePath}" contains no response rows (header-only exports cannot be imported). Export a CSV with at least one response, use a Typeform API token, or choose "Start fresh".`,
    );
  }
  onWarn?.(
    'CSV import creates a generic form title with optional fields and no choice lists. Review your imported form before sharing it.',
  );

  const headers = Object.keys(rows[0]!).filter(
    (h) => !/^(#|submitted at|token|response_id)$/i.test(h.trim()),
  );
  if (headers.length === 0) {
    throw new Error(`Typeform CSV file "${filePath}" has no question columns.`);
  }

  const formId = 'csv-import';
  const fields: NormalizedFormField[] = headers.map((header, idx) => {
    const id = `col_${idx + 1}`;
    const values = rows.map((r) => r[header] ?? '');
    return {
      id,
      ref: slugify(header, id),
      type: inferFieldTypeFromCsvValues(header, values),
      title: header,
      required: false,
    };
  });

  const responses: ExtractedFormResponse[] = rows.map((row, rowIdx) => {
    const answers: Record<string, unknown> = {};
    headers.forEach((header, idx) => {
      const id = `col_${idx + 1}`;
      answers[id] = row[header] ?? '';
    });
    const submittedAt =
      row['Submitted At'] || row['submitted_at'] || new Date().toISOString();
    return {
      id: row['#'] || row['response_id'] || `csv_resp_${rowIdx + 1}`,
      formId,
      answers,
      submittedAt,
    };
  });

  return {
    forms: [
      {
        id: formId,
        slug: 'imported-form',
        title: 'Imported Typeform',
        description: 'Migrated from Typeform CSV export.',
        theme,
        fields,
      },
    ],
    responses,
  };
}

export function buildTypeformFreshData(input: {
  theme: ThemeName;
  title?: string;
  description?: string;
}): TypeformData {
  const title = input.title?.trim() || 'Contact Form';
  const slug = slugify(title, 'contact');
  return {
    forms: [
      {
        id: `form_${slug}`,
        slug,
        title,
        description: input.description?.trim() || 'Fill out the quick form below.',
        theme: input.theme,
        fields: [
          { id: 'f_name', ref: 'name', title: 'What is your name?', type: 'short_text', required: true },
          { id: 'f_email', ref: 'email', title: 'What is your email?', type: 'email', required: true },
          { id: 'f_msg', ref: 'message', title: 'How can we help?', type: 'long_text', required: false },
        ],
      },
    ],
    responses: [],
  };
}

export const typeformAdapter: EscapeAdapter<TypeformData> = {
  id: 'typeform',
  displayName: 'Typeform',
  defaultMonthlyCostUsd: 39,

  async extract(input: AdapterInput): Promise<TypeformData> {
    if (input.demo) {
      return buildTypeformDemoData(input.theme);
    }

    if (input.fresh) {
      const title = await promptOptionalText({
        message: 'Form title',
        placeholder: 'Contact Us',
        defaultValue: 'Contact Form',
      });
      const description = await promptOptionalText({
        message: 'Short form description (optional)',
        placeholder: 'Drop a note and I will reply shortly.',
      });
      return buildTypeformFreshData({
        theme: input.theme,
        title,
        description,
      });
    }

    if (input.filePath) {
      return extractTypeformFromCsv(input.filePath, input.theme, input.onWarn);
    }

    const token =
      input.token ??
      (await promptPasswordToken({
        message: 'Enter your Typeform Personal Access Token',
      }));

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    const fetchCtx = {
      service: 'Typeform',
      tokenHint:
        'Generate a Personal Access Token at https://admin.typeform.com/user/tokens (forms:read, responses:read).',
      fallbackHint: '--csv <export.csv> or --demo',
    };

    const listRes = await fetchWithFriendlyErrors(
      'https://api.typeform.com/forms?page_size=50',
      { headers },
      fetchCtx,
    );
    const listParsed = FormsListSchema.parse(await listRes.json());
    if (listParsed.items.length === 0) {
      throw new Error('No Typeform forms found in this account.');
    }

    const selectable = listParsed.items.map((f) => ({
      id: f.id,
      label: `${f.title} (${f.id})`,
    }));
    const selected = input.selectItems
      ? await input.selectItems(selectable, 'Select Typeform forms to migrate')
      : await promptSelectItems(selectable, 'Select Typeform forms to migrate');

    const forms: ExtractedForm[] = [];
    const responses: ExtractedFormResponse[] = [];
    const usedSlugs = new Set<string>();

    for (const item of selected) {
      const detailRes = await fetchWithFriendlyErrors(
        `https://api.typeform.com/forms/${encodeURIComponent(item.id)}`,
        { headers },
        fetchCtx,
      );
      const detail = FormDetailSchema.parse(await detailRes.json());

      let baseSlug = slugify(detail.title, detail.id.toLowerCase());
      let slug = baseSlug;
      let suffix = 2;
      while (usedSlugs.has(slug)) {
        slug = `${baseSlug}-${suffix++}`;
      }
      usedSlugs.add(slug);

      const fields: NormalizedFormField[] = (detail.fields ?? []).map((f) => {
        const rawType = f.type as SupportedFieldType;
        let mappedType: SupportedFieldType = 'short_text';
        if (SUPPORTED_TYPES.has(rawType)) {
          mappedType = rawType;
        } else {
          input.onWarn?.(
            `Form "${detail.title}": field "${f.title}" has unsupported type "${f.type}"; degraded to short_text.`,
          );
        }

        const choices = f.properties?.choices?.map((c) => c.label).filter(Boolean);
        return {
          id: f.id,
          ref: f.ref ?? f.id,
          type: mappedType,
          title: f.title,
          required: Boolean(f.validations?.required),
          ...(choices && choices.length > 0 ? { choices } : {}),
        };
      });

      const welcomeDesc =
        detail.welcome_screens?.[0]?.properties?.description ??
        detail.welcome_screens?.[0]?.title ??
        null;

      forms.push({
        id: detail.id,
        slug,
        title: detail.title,
        description: welcomeDesc,
        theme: input.theme,
        fields,
      });

      // Paginate responses via `before` cursor
      let beforeCursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const url = new URL(
          `https://api.typeform.com/forms/${encodeURIComponent(detail.id)}/responses`,
        );
        url.searchParams.set('page_size', '1000');
        if (beforeCursor) {
          url.searchParams.set('before', beforeCursor);
        }

        const respRes = await fetchWithFriendlyErrors(
          url.toString(),
          { headers },
          fetchCtx,
        );
        const respData = ResponsesSchema.parse(await respRes.json());
        if (respData.items.length === 0) break;

        for (const r of respData.items) {
          const responseId = r.response_id ?? r.token;
          if (!responseId) continue;
          const answersObj: Record<string, unknown> = {};
          for (const ans of r.answers ?? []) {
            answersObj[ans.field.id] = mapAnswerValue(ans);
          }
          responses.push({
            id: responseId,
            formId: detail.id,
            answers: answersObj,
            submittedAt: r.submitted_at ?? new Date().toISOString(),
          });
        }

        if (respData.items.length < 1000) break;
        const lastToken = respData.items[respData.items.length - 1]?.token;
        if (!lastToken || lastToken === beforeCursor) break;
        beforeCursor = lastToken;
      }
    }

    return { forms, responses };
  },

  summarize(data: TypeformData): string {
    return `Extracted ${data.forms.length} form(s) and ${data.responses.length} historical response(s)`;
  },

  toSeedSql(data: TypeformData): string {
    const statements: string[] = [];
    for (const form of data.forms) {
      statements.push(
        `INSERT OR REPLACE INTO forms (id, slug, title, description, theme, fields_json) VALUES (${sqlText(form.id)}, ${sqlText(form.slug)}, ${sqlText(form.title)}, ${sqlNullableText(form.description)}, ${sqlText(form.theme)}, ${sqlJson(form.fields)});`,
      );
    }
    for (const resp of data.responses) {
      statements.push(
        `INSERT OR REPLACE INTO responses (id, form_id, answers_json, submitted_at) VALUES (${sqlText(resp.id)}, ${sqlText(resp.formId)}, ${sqlJson(resp.answers)}, ${sqlText(resp.submittedAt)});`,
      );
    }
    return statements.join('\n');
  },
};
