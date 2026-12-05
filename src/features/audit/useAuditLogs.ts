import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { useAuth } from '@/features/auth/useAuth'
import { filterByText } from '@/shared/hooks/useTextFilter'
import type { AuditLogEntry, AuditLogFilters } from '@/features/audit/auditLogs.types'

export function useAuditLogs(filters: AuditLogFilters = {}) {
  const { isManager, user } = useAuth()

  return useQuery({
    queryKey: ['audit_logs', filters, user?.id],
    queryFn: async (): Promise<AuditLogEntry[]> => {
      if (!isManager) return []

      let query = supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500)

      if (filters.table_name && filters.table_name !== 'all') {
        query = query.eq('table_name', filters.table_name)
      }

      if (filters.action && filters.action !== 'all') {
        query = query.eq('action', filters.action)
      }

      if (filters.startDate) {
        query = query.gte('created_at', `${filters.startDate}T00:00:00`)
      }

      if (filters.endDate) {
        query = query.lte('created_at', `${filters.endDate}T23:59:59`)
      }

      const { data, error } = await query

      if (error) {
        console.error('Error fetching audit logs:', error)
        throw error
      }

      let entries = (data || []) as AuditLogEntry[]

      // Client-side search across description, actor, email, record id and table
      // name. The 500-row cap above still limits the scanned window.
      if (filters.search && filters.search.trim()) {
        entries = filterByText(entries, filters.search, (item) => [
          item.description,
          item.actor_name,
          item.actor_email,
          item.record_id,
          item.table_name,
        ])
      }

      return entries
    },
    enabled: Boolean(isManager),
    staleTime: 1000 * 15, // 15 seconds
  })
}

