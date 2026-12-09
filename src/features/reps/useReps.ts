import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { getTenantId } from '@/shared/lib/tenant'
import { callStaffAuth } from '@/features/reps/staffAuth'
import type { RepDirectoryRow, RepSubmitValues } from '@/features/reps/reps.types'
import type { RepPermissions } from '@/features/reps/repPermissions'

export function useReps() {
  return useQuery({
    queryKey: ['reps'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reps')
        .select('*')
        .order('created_at', { ascending: true })
      if (error) throw error
      return data || []
    },
  })
}

export function useAddRep() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ name, email, phone, notes, monthly_target, is_active }: RepSubmitValues) => {
      const tenantId = await getTenantId()
      const { data, error } = await supabase
        .from('reps')
        .insert({
          name: name.trim(),
          email: email?.trim().toLowerCase() || null,
          phone: phone?.trim() || null,
          notes: notes?.trim() || null,
          monthly_target: monthly_target ?? 0,
          is_active: is_active ?? true,
          owner_id: tenantId,
        })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reps'] })
      queryClient.invalidateQueries({ queryKey: ['rep_directory'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
    },
  })
}

export function useUpdateRep() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, name, email, phone, notes, monthly_target, is_active }: RepSubmitValues & { id: string }) => {
      // Never wipe the internal login email when the form does not carry one.
      const payload: {
        name: string
        email?: string | null
        phone: string | null
        notes: string | null
        monthly_target: number
        is_active?: boolean
      } = {
        name: name.trim(),
        phone: phone?.trim() || null,
        notes: notes?.trim() || null,
        monthly_target: monthly_target ?? 0,
      }
      if (email !== undefined) payload.email = email?.trim().toLowerCase() || null
      if (is_active !== undefined) payload.is_active = is_active

      const { data, error } = await supabase
        .from('reps')
        .update(payload)
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reps'] })
      queryClient.invalidateQueries({ queryKey: ['rep_directory'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
    },
  })
}

export function useUpdateRepPermissions() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, permissions }: { id: string; permissions: RepPermissions }) => {
      const { error } = await supabase
        .from('reps')
        .update({ permissions })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reps'] })
      queryClient.invalidateQueries({ queryKey: ['rep_directory'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
    },
  })
}

export function useDeleteRep() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (repId: string) => {
      const { error } = await supabase
        .from('reps')
        .delete()
        .eq('id', repId)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reps'] })
      queryClient.invalidateQueries({ queryKey: ['rep_directory'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
    },
  })
}

export function useRepDirectory() {
  return useQuery({
    queryKey: ['rep_directory'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rep_directory')
      if (error) throw error
      return (data || []) as unknown as RepDirectoryRow[]
    },
  })
}

/**
 * Manager-only credential actions backed by the manage-staff-auth Edge
 * Function. Profile writes stay on the RLS-protected reps mutations above.
 */
export function useStaffAuthActions() {
  const queryClient = useQueryClient()

  const invalidateReps = () => {
    queryClient.invalidateQueries({ queryKey: ['reps'] })
    queryClient.invalidateQueries({ queryKey: ['rep_directory'] })
    queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
  }

  return {
    createRepAuth: async (input: {
      repId: string
      username: string
      password: string
    }): Promise<void> => {
      await callStaffAuth({ action: 'create_rep', ...input })
      invalidateReps()
    },
    resetRepPassword: async (input: {
      targetUserId: string
      newPassword: string
    }): Promise<void> => {
      await callStaffAuth({ action: 'reset_password', ...input })
    },
    setRepActive: async (input: { repId: string; active: boolean }): Promise<void> => {
      await callStaffAuth({ action: 'set_active', ...input })
      invalidateReps()
    },
  }
}
