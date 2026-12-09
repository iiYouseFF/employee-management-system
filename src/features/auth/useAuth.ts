import { useSyncExternalStore } from 'react'
import { supabase } from '@/shared/lib/supabase'
import { clearTenantCache } from '@/shared/lib/tenant'
import { normalizeRepPermissions, type RepPermissionKey } from '@/features/reps/repPermissions'
import type { User } from '@supabase/supabase-js'

export type AppRole = 'manager' | 'sales_rep'

export interface RepProfile {
  id: string
  name: string
  email?: string | null
  phone?: string | null
  owner_id: string
  permissions: ReturnType<typeof normalizeRepPermissions>
}

interface AuthState {
  user: User | null
  role: AppRole | null
  repProfile: RepProfile | null
  loading: boolean
}

const initialState: AuthState = {
  user: null,
  role: null,
  repProfile: null,
  loading: true,
}

let state: AuthState = initialState
let resolution = 0
let started = false

const listeners = new Set<() => void>()

function setState(patch: Partial<AuthState>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  ensureStarted()
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot() {
  return state
}

function clearState() {
  resolution += 1
  clearTenantCache()
  setState({ user: null, role: null, repProfile: null, loading: false })
}

/** True only for errors that prove the session is gone (not a network blip). */
function isTerminalAuthError(error: { status?: number; name?: string } | null): boolean {
  if (!error) return false
  if (error.name === 'AuthSessionMissingError') return true
  return error.status === 401 || error.status === 403
}

async function resolveProfile(currentUser: User | null, showLoading = true) {
  const token = ++resolution

  if (!currentUser) {
    clearState()
    return
  }

  // Only set loading: true if we don't already have a valid user loaded,
  // preventing screen unmount/flicker when returning to the window/tab.
  if (showLoading && !state.user) {
    setState({ user: currentUser, loading: true })
  } else {
    setState({ user: currentUser })
  }

  let nextRole: AppRole | null = null
  let nextRepProfile: RepProfile | null = null
  let transientFailure = false

  try {
    const { data, error, status } = await supabase.rpc('current_role_name')

    if (error) {
      // The account was deactivated or the JWT expired: drop local state.
      if (status === 401 || status === 403) {
        if (token === resolution) clearState()
        return
      }
      // Network / 5xx / timeout: keep the last known role and profile.
      transientFailure = true
    } else if (data === 'manager' || data === 'sales_rep') {
      nextRole = data
    }

    if (!transientFailure && nextRole === 'sales_rep') {
      const { data: rep, error: repError } = await supabase
        .from('reps')
        .select('id, name, email, phone, owner_id, permissions')
        .eq('user_id', currentUser.id)
        .maybeSingle()

      if (repError) {
        transientFailure = true
      } else if (rep) {
        nextRepProfile = {
          ...(rep as Omit<RepProfile, 'permissions'>),
          permissions: normalizeRepPermissions(rep.permissions),
        }
      }
    }
  } catch {
    transientFailure = true
  }

  if (token !== resolution) return

  if (transientFailure) {
    // Background refresh failures must not sign the user out or strip the role.
    setState({ user: currentUser, loading: false })
    return
  }

  setState({
    user: currentUser,
    role: nextRole,
    repProfile: nextRepProfile,
    loading: false,
  })
}

/** Validate the stored session against the auth server on boot. */
async function bootValidate(fallbackUser: User | null) {
  try {
    const { data, error } = await supabase.auth.getUser()

    if (!error && data.user) {
      await resolveProfile(data.user)
      return
    }

    if (isTerminalAuthError(error)) {
      clearState()
      return
    }
  } catch {
    // Timeout / offline: fall through to the cached session below.
  }

  if (fallbackUser) {
    await resolveProfile(fallbackUser)
  } else {
    clearState()
  }
}

function defer(fn: () => void) {
  setTimeout(fn, 0)
}

function ensureStarted() {
  if (started) return
  started = true

  // Defer the first resolution so the auth client can finish hydrating its
  // session before we query the profile.
  void supabase.auth.getSession().then(({ data: { session } }) => {
    defer(() => {
      void bootValidate(session?.user ?? null)
    })
  })

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED') return
    if (event === 'SIGNED_OUT') {
      clearState()
      return
    }
    if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
      defer(() => {
        void resolveProfile(session?.user ?? null)
      })
    }
  })

  // Manager-set rep permissions take effect on the next visit to the tab.
  const refreshWhenVisible = () => {
    if (document.visibilityState === 'visible') void refreshProfile()
  }
  window.addEventListener('focus', refreshWhenVisible)
  document.addEventListener('visibilitychange', refreshWhenVisible)
}

async function refreshProfile() {
  await resolveProfile(state.user, false)
}

async function signOut() {
  clearState()
  try {
    const { error } = await supabase.auth.signOut()
    if (error) {
      // Network failure: still clear the local session so the UI cannot hang.
      await supabase.auth.signOut({ scope: 'local' })
    }
  } catch {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  } finally {
    clearState()
  }
}

export function useAuth() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const isRep = snapshot.role === 'sales_rep'
  const isManager = snapshot.role === 'manager'
  const isReadOnly = isRep
  const hasRole = (required: AppRole) => snapshot.role === required
  const can = (key: RepPermissionKey): boolean =>
    isManager || (isRep && snapshot.repProfile?.permissions[key] === true)

  return {
    user: snapshot.user,
    role: snapshot.role,
    repProfile: snapshot.repProfile,
    hasRole,
    can,
    isRep,
    isReadOnly,
    isManager,
    signOut,
    refresh: refreshProfile,
    loading: snapshot.loading,
  }
}
