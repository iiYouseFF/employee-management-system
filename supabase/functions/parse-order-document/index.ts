import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4'

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type SourceApp = 'cartona' | 'maxab' | 'other'

interface InputFile {
  mime_type?: string
  base64_data?: string
  name?: string
}

interface RequestBody {
  source_app?: SourceApp
  files?: InputFile[]
}

interface ExtractedItem {
  external_name: string
  unit_hint: string
  qty: number
  unit_price: number
}

interface ExtractedOrder {
  external_order_id: string
  order_date: string
  customer_name: string
  customer_phone: string
  customer_address: string
  items: ExtractedItem[]
}

const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/pdf',
])

const MAX_FILES = 6
const MAX_BASE64_CHARS = 2_800_000 // ~2 MB decoded per file
const MAX_TOTAL_BASE64_CHARS = 6_000_000 // keep total request bounded for edge runtime

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function asNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : 0
}

function normalizeOrder(raw: unknown): ExtractedOrder | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const itemsRaw = Array.isArray(r.items) ? r.items : []
  const items: ExtractedItem[] = itemsRaw
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const it = item as Record<string, unknown>
      const external_name = asString(it.external_name)
      const qty = asNumber(it.qty)
      const unit_price = asNumber(it.unit_price)
      if (!external_name) return null
      return {
        external_name,
        unit_hint: asString(it.unit_hint),
        qty,
        unit_price,
      }
    })
    .filter((v): v is ExtractedItem => v !== null)

  return {
    external_order_id: asString(r.external_order_id),
    order_date: asString(r.order_date),
    customer_name: asString(r.customer_name),
    customer_phone: asString(r.customer_phone),
    customer_address: asString(r.customer_address),
    items,
  }
}

function buildPrompt(sourceApp: SourceApp): string {
  const platform = sourceApp === 'cartona' ? 'Cartona (كرتونة)' : sourceApp === 'maxab' ? 'MaxAB (مكسب)' : 'marketplace'
  return [
    `You extract order data from ${platform} order screenshots or PDFs.`,
    'Return ONLY JSON matching the provided schema.',
    'Rules:',
    '- Extract every visible order. If one file contains multiple orders, return each as a separate order.',
    '- external_order_id: the order/invoice number as shown. If missing, use an empty string.',
    '- order_date: ISO YYYY-MM-DD when possible; otherwise the raw date string shown.',
    '- customer_name, customer_phone, customer_address: extract when visible, else empty string.',
    '- items: one entry per product line.',
    '- external_name: the product name exactly as shown (Arabic/English).',
    '- unit_hint: "package"/"باكتة"/"كرتونة" when the line is a package/carton, or "unit"/"قطعة" when a single unit; empty string if unclear.',
    '- qty: numeric quantity (number).',
    '- unit_price: numeric unit price (number).',
    '- Do not invent values. Use empty string or 0 when unreadable.',
  ].join('\n')
}

function responseSchema() {
  return {
    type: 'object',
    properties: {
      orders: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            external_order_id: { type: 'string' },
            order_date: { type: 'string' },
            customer_name: { type: 'string' },
            customer_phone: { type: 'string' },
            customer_address: { type: 'string' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  external_name: { type: 'string' },
                  unit_hint: { type: 'string' },
                  qty: { type: 'number' },
                  unit_price: { type: 'number' },
                },
                required: ['external_name', 'unit_hint', 'qty', 'unit_price'],
              },
            },
          },
          required: [
            'external_order_id',
            'order_date',
            'customer_name',
            'customer_phone',
            'customer_address',
            'items',
          ],
        },
      },
    },
    required: ['orders'],
  }
}

async function callGemini(args: {
  apiKey: string
  model: string
  sourceApp: SourceApp
  files: { mime_type: string; base64_data: string }[]
}): Promise<ExtractedOrder[]> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(args.model)}:generateContent?key=${encodeURIComponent(args.apiKey)}`

  const parts: Array<Record<string, unknown>> = [
    { text: buildPrompt(args.sourceApp) },
  ]
  for (const file of args.files) {
    parts.push({
      inline_data: {
        mime_type: file.mime_type,
        data: file.base64_data,
      },
    })
  }

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: responseSchema(),
    },
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Gemini request failed (${res.status}): ${errText.slice(0, 300)}`)
  }

  const payload = await res.json()
  const text =
    payload?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : ''))
      .join('') ?? ''

  if (!text) {
    throw new Error('Gemini returned an empty response')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // Some models may wrap JSON in fences; attempt a loose extraction.
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start >= 0 && end > start) {
      parsed = JSON.parse(text.slice(start, end + 1))
    } else {
      throw new Error('Gemini response was not valid JSON')
    }
  }

  const root = (parsed && typeof parsed === 'object') ? (parsed as Record<string, unknown>) : {}
  const ordersRaw = Array.isArray(root.orders) ? root.orders : []
  return ordersRaw
    .map(normalizeOrder)
    .filter((o): o is ExtractedOrder => o !== null)
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY')
    // Default matches task spec; override via GEMINI_MODEL secret/env.
    const geminiModel = Deno.env.get('GEMINI_MODEL') || 'gemini-3.8-flash'

    if (!supabaseUrl || !supabaseAnonKey) {
      return json({ error: 'Server configuration error' }, 500)
    }
    if (!geminiApiKey) {
      return json({ error: 'GEMINI_API_KEY is not configured' }, 500)
    }

    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      return json({ error: 'Missing authorization token' }, 401)
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    })

    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError || !userData?.user) {
      return json({ error: 'Invalid or expired session' }, 401)
    }

    const { data: isManager, error: roleError } = await supabase.rpc('is_manager')
    if (roleError) {
      return json({ error: 'Could not verify permissions' }, 403)
    }
    if (!isManager) {
      return json({ error: 'Manager access required' }, 403)
    }

    const body = (await req.json().catch(() => null)) as RequestBody | null
    if (!body || typeof body !== 'object') {
      return json({ error: 'Invalid JSON body' }, 400)
    }

    const sourceApp = body.source_app
    if (sourceApp !== 'cartona' && sourceApp !== 'maxab' && sourceApp !== 'other') {
      return json({ error: 'Invalid source_app' }, 400)
    }

    const filesIn = Array.isArray(body.files) ? body.files : []
    if (filesIn.length === 0) {
      return json({ error: 'At least one file is required' }, 400)
    }
    if (filesIn.length > MAX_FILES) {
      return json({ error: `Too many files (max ${MAX_FILES})` }, 400)
    }

    const files: { mime_type: string; base64_data: string; name: string }[] = []
    let totalBase64 = 0
    for (const file of filesIn) {
      const mime = asString(file?.mime_type).toLowerCase()
      const base64 = asString(file?.base64_data)
      const name = asString(file?.name) || 'upload'
      if (!ALLOWED_MIME.has(mime)) {
        return json({ error: `Unsupported file type: ${mime || 'unknown'}` }, 400)
      }
      if (!base64) {
        return json({ error: `File "${name}" has no data` }, 400)
      }
      if (base64.length > MAX_BASE64_CHARS) {
        return json({ error: `File "${name}" is too large. Compress it or upload fewer pages.` }, 400)
      }
      totalBase64 += base64.length
      if (totalBase64 > MAX_TOTAL_BASE64_CHARS) {
        return json({ error: 'إجمالي حجم الملفات كبير على المعالجة. ارفع عددًا أقل من الصور/الصفحات في كل مرة (مثلاً 2-4).' }, 400)
      }
      files.push({ mime_type: mime === 'image/jpg' ? 'image/jpeg' : mime, base64_data: base64, name })
    }

    const orders = await callGemini({
      apiKey: geminiApiKey,
      model: geminiModel,
      sourceApp,
      files: files.map((f) => ({ mime_type: f.mime_type, base64_data: f.base64_data })),
    })

    return json({
      orders,
      meta: {
        source_app: sourceApp,
        file_count: files.length,
        model: geminiModel,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error'
    return json({ error: message }, 500)
  }
})
