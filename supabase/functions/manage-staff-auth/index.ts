import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4'

// Manager-only staff credential management.
//
// Actions:
//   create_rep      { repId, username, password }
//   reset_password  { targetUserId, newPassword }
//   set_active      { repId, active }
//
// Security:
//   - Caller JWT is verified with the anon client, then public.is_manager().
//   - Every target is re-checked against the caller's tenant (current_owner_id).
//   - Accounts with user_roles.role = 'manager' are never banned, password-reset,
//     or role-deactivated from this rep-scoped function (MANAGER_ACCOUNT_PROTECTED).
//   - Status changes keep reps.is_active (and via trigger employees.is_active),
//     user_roles.is_active (sales_rep rows only), and Auth ban_duration aligned.
//   - Service-role client is only used after the authorization gate.

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const INTERNAL_DOMAIN = 'elmasrya.internal'
const USERNAME_RE = /^[a-z0-9._-]{3,30}$/
const MIN_PASSWORD_LENGTH = 8

interface RequestBody {
  action?: unknown
  repId?: unknown
  username?: unknown
  password?: unknown
  targetUserId?: unknown
  newPassword?: unknown
  active?: unknown
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function fail(code: string, message: string, status: number): Response {
  return json({ error: code, message }, status)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Passwords are never trimmed: surrounding spaces are part of the secret. */
function asRawString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase()
}

function isValidUsername(username: string): boolean {
  return USERNAME_RE.test(username)
}

function isValidPassword(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

async function recordEvent(
  admin: ReturnType<typeof createClient>,
  args: {
    ownerId: string
    userId: string | null
    actorId: string
    eventType: string
    metadata: Record<string, unknown>
  },
): Promise<void> {
  const { error } = await admin.from('auth_events').insert({
    owner_id: args.ownerId,
    user_id: args.userId,
    actor_id: args.actorId,
    event_type: args.eventType,
    metadata: args.metadata,
  })
  if (error) {
    // Never fail a completed credential action because the audit write failed.
    console.error('auth_events insert failed:', error.message)
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return fail('METHOD_NOT_ALLOWED', 'Method not allowed', 405)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!supabaseUrl || !anonKey || !serviceKey) {
    return fail('SERVER_MISCONFIGURED', 'Server configuration error', 500)
  }

  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return fail('UNAUTHORIZED', 'Missing authorization token', 401)
  }

  try {
    // --- Authorization gate -------------------------------------------------
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    })

    const { data: userData, error: userError } = await userClient.auth.getUser()
    if (userError || !userData?.user) {
      return fail('UNAUTHORIZED', 'Invalid or expired session', 401)
    }

    const { data: isManager, error: roleError } = await userClient.rpc('is_manager')
    if (roleError || !isManager) {
      return fail('FORBIDDEN', 'Manager access required', 403)
    }

    const { data: ownerId, error: ownerError } = await userClient.rpc('current_owner_id')
    if (ownerError || typeof ownerId !== 'string' || !ownerId) {
      return fail('FORBIDDEN', 'Could not resolve manager tenant', 403)
    }

    const callerId = userData.user.id

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    // --- Parse body ---------------------------------------------------------
    const body = (await req.json().catch(() => null)) as RequestBody | null
    if (!body || typeof body !== 'object') {
      return fail('INVALID_BODY', 'Invalid JSON body', 400)
    }

    const action = asString(body.action)

    // --- create_rep ---------------------------------------------------------
    if (action === 'create_rep') {
      const repId = asString(body.repId)
      const username = normalizeUsername(asString(body.username))
      const password = asRawString(body.password)

      if (!isUuid(repId)) {
        return fail('INVALID_REP', 'Invalid rep id', 400)
      }
      if (!isValidUsername(username)) {
        return fail(
          'INVALID_USERNAME',
          'Username must be 3-30 chars: a-z, 0-9, dot, underscore or hyphen',
          400,
        )
      }
      if (!isValidPassword(password)) {
        return fail('WEAK_PASSWORD', `Password must be at least ${MIN_PASSWORD_LENGTH} characters`, 400)
      }

      // Target must exist, belong to this manager's tenant, and be unlinked.
      const { data: rep, error: repError } = await admin
        .from('reps')
        .select('id, owner_id, user_id, is_active')
        .eq('id', repId)
        .eq('owner_id', ownerId)
        .maybeSingle()

      if (repError) {
        return fail('SERVER_ERROR', 'Could not load rep', 500)
      }
      if (!rep) {
        return fail('REP_NOT_FOUND', 'Rep not found', 404)
      }
      if (rep.user_id) {
        return fail('REP_ALREADY_LINKED', 'Rep already has a login account', 409)
      }

      // Usernames must be unique across reps and manager roles. A rep that
      // already carries this username (backfilled by 0058) is allowed.
      const [repNameResult, roleNameResult] = await Promise.all([
        admin.from('reps').select('id').eq('username', username).neq('id', rep.id).maybeSingle(),
        admin.from('user_roles').select('user_id').eq('username', username).maybeSingle(),
      ])
      if (repNameResult.error || roleNameResult.error) {
        return fail('SERVER_ERROR', 'Could not check username availability', 500)
      }
      if (repNameResult.data || roleNameResult.data) {
        return fail('USERNAME_TAKEN', 'Username is already taken', 409)
      }

      const email = `${username}@${INTERNAL_DOMAIN}`

      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username },
      })

      if (createError || !created?.user) {
        const message = createError?.message ?? 'Could not create auth user'
        const status = message.toLowerCase().includes('already') ? 409 : 400
        const code = status === 409 ? 'USERNAME_TAKEN' : 'AUTH_CREATE_FAILED'
        return fail(code, message, status)
      }

      const newUserId = created.user.id

      const { error: linkError } = await admin
        .from('reps')
        .update({ user_id: newUserId, username, email })
        .eq('id', rep.id)

      if (linkError) {
        // Do not leave an orphaned auth user behind.
        await admin.auth.admin.deleteUser(newUserId).catch(() => undefined)
        return fail('LINK_FAILED', 'Could not link the rep to the new account', 500)
      }

      // The reps trigger normally creates the role; this is a safety net.
      const { error: roleInsertError } = await admin.from('user_roles').upsert(
        { user_id: newUserId, role: 'sales_rep', owner_id: ownerId, username },
        { onConflict: 'user_id', ignoreDuplicates: true },
      )
      if (roleInsertError && roleInsertError.code !== '23505') {
        console.error('user_roles insert failed:', roleInsertError.message)
      }

      // Keep the role row's username in sync even when the trigger created it.
      const { error: roleNameError } = await admin
        .from('user_roles')
        .update({ username })
        .eq('user_id', newUserId)
        .is('username', null)
      if (roleNameError) {
        console.error('user_roles username update failed:', roleNameError.message)
      }

      // Keep the new login's active state consistent with the rep row. Even if a
      // ban call fails, reps.is_active = false already blocks current_role_name().
      const roleActive = rep.is_active !== false
      const { error: roleActiveError } = await admin
        .from('user_roles')
        .update({ is_active: roleActive })
        .eq('user_id', newUserId)
        .eq('role', 'sales_rep')
      if (roleActiveError) {
        console.error('user_roles is_active update failed:', roleActiveError.message)
      }
      if (!roleActive) {
        const { error: banError } = await admin.auth.admin.updateUserById(newUserId, {
          ban_duration: '876000h',
        })
        if (banError) {
          return fail('BAN_UPDATE_FAILED', banError.message, 400)
        }
      }

      await recordEvent(admin, {
        ownerId,
        userId: newUserId,
        actorId: callerId,
        eventType: 'staff_created',
        metadata: { username, rep_id: rep.id },
      })

      return json({ ok: true, userId: newUserId, username })
    }

    // --- reset_password -----------------------------------------------------
    if (action === 'reset_password') {
      const targetUserId = asString(body.targetUserId)
      const newPassword = asRawString(body.newPassword)

      if (!isUuid(targetUserId)) {
        return fail('INVALID_TARGET', 'Invalid target user id', 400)
      }
      if (!isValidPassword(newPassword)) {
        return fail('WEAK_PASSWORD', `Password must be at least ${MIN_PASSWORD_LENGTH} characters`, 400)
      }

      const { data: rep, error: repError } = await admin
        .from('reps')
        .select('id, owner_id, user_id')
        .eq('user_id', targetUserId)
        .eq('owner_id', ownerId)
        .maybeSingle()

      if (repError) {
        return fail('SERVER_ERROR', 'Could not load rep', 500)
      }
      if (!rep) {
        return fail('REP_NOT_FOUND', 'Staff account not found for this tenant', 404)
      }

      const { data: targetRole, error: targetRoleError } = await admin
        .from('user_roles')
        .select('role')
        .eq('user_id', targetUserId)
        .maybeSingle()
      if (targetRoleError) {
        return fail('SERVER_ERROR', 'Could not verify target account role', 500)
      }
      if (targetRole?.role === 'manager') {
        return fail(
          'MANAGER_ACCOUNT_PROTECTED',
          'Manager accounts cannot be managed from the sales reps screen',
          403,
        )
      }

      const { error: updateError } = await admin.auth.admin.updateUserById(targetUserId, {
        password: newPassword,
      })
      if (updateError) {
        return fail('PASSWORD_UPDATE_FAILED', updateError.message, 400)
      }

      await recordEvent(admin, {
        ownerId,
        userId: targetUserId,
        actorId: callerId,
        eventType: 'password_reset_by_manager',
        metadata: { rep_id: rep.id },
      })

      return json({ ok: true })
    }

    // --- set_active ---------------------------------------------------------
    if (action === 'set_active') {
      const repId = asString(body.repId)

      if (!isUuid(repId)) {
        return fail('INVALID_REP', 'Invalid rep id', 400)
      }
      if (typeof body.active !== 'boolean') {
        return fail('INVALID_BODY', '`active` must be a boolean', 400)
      }
      const active = body.active

      const { data: rep, error: repError } = await admin
        .from('reps')
        .select('id, owner_id, user_id')
        .eq('id', repId)
        .eq('owner_id', ownerId)
        .maybeSingle()

      if (repError) {
        return fail('SERVER_ERROR', 'Could not load rep', 500)
      }
      if (!rep) {
        return fail('REP_NOT_FOUND', 'Rep not found', 404)
      }

      // Guard manager accounts and apply the Auth ban BEFORE changing DB rows so a
      // ban failure never leaves reps/employees out of sync with Auth.
      if (rep.user_id) {
        const { data: targetRole, error: targetRoleError } = await admin
          .from('user_roles')
          .select('role')
          .eq('user_id', rep.user_id)
          .maybeSingle()
        if (targetRoleError) {
          return fail('SERVER_ERROR', 'Could not verify target account role', 500)
        }
        if (targetRole?.role === 'manager') {
          return fail(
            'MANAGER_ACCOUNT_PROTECTED',
            'Manager accounts cannot be managed from the sales reps screen',
            403,
          )
        }

        const { error: banError } = await admin.auth.admin.updateUserById(rep.user_id, {
          ban_duration: active ? 'none' : '876000h',
        })
        if (banError) {
          return fail('BAN_UPDATE_FAILED', banError.message, 400)
        }
      }

      const { error: updateError } = await admin
        .from('reps')
        .update({ is_active: active })
        .eq('id', rep.id)

      if (updateError) {
        return fail('STATUS_UPDATE_FAILED', updateError.message, 400)
      }

      // Trigger fn_sync_rep_to_employee mirrors is_active to employees. Keep
      // user_roles.is_active aligned for sales_rep rows (current_role_name checks it).
      if (rep.user_id) {
        const { error: roleActiveError } = await admin
          .from('user_roles')
          .update({ is_active: active })
          .eq('user_id', rep.user_id)
          .eq('role', 'sales_rep')
          .eq('owner_id', ownerId)
        if (roleActiveError) {
          return fail('STATUS_UPDATE_FAILED', roleActiveError.message, 400)
        }
      }

      await recordEvent(admin, {
        ownerId,
        userId: rep.user_id ?? null,
        actorId: callerId,
        eventType: active ? 'staff_activated' : 'staff_deactivated',
        metadata: { rep_id: rep.id },
      })

      return json({ ok: true })
    }

    return fail('INVALID_ACTION', 'Unknown action', 400)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error'
    return fail('SERVER_ERROR', message, 500)
  }
})
