export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      app_settings: {
        Row: {
          allow_negative_stock: boolean
          high_custody_threshold: number
          id: string
          low_stock_threshold: number
          owner_id: string
          tab_names: NonNullable<Json>
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allow_negative_stock?: boolean
          high_custody_threshold?: number
          id?: string
          low_stock_threshold?: number
          owner_id?: string
          tab_names?: NonNullable<Json>
          title?: string
          updated_at?: string
        }
        Update: {
          allow_negative_stock?: boolean
          high_custody_threshold?: number
          id?: string
          low_stock_threshold?: number
          owner_id?: string
          tab_names?: NonNullable<Json>
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      attendance_logs: {
        Row: {
          check_in_time: string | null
          check_out_time: string | null
          created_at: string
          employee_id: string
          has_sahra: boolean
          id: string
          late_minutes: number
          notes: string | null
          overtime_hours: number
          owner_id: string
          status: string
          work_date: string
        }
        ComputedFields: never
        Insert: {
          check_in_time?: string | null
          check_out_time?: string | null
          created_at?: string
          employee_id: string
          has_sahra?: boolean
          id?: string
          late_minutes?: number
          notes?: string | null
          overtime_hours?: number
          owner_id?: string
          status?: string
          work_date?: string
        }
        Update: {
          check_in_time?: string | null
          check_out_time?: string | null
          created_at?: string
          employee_id?: string
          has_sahra?: boolean
          id?: string
          late_minutes?: number
          notes?: string | null
          overtime_hours?: number
          owner_id?: string
          status?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_logs_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          actor_name: string | null
          actor_role: string | null
          changed_fields: string[] | null
          created_at: string
          description: string | null
          id: string
          new_data: Json | null
          old_data: Json | null
          owner_id: string
          record_id: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          actor_name?: string | null
          actor_role?: string | null
          changed_fields?: string[] | null
          created_at?: string
          description?: string | null
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          owner_id: string
          record_id: string
          table_name: string
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          actor_name?: string | null
          actor_role?: string | null
          changed_fields?: string[] | null
          created_at?: string
          description?: string | null
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          owner_id?: string
          record_id?: string
          table_name?: string
        }
        Relationships: []
      }
      auth_events: {
        Row: {
          actor_id: string | null
          created_at: string
          event_type: string
          id: string
          metadata: NonNullable<Json>
          owner_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          metadata?: NonNullable<Json>
          owner_id?: string | null
          user_id?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          event_type?: string
          id?: string
          metadata?: NonNullable<Json>
          owner_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      cash_invoices: {
        Row: {
          amount: number
          created_at: string
          customer_id: string | null
          date: string
          discount_amount: number
          external_order_id: string | null
          id: string
          invoice_no: string
          item: string
          notes: string | null
          owner_id: string
          rep_id: string | null
          source_app: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          customer_id?: string | null
          date?: string
          discount_amount?: number
          external_order_id?: string | null
          id?: string
          invoice_no?: string
          item?: string
          notes?: string | null
          owner_id?: string
          rep_id?: string | null
          source_app?: string | null
          status?: string
        }
        Update: {
          amount?: number
          created_at?: string
          customer_id?: string | null
          date?: string
          discount_amount?: number
          external_order_id?: string | null
          id?: string
          invoice_no?: string
          item?: string
          notes?: string | null
          owner_id?: string
          rep_id?: string | null
          source_app?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_live_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "cash_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_statement"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "cash_invoices_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_invoices: {
        Row: {
          amount: number
          created_at: string
          customer_id: string | null
          date: string
          discount_amount: number
          due_date: string
          external_order_id: string | null
          id: string
          invoice_no: string
          item: string
          owner_id: string
          paid: number
          rep_id: string | null
          source_app: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          customer_id?: string | null
          date?: string
          discount_amount?: number
          due_date?: string
          external_order_id?: string | null
          id?: string
          invoice_no: string
          item?: string
          owner_id?: string
          paid?: number
          rep_id?: string | null
          source_app?: string | null
          status?: string
        }
        Update: {
          amount?: number
          created_at?: string
          customer_id?: string | null
          date?: string
          discount_amount?: number
          due_date?: string
          external_order_id?: string | null
          id?: string
          invoice_no?: string
          item?: string
          owner_id?: string
          paid?: number
          rep_id?: string | null
          source_app?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_live_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "credit_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_statement"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "credit_invoices_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          address: string | null
          created_at: string
          credit_limit: number
          id: string
          name: string
          opening_balance: number
          owner_id: string
          phone: string
          platform: string | null
          representative_id: string | null
          representative_name: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          credit_limit?: number
          id?: string
          name: string
          opening_balance?: number
          owner_id?: string
          phone: string
          platform?: string | null
          representative_id?: string | null
          representative_name?: string | null
        }
        Update: {
          address?: string | null
          created_at?: string
          credit_limit?: number
          id?: string
          name?: string
          opening_balance?: number
          owner_id?: string
          phone?: string
          platform?: string | null
          representative_id?: string | null
          representative_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_representative_id_fkey"
            columns: ["representative_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_adjustments: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          employee_id: string
          hours: number | null
          id: string
          kind: string
          loan_id: string | null
          owner_id: string
          reason: string | null
          tx_date: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          employee_id: string
          hours?: number | null
          id?: string
          kind: string
          loan_id?: string | null
          owner_id?: string
          reason?: string | null
          tx_date?: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          employee_id?: string
          hours?: number | null
          id?: string
          kind?: string
          loan_id?: string | null
          owner_id?: string
          reason?: string | null
          tx_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_adjustments_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_adjustments_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "employee_loans"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_loans: {
        Row: {
          created_at: string
          created_by: string | null
          employee_id: string
          id: string
          loan_date: string
          monthly_installment: number
          notes: string | null
          owner_id: string
          remaining_amount: number
          status: string
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          employee_id: string
          id?: string
          loan_date?: string
          monthly_installment: number
          notes?: string | null
          owner_id?: string
          remaining_amount: number
          status?: string
          total_amount: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          employee_id?: string
          id?: string
          loan_date?: string
          monthly_installment?: number
          notes?: string | null
          owner_id?: string
          remaining_amount?: number
          status?: string
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "employee_loans_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_payroll_payouts: {
        Row: {
          absent_days: number
          base_salary: number
          bonuses_total: number
          created_at: string
          created_by: string | null
          deductions_total: number
          employee_id: string
          excused_days: number
          expense_id: string | null
          id: string
          late_days: number
          late_minutes: number
          loan_deduction: number
          net_paid: number
          notes: string | null
          overtime_hours: number
          overtime_total: number
          owner_id: string
          pay_month: number
          pay_year: number
          payment_date: string
          payment_method: string
          present_days: number
          sahra_count: number
        }
        ComputedFields: never
        Insert: {
          absent_days?: number
          base_salary?: number
          bonuses_total?: number
          created_at?: string
          created_by?: string | null
          deductions_total?: number
          employee_id: string
          excused_days?: number
          expense_id?: string | null
          id?: string
          late_days?: number
          late_minutes?: number
          loan_deduction?: number
          net_paid?: number
          notes?: string | null
          overtime_hours?: number
          overtime_total?: number
          owner_id?: string
          pay_month: number
          pay_year: number
          payment_date?: string
          payment_method?: string
          present_days?: number
          sahra_count?: number
        }
        Update: {
          absent_days?: number
          base_salary?: number
          bonuses_total?: number
          created_at?: string
          created_by?: string | null
          deductions_total?: number
          employee_id?: string
          excused_days?: number
          expense_id?: string | null
          id?: string
          late_days?: number
          late_minutes?: number
          loan_deduction?: number
          net_paid?: number
          notes?: string | null
          overtime_hours?: number
          overtime_total?: number
          owner_id?: string
          pay_month?: number
          pay_year?: number
          payment_date?: string
          payment_method?: string
          present_days?: number
          sahra_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "employee_payroll_payouts_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_payroll_payouts_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          address: string | null
          base_salary: number
          created_at: string
          department: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          employment_type: string
          full_name: string
          hire_date: string | null
          id: string
          is_active: boolean
          job_title: string
          national_id: string | null
          notes: string | null
          overtime_hourly_rate: number
          owner_id: string
          payment_method: string
          phone: string | null
          rep_id: string | null
          shift_end: string
          shift_start: string
          termination_date: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          base_salary?: number
          created_at?: string
          department?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          employment_type?: string
          full_name: string
          hire_date?: string | null
          id?: string
          is_active?: boolean
          job_title?: string
          national_id?: string | null
          notes?: string | null
          overtime_hourly_rate?: number
          owner_id?: string
          payment_method?: string
          phone?: string | null
          rep_id?: string | null
          shift_end?: string
          shift_start?: string
          termination_date?: string | null
        }
        Update: {
          address?: string | null
          base_salary?: number
          created_at?: string
          department?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          employment_type?: string
          full_name?: string
          hire_date?: string | null
          id?: string
          is_active?: boolean
          job_title?: string
          national_id?: string | null
          notes?: string | null
          overtime_hourly_rate?: number
          owner_id?: string
          payment_method?: string
          phone?: string | null
          rep_id?: string | null
          shift_end?: string
          shift_start?: string
          termination_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employees_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: true
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount: number
          category: string
          created_at: string
          date: string
          description: string | null
          id: string
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          category?: string
          created_at?: string
          date?: string
          description?: string | null
          id?: string
          owner_id?: string
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          date?: string
          description?: string | null
          id?: string
          owner_id?: string
        }
        Relationships: []
      }
      invoice_lines: {
        Row: {
          base_qty: number
          conversion_factor: number
          created_at: string
          id: string
          invoice_id: string
          invoice_type: string
          line_total: number | null
          owner_id: string
          product_id: string
          qty: number
          sold_unit_type: string
          unit: string | null
          unit_label: string | null
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          base_qty?: number
          conversion_factor?: number
          created_at?: string
          id?: string
          invoice_id: string
          invoice_type: string
          line_total?: never
          owner_id: string
          product_id: string
          qty: number
          sold_unit_type?: string
          unit?: string | null
          unit_label?: string | null
          unit_price: number
        }
        Update: {
          base_qty?: number
          conversion_factor?: number
          created_at?: string
          id?: string
          invoice_id?: string
          invoice_type?: string
          line_total?: never
          owner_id?: string
          product_id?: string
          qty?: number
          sold_unit_type?: string
          unit?: string | null
          unit_label?: string | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoice_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_cash_handovers: {
        Row: {
          created_at: string
          created_by: string | null
          handover_date: string
          handover_no: string
          id: string
          notes: string
          order_count: number
          order_ids: string[]
          owner_id: string
          received_by: string | null
          received_by_employee_id: string | null
          rep_id: string
          total_cash: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          handover_date?: string
          handover_no: string
          id?: string
          notes?: string
          order_count?: number
          order_ids?: string[]
          owner_id: string
          received_by?: string | null
          received_by_employee_id?: string | null
          rep_id: string
          total_cash?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          handover_date?: string
          handover_no?: string
          id?: string
          notes?: string
          order_count?: number
          order_ids?: string[]
          owner_id?: string
          received_by?: string | null
          received_by_employee_id?: string | null
          rep_id?: string
          total_cash?: number
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_cash_handovers_received_by_employee_id_fkey"
            columns: ["received_by_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_cash_handovers_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_delivery_trips: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by: string | null
          created_by_employee_id: string | null
          id: string
          notes: string
          owner_id: string
          rep_id: string
          route_name: string
          started_at: string | null
          status: string
          trip_date: string
          trip_no: string
          updated_at: string
          vehicle_plate: string
          wave_id: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          created_by_employee_id?: string | null
          id?: string
          notes?: string
          owner_id: string
          rep_id: string
          route_name?: string
          started_at?: string | null
          status?: string
          trip_date?: string
          trip_no: string
          updated_at?: string
          vehicle_plate?: string
          wave_id?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          created_by_employee_id?: string | null
          id?: string
          notes?: string
          owner_id?: string
          rep_id?: string
          route_name?: string
          started_at?: string | null
          status?: string
          trip_date?: string
          trip_no?: string
          updated_at?: string
          vehicle_plate?: string
          wave_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_delivery_trips_created_by_employee_id_fkey"
            columns: ["created_by_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_delivery_trips_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_delivery_trips_wave_id_fkey"
            columns: ["wave_id"]
            isOneToOne: false
            referencedRelation: "marketplace_pick_waves"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_order_lines: {
        Row: {
          conversion_factor: number
          created_at: string
          delivered_qty: number
          delivered_total: number | null
          id: string
          line_total: number | null
          order_id: string
          ordered_qty: number
          owner_id: string
          product_id: string
          sold_unit_type: string
          unit_label: string | null
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          conversion_factor?: number
          created_at?: string
          delivered_qty?: number
          delivered_total?: never
          id?: string
          line_total?: never
          order_id: string
          ordered_qty: number
          owner_id: string
          product_id: string
          sold_unit_type?: string
          unit_label?: string | null
          unit_price: number
        }
        Update: {
          conversion_factor?: number
          created_at?: string
          delivered_qty?: number
          delivered_total?: never
          id?: string
          line_total?: never
          order_id?: string
          ordered_qty?: number
          owner_id?: string
          product_id?: string
          sold_unit_type?: string
          unit_label?: string | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_order_lines_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "marketplace_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_order_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_orders: {
        Row: {
          app_settled_amount: number
          assigned_at: string | null
          call_note: string
          call_status: string
          called_at: string | null
          called_by: string | null
          cancel_reason: string
          cancelled_at: string | null
          cancelled_by: string | null
          cancelled_by_employee_id: string | null
          cash_handover_id: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          confirmed_by_employee_id: string | null
          created_at: string
          created_by: string | null
          credit_amount: number
          custody_at: string | null
          customer_id: string | null
          delivered_discount_amount: number
          delivered_total_amount: number
          delivery_trip_id: string | null
          discount_amount: number
          driver_cash_amount: number
          due_date: string | null
          external_order_id: string
          handed_over_at: string | null
          id: string
          invoice_type: string
          last_actor_employee_id: string | null
          last_actor_id: string | null
          last_failed_delivery_at: string | null
          loading_sequence: number | null
          notes: string
          order_date: string
          outcome_at: string | null
          owner_id: string
          pick_wave_id: string | null
          posted_at: string | null
          rep_id: string | null
          reschedule_count: number
          reschedule_reason: string
          rescheduled_for: string | null
          route_name: string
          shipped_at: string | null
          source_app: string
          stage: string
          total_amount: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          app_settled_amount?: number
          assigned_at?: string | null
          call_note?: string
          call_status?: string
          called_at?: string | null
          called_by?: string | null
          cancel_reason?: string
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancelled_by_employee_id?: string | null
          cash_handover_id?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          confirmed_by_employee_id?: string | null
          created_at?: string
          created_by?: string | null
          credit_amount?: number
          custody_at?: string | null
          customer_id?: string | null
          delivered_discount_amount?: number
          delivered_total_amount?: number
          delivery_trip_id?: string | null
          discount_amount?: number
          driver_cash_amount?: number
          due_date?: string | null
          external_order_id: string
          handed_over_at?: string | null
          id?: string
          invoice_type?: string
          last_actor_employee_id?: string | null
          last_actor_id?: string | null
          last_failed_delivery_at?: string | null
          loading_sequence?: number | null
          notes?: string
          order_date?: string
          outcome_at?: string | null
          owner_id: string
          pick_wave_id?: string | null
          posted_at?: string | null
          rep_id?: string | null
          reschedule_count?: number
          reschedule_reason?: string
          rescheduled_for?: string | null
          route_name?: string
          shipped_at?: string | null
          source_app: string
          stage?: string
          total_amount?: number
          updated_at?: string
        }
        Update: {
          app_settled_amount?: number
          assigned_at?: string | null
          call_note?: string
          call_status?: string
          called_at?: string | null
          called_by?: string | null
          cancel_reason?: string
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancelled_by_employee_id?: string | null
          cash_handover_id?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          confirmed_by_employee_id?: string | null
          created_at?: string
          created_by?: string | null
          credit_amount?: number
          custody_at?: string | null
          customer_id?: string | null
          delivered_discount_amount?: number
          delivered_total_amount?: number
          delivery_trip_id?: string | null
          discount_amount?: number
          driver_cash_amount?: number
          due_date?: string | null
          external_order_id?: string
          handed_over_at?: string | null
          id?: string
          invoice_type?: string
          last_actor_employee_id?: string | null
          last_actor_id?: string | null
          last_failed_delivery_at?: string | null
          loading_sequence?: number | null
          notes?: string
          order_date?: string
          outcome_at?: string | null
          owner_id?: string
          pick_wave_id?: string | null
          posted_at?: string | null
          rep_id?: string | null
          reschedule_count?: number
          reschedule_reason?: string
          rescheduled_for?: string | null
          route_name?: string
          shipped_at?: string | null
          source_app?: string
          stage?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_orders_cancelled_by_employee_id_fkey"
            columns: ["cancelled_by_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_orders_cash_handover_id_fkey"
            columns: ["cash_handover_id"]
            isOneToOne: false
            referencedRelation: "marketplace_cash_handovers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_orders_confirmed_by_employee_id_fkey"
            columns: ["confirmed_by_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_live_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "marketplace_orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_statement"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "marketplace_orders_delivery_trip_id_fkey"
            columns: ["delivery_trip_id"]
            isOneToOne: false
            referencedRelation: "marketplace_delivery_trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_orders_last_actor_employee_id_fkey"
            columns: ["last_actor_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_orders_pick_wave_id_fkey"
            columns: ["pick_wave_id"]
            isOneToOne: false
            referencedRelation: "marketplace_pick_waves"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_orders_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_pick_waves: {
        Row: {
          created_at: string
          created_by: string | null
          created_by_employee_id: string | null
          id: string
          notes: string
          owner_id: string
          rep_id: string | null
          route_name: string
          source_app: string
          status: string
          updated_at: string
          wave_date: string
          wave_no: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          created_by_employee_id?: string | null
          id?: string
          notes?: string
          owner_id: string
          rep_id?: string | null
          route_name?: string
          source_app: string
          status?: string
          updated_at?: string
          wave_date?: string
          wave_no: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          created_by_employee_id?: string | null
          id?: string
          notes?: string
          owner_id?: string
          rep_id?: string | null
          route_name?: string
          source_app?: string
          status?: string
          updated_at?: string
          wave_date?: string
          wave_no?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_pick_waves_created_by_employee_id_fkey"
            columns: ["created_by_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_pick_waves_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          category: string
          created_at: string
          id: string
          is_read: boolean
          message: string
          owner_id: string
          recipient_user_id: string | null
          severity: string
          target_id: string | null
          target_tab: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          id?: string
          is_read?: boolean
          message: string
          owner_id: string
          recipient_user_id?: string | null
          severity: string
          target_id?: string | null
          target_tab?: string | null
          title: string
        }
        Update: {
          category?: string
          created_at?: string
          id?: string
          is_read?: boolean
          message?: string
          owner_id?: string
          recipient_user_id?: string | null
          severity?: string
          target_id?: string | null
          target_tab?: string | null
          title?: string
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount: number
          created_at: string
          credit_invoice_id: string | null
          customer_id: string | null
          date: string
          id: string
          method: string
          owner_id: string
          rep_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          credit_invoice_id?: string | null
          customer_id?: string | null
          date?: string
          id?: string
          method?: string
          owner_id?: string
          rep_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          credit_invoice_id?: string | null
          customer_id?: string | null
          date?: string
          id?: string
          method?: string
          owner_id?: string
          rep_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_credit_invoice_id_fkey"
            columns: ["credit_invoice_id"]
            isOneToOne: false
            referencedRelation: "credit_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_credit_invoice_id_fkey"
            columns: ["credit_invoice_id"]
            isOneToOne: false
            referencedRelation: "v_credit_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_live_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_statement"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "payments_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_delivery_rep_settings: {
        Row: {
          created_at: string
          created_by: string | null
          custody_limit: number | null
          default_platform: string
          default_route: string
          id: string
          is_delivery_enabled: boolean
          max_daily_orders: number | null
          notes: string
          owner_id: string
          rep_id: string
          sort_order: number
          updated_at: string
          vehicle_plate: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          custody_limit?: number | null
          default_platform?: string
          default_route?: string
          id?: string
          is_delivery_enabled?: boolean
          max_daily_orders?: number | null
          notes?: string
          owner_id?: string
          rep_id: string
          sort_order?: number
          updated_at?: string
          vehicle_plate?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          custody_limit?: number | null
          default_platform?: string
          default_route?: string
          id?: string
          is_delivery_enabled?: boolean
          max_daily_orders?: number | null
          notes?: string
          owner_id?: string
          rep_id?: string
          sort_order?: number
          updated_at?: string
          vehicle_plate?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_delivery_rep_settings_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_sales_settings: {
        Row: {
          created_at: string
          created_by: string | null
          default_cash_prefix: string
          default_credit_due_days: number
          default_credit_prefix: string
          default_delivery_rep_id: string | null
          default_platform: string
          delivery_routes: string[]
          enabled_platforms: string[]
          id: string
          owner_id: string
          require_call_before_confirm: boolean
          require_driver_before_delivery: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          default_cash_prefix?: string
          default_credit_due_days?: number
          default_credit_prefix?: string
          default_delivery_rep_id?: string | null
          default_platform?: string
          delivery_routes?: string[]
          enabled_platforms?: string[]
          id?: string
          owner_id?: string
          require_call_before_confirm?: boolean
          require_driver_before_delivery?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          default_cash_prefix?: string
          default_credit_due_days?: number
          default_credit_prefix?: string
          default_delivery_rep_id?: string | null
          default_platform?: string
          delivery_routes?: string[]
          enabled_platforms?: string[]
          id?: string
          owner_id?: string
          require_call_before_confirm?: boolean
          require_driver_before_delivery?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_sales_settings_default_delivery_rep_id_fkey"
            columns: ["default_delivery_rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      product_categories: {
        Row: {
          created_at: string
          id: string
          name: string
          owner_id: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          owner_id: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          owner_id?: string
          sort_order?: number
        }
        Relationships: []
      }
      product_external_aliases: {
        Row: {
          created_at: string
          external_name: string
          id: string
          normalized_external_name: string
          owner_id: string
          product_id: string
          sold_unit_type: string
          source_app: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          external_name: string
          id?: string
          normalized_external_name: string
          owner_id: string
          product_id: string
          sold_unit_type?: string
          source_app: string
        }
        Update: {
          created_at?: string
          external_name?: string
          id?: string
          normalized_external_name?: string
          owner_id?: string
          product_id?: string
          sold_unit_type?: string
          source_app?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_external_aliases_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          batch_number: string | null
          category: string | null
          expiry_date: string | null
          has_package: boolean
          id: string
          is_active: boolean
          min_stock_alert: number
          name_ar: string
          name_en: string | null
          owner_id: string
          package_cost: number
          package_price: number
          package_unit: string | null
          price: number
          sku: string | null
          sort_order: number
          unit: string | null
          units_per_package: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          batch_number?: string | null
          category?: string | null
          expiry_date?: string | null
          has_package?: boolean
          id?: string
          is_active?: boolean
          min_stock_alert?: number
          name_ar: string
          name_en?: string | null
          owner_id?: string
          package_cost?: number
          package_price?: number
          package_unit?: string | null
          price: number
          sku?: string | null
          sort_order?: number
          unit?: string | null
          units_per_package?: number
          updated_at?: string
        }
        Update: {
          batch_number?: string | null
          category?: string | null
          expiry_date?: string | null
          has_package?: boolean
          id?: string
          is_active?: boolean
          min_stock_alert?: number
          name_ar?: string
          name_en?: string | null
          owner_id?: string
          package_cost?: number
          package_price?: number
          package_unit?: string | null
          price?: number
          sku?: string | null
          sort_order?: number
          unit?: string | null
          units_per_package?: number
          updated_at?: string
        }
        Relationships: []
      }
      rep_custody_entries: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          entry_date: string
          entry_type: string
          id: string
          notes: string
          order_id: string | null
          owner_id: string
          rep_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          entry_date?: string
          entry_type: string
          id?: string
          notes?: string
          order_id?: string | null
          owner_id: string
          rep_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          entry_date?: string
          entry_type?: string
          id?: string
          notes?: string
          order_id?: string | null
          owner_id?: string
          rep_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rep_custody_entries_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "marketplace_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rep_custody_entries_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      reps: {
        Row: {
          created_at: string
          email: string | null
          id: string
          is_active: boolean
          monthly_target: number
          name: string
          notes: string | null
          owner_id: string
          permissions: NonNullable<Json>
          phone: string | null
          user_id: string | null
          username: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          monthly_target?: number
          name: string
          notes?: string | null
          owner_id?: string
          permissions?: NonNullable<Json>
          phone?: string | null
          user_id?: string | null
          username?: string | null
        }
        Update: {
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          monthly_target?: number
          name?: string
          notes?: string | null
          owner_id?: string
          permissions?: NonNullable<Json>
          phone?: string | null
          user_id?: string | null
          username?: string | null
        }
        Relationships: []
      }
      sales_return_lines: {
        Row: {
          avg_cost_snapshot: number
          base_qty: number
          condition: string
          conversion_factor: number
          created_at: string
          id: string
          line_total: number | null
          product_id: string
          qty: number
          return_id: string
          sold_unit_type: string
          unit_label: string | null
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          avg_cost_snapshot?: number
          base_qty?: number
          condition: string
          conversion_factor?: number
          created_at?: string
          id?: string
          line_total?: never
          product_id: string
          qty: number
          return_id: string
          sold_unit_type?: string
          unit_label?: string | null
          unit_price: number
        }
        Update: {
          avg_cost_snapshot?: number
          base_qty?: number
          condition?: string
          conversion_factor?: number
          created_at?: string
          id?: string
          line_total?: never
          product_id?: string
          qty?: number
          return_id?: string
          sold_unit_type?: string
          unit_label?: string | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "sales_return_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_return_lines_return_id_fkey"
            columns: ["return_id"]
            isOneToOne: false
            referencedRelation: "sales_returns"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_returns: {
        Row: {
          created_at: string
          customer_id: string
          id: string
          invoice_id: string | null
          invoice_type: string | null
          notes: string | null
          owner_id: string
          refund_method: string
          rep_id: string | null
          return_date: string
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_id: string
          id?: string
          invoice_id?: string | null
          invoice_type?: string | null
          notes?: string | null
          owner_id: string
          refund_method: string
          rep_id?: string | null
          return_date?: string
          total_amount?: number
        }
        Update: {
          created_at?: string
          customer_id?: string
          id?: string
          invoice_id?: string | null
          invoice_type?: string | null
          notes?: string | null
          owner_id?: string
          refund_method?: string
          rep_id?: string | null
          return_date?: string
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "sales_returns_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_returns_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_live_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "sales_returns_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_statement"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "sales_returns_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          avg_cost_snapshot: number | null
          batch_number: string | null
          created_at: string
          created_by: string | null
          expiry_date: string | null
          id: string
          movement_type: string
          notes: string | null
          owner_id: string
          product_id: string
          qty: number
          reference_id: string | null
          reference_type: string | null
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          avg_cost_snapshot?: number | null
          batch_number?: string | null
          created_at?: string
          created_by?: string | null
          expiry_date?: string | null
          id?: string
          movement_type: string
          notes?: string | null
          owner_id: string
          product_id: string
          qty: number
          reference_id?: string | null
          reference_type?: string | null
          unit_cost?: number
        }
        Update: {
          avg_cost_snapshot?: number | null
          batch_number?: string | null
          created_at?: string
          created_by?: string | null
          expiry_date?: string | null
          id?: string
          movement_type?: string
          notes?: string | null
          owner_id?: string
          product_id?: string
          qty?: number
          reference_id?: string | null
          reference_type?: string | null
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_payments: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          id: string
          method: string | null
          notes: string | null
          owner_id: string
          payment_date: string
          reference: string | null
          supplier_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          id?: string
          method?: string | null
          notes?: string | null
          owner_id?: string
          payment_date?: string
          reference?: string | null
          supplier_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          id?: string
          method?: string | null
          notes?: string | null
          owner_id?: string
          payment_date?: string
          reference?: string | null
          supplier_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "supplier_payments_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_purchase_lines: {
        Row: {
          base_qty: number
          batch_number: string | null
          conversion_factor: number
          created_at: string
          expiry_date: string | null
          id: string
          line_total: number | null
          owner_id: string
          product_id: string
          purchase_id: string
          qty: number
          sold_unit_type: string
          unit_cost: number
          unit_label: string | null
        }
        ComputedFields: never
        Insert: {
          base_qty?: number
          batch_number?: string | null
          conversion_factor?: number
          created_at?: string
          expiry_date?: string | null
          id?: string
          line_total?: never
          owner_id?: string
          product_id: string
          purchase_id: string
          qty: number
          sold_unit_type?: string
          unit_cost: number
          unit_label?: string | null
        }
        Update: {
          base_qty?: number
          batch_number?: string | null
          conversion_factor?: number
          created_at?: string
          expiry_date?: string | null
          id?: string
          line_total?: never
          owner_id?: string
          product_id?: string
          purchase_id?: string
          qty?: number
          sold_unit_type?: string
          unit_cost?: number
          unit_label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "supplier_purchase_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_purchase_lines_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "supplier_purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_purchases: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          invoice_no: string | null
          notes: string | null
          owner_id: string
          payment_type: string
          purchase_date: string
          supplier_id: string
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          invoice_no?: string | null
          notes?: string | null
          owner_id?: string
          payment_type?: string
          purchase_date?: string
          supplier_id: string
          total_amount: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          invoice_no?: string | null
          notes?: string | null
          owner_id?: string
          payment_type?: string
          purchase_date?: string
          supplier_id?: string
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "supplier_purchases_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_return_lines: {
        Row: {
          avg_cost_snapshot: number
          created_at: string
          id: string
          line_total: number | null
          owner_id: string
          product_id: string
          qty: number
          return_id: string
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          avg_cost_snapshot?: number
          created_at?: string
          id?: string
          line_total?: never
          owner_id?: string
          product_id: string
          qty: number
          return_id: string
          unit_cost: number
        }
        Update: {
          avg_cost_snapshot?: number
          created_at?: string
          id?: string
          line_total?: never
          owner_id?: string
          product_id?: string
          qty?: number
          return_id?: string
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "supplier_return_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_return_lines_return_id_fkey"
            columns: ["return_id"]
            isOneToOne: false
            referencedRelation: "supplier_returns"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_returns: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          owner_id: string
          purchase_id: string | null
          return_date: string
          settlement_method: string
          supplier_id: string
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          owner_id?: string
          purchase_id?: string | null
          return_date?: string
          settlement_method: string
          supplier_id: string
          total_amount?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          owner_id?: string
          purchase_id?: string | null
          return_date?: string
          settlement_method?: string
          supplier_id?: string
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "supplier_returns_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "supplier_purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_returns_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string
          notes: string | null
          opening_balance: number
          owner_id: string
          phone: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          opening_balance?: number
          owner_id?: string
          phone?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          opening_balance?: number
          owner_id?: string
          phone?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          is_active: boolean
          owner_id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          is_active?: boolean
          owner_id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
          username?: string | null
        }
        Update: {
          created_at?: string
          is_active?: boolean
          owner_id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
          username?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      v_credit_invoices: {
        Row: {
          amount: number | null
          created_at: string | null
          customer_id: string | null
          date: string | null
          discount_amount: number | null
          due_date: string | null
          external_order_id: string | null
          id: string | null
          invoice_no: string | null
          item: string | null
          linked_payments: number | null
          owner_id: string | null
          paid: number | null
          remaining: number | null
          rep_id: string | null
          source_app: string | null
          status: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "credit_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_live_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "credit_invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "v_customer_statement"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "credit_invoices_rep_id_fkey"
            columns: ["rep_id"]
            isOneToOne: false
            referencedRelation: "reps"
            referencedColumns: ["id"]
          },
        ]
      }
      v_customer_live_balances: {
        Row: {
          credit_invoices: number | null
          credit_limit: number | null
          credit_returns: number | null
          customer_id: string | null
          down_payments: number | null
          linked_payments: number | null
          live_balance: number | null
          opening_balance: number | null
          owner_id: string | null
          pooled_after_opening: number | null
          remaining_opening_balance: number | null
          unlinked_payments: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_customer_statement: {
        Row: {
          cash_tot: number | null
          credit_returns: number | null
          credit_tot: number | null
          customer: string | null
          customer_id: string | null
          opening_balance: number | null
          owner_id: string | null
          pay_tot: number | null
          phone: string | null
          remaining: number | null
          remaining_opening_balance: number | null
          reps_list: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_customer_transactions: {
        Row: {
          amount: number | null
          created_at: string | null
          customer_id: string | null
          description: string | null
          id: string | null
          invoice_id: string | null
          invoice_type: string | null
          kind: string | null
          owner_id: string | null
          payment_id: string | null
          ref: string | null
          tx_date: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_supplier_transactions: {
        Row: {
          amount: number | null
          created_at: string | null
          description: string | null
          id: string | null
          kind: string | null
          owner_id: string | null
          payment_type: string | null
          ref: string | null
          reference_id: string | null
          reference_type: string | null
          supplier_id: string | null
          tx_date: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      accountant_post_custody_orders: {
        Args: { p_employee_id?: string; p_order_ids: string[] }
        Returns: number
      }
      adjust_stock: {
        Args: { p_notes?: string; p_product_id: string; p_qty_delta: number }
        Returns: string
      }
      assign_orders_to_loading: {
        Args: {
          p_employee_id?: string
          p_order_ids: string[]
          p_rep_id?: string
          p_route_name?: string
          p_trip_id?: string
          p_wave_id?: string
        }
        Returns: number
      }
      cancel_marketplace_order: {
        Args: { p_employee_id?: string; p_order_id: string; p_reason?: string }
        Returns: boolean
      }
      cashflow_series: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          income: number
          outcome: number
          tx_date: string
        }[]
      }
      confirm_marketplace_order: {
        Args: { p_employee_id?: string; p_order_id: string }
        Returns: boolean
      }
      confirm_marketplace_orders: {
        Args: { p_employee_id?: string; p_order_ids: string[] }
        Returns: number
      }
      create_manager_cash_handover: {
        Args: {
          p_employee_id?: string
          p_handover_date?: string
          p_notes?: string
          p_order_ids?: string[]
          p_rep_id: string
        }
        Returns: string
      }
      create_marketplace_pick_wave: {
        Args: {
          p_employee_id?: string
          p_notes?: string
          p_order_ids?: string[]
          p_rep_id?: string
          p_route_name?: string
          p_source_app?: string
          p_wave_date?: string
        }
        Returns: string
      }
      create_or_update_delivery_trip: {
        Args: {
          p_employee_id?: string
          p_notes?: string
          p_order_ids?: string[]
          p_rep_id?: string
          p_route_name?: string
          p_status?: string
          p_trip_date?: string
          p_trip_id?: string
          p_vehicle_plate?: string
          p_wave_id?: string
        }
        Returns: string
      }
      current_owner_id: { Args: Record<PropertyKey, never>; Returns: string }
      current_role_name: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["app_role"]
      }
      customer_statement: {
        Args: { p_customer_id: string; p_from?: string; p_to?: string }
        Returns: {
          balance: number
          credit: number
          debit: number
          description: string
          invoice_id: string
          invoice_type: string
          payment_id: string
          ref: string
          row_no: number
          tx_date: string
          tx_type: string
        }[]
      }
      delete_cash_invoice: { Args: { p_id: string }; Returns: undefined }
      delete_credit_invoice: { Args: { p_id: string }; Returns: undefined }
      delete_marketplace_order: {
        Args: { p_order_id: string }
        Returns: number
      }
      delete_sales_return: { Args: { p_id: string }; Returns: undefined }
      delete_supplier_purchase: { Args: { p_id: string }; Returns: undefined }
      delete_supplier_return: { Args: { p_id: string }; Returns: undefined }
      get_current_rep_id: { Args: Record<PropertyKey, never>; Returns: string }
      get_current_rep_owner_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_manager_id: { Args: Record<PropertyKey, never>; Returns: string }
      get_operational_alerts: {
        Args: Record<PropertyKey, never>
        Returns: {
          alert_key: string
          category: string
          count: number
          message: string
          severity: string
          target_id: string
          target_tab: string
          title: string
        }[]
      }
      is_manager: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_rep_user: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_sales_rep: { Args: Record<PropertyKey, never>; Returns: boolean }
      kpi_summary: { Args: { p_from?: string; p_to?: string }; Returns: Json }
      mark_notifications_read: { Args: { p_ids?: string[] }; Returns: number }
      monthly_payroll_summary: {
        Args: { p_month: number; p_year: number }
        Returns: {
          absent_days: number
          active_loan_balance: number
          base_salary: number
          bonuses_total: number
          deductions_total: number
          employee_id: string
          full_name: string
          job_title: string
          late_days: number
          net_salary: number
          overtime_total: number
          phone: string
          present_days: number
          suggested_loan_deduction: number
          total_late_minutes: number
          total_overtime_hours: number
        }[]
      }
      monthly_payroll_summary_v2: {
        Args: { p_month: number; p_year: number }
        Returns: {
          absent_days: number
          active_loan_balance: number
          base_salary: number
          bonuses_total: number
          deductions_total: number
          department: string
          employee_id: string
          excused_days: number
          full_name: string
          is_paid: boolean
          job_title: string
          late_days: number
          net_salary: number
          overtime_total: number
          paid_amount: number
          paid_date: string
          payment_method: string
          phone: string
          present_days: number
          sahra_count: number
          suggested_loan_deduction: number
          total_late_minutes: number
        }[]
      }
      process_sales_return: {
        Args: { p_lines: Json; p_return: Json }
        Returns: string
      }
      product_atp: {
        Args: { p_owner_id: string; p_product_id: string }
        Returns: number
      }
      product_avg_cost: {
        Args: { p_owner_id: string; p_product_id: string }
        Returns: number
      }
      product_consumption_summary: {
        Args: { p_from: string; p_product_id: string; p_to: string }
        Returns: {
          avg_unit_price: number
          invoice_count: number
          total_qty: number
          total_revenue: number
          unique_customers: number
        }[]
      }
      product_customer_breakdown: {
        Args: { p_from: string; p_product_id: string; p_to: string }
        Returns: {
          customer_id: string
          customer_name: string
          customer_phone: string
          last_purchase_date: string
          order_count: number
          rep_name: string
          share_pct: number
          total_qty: number
          total_revenue: number
        }[]
      }
      product_on_hand: {
        Args: { p_owner_id: string; p_product_id: string }
        Returns: number
      }
      product_reserved_qty: {
        Args: { p_owner_id: string; p_product_id: string }
        Returns: number
      }
      product_sales_history: {
        Args: { p_from: string; p_product_id: string; p_to: string }
        Returns: {
          customer_id: string
          customer_name: string
          invoice_id: string
          invoice_no: string
          invoice_type: string
          line_total: number
          qty: number
          rep_name: string
          tx_date: string
          unit_price: number
        }[]
      }
      product_stock_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          avg_cost: number
          category: string
          is_active: boolean
          name_ar: string
          name_en: string
          on_hand: number
          price: number
          product_id: string
          sku: string
          stock_value: number
          unit: string
        }[]
      }
      product_stock_summary_v2: {
        Args: Record<PropertyKey, never>
        Returns: {
          alert_status: string
          avg_cost: number
          batch_number: string
          category: string
          days_to_expiry: number
          expiry_date: string
          is_active: boolean
          min_stock_alert: number
          name_ar: string
          name_en: string
          on_hand: number
          price: number
          product_id: string
          sku: string
          stock_value: number
          unit: string
        }[]
      }
      product_stock_summary_v3: {
        Args: Record<PropertyKey, never>
        Returns: {
          alert_status: string
          available_qty: number
          avg_cost: number
          batch_number: string
          category: string
          days_to_expiry: number
          expiry_date: string
          has_package: boolean
          is_active: boolean
          min_stock_alert: number
          name_ar: string
          name_en: string
          on_hand: number
          package_price: number
          package_unit: string
          price: number
          product_id: string
          reserved_qty: number
          sku: string
          stock_value: number
          unit: string
          units_per_package: number
        }[]
      }
      provision_user_role: { Args: { p_user_id: string }; Returns: undefined }
      receivables_aging: {
        Args: { p_as_of?: string }
        Returns: {
          amount: number
          bucket: string
        }[]
      }
      receive_stock:
        | {
            Args: {
              p_notes?: string
              p_product_id: string
              p_qty: number
              p_reference?: string
              p_unit_cost: number
            }
            Returns: string
          }
        | {
            Args: {
              p_batch_number?: string
              p_expiry_date?: string
              p_notes?: string
              p_product_id: string
              p_qty: number
              p_reference?: string
              p_unit_cost: number
            }
            Returns: string
          }
      record_delivery_outcome_to_custody: {
        Args: {
          p_app_settled?: number
          p_driver_cash?: number
          p_employee_id?: string
          p_lines?: Json
          p_order_id: string
        }
        Returns: string
      }
      record_marketplace_order_call: {
        Args: {
          p_call_note?: string
          p_call_status: string
          p_employee_id?: string
          p_order_id: string
        }
        Returns: boolean
      }
      reorder_loading_orders: {
        Args: { p_order_ids: string[] }
        Returns: number
      }
      rep_can_read_invoice: {
        Args: { p_invoice_id: string; p_invoice_type: string }
        Returns: boolean
      }
      rep_can_reference_credit_invoice: {
        Args: { p_invoice_id: string }
        Returns: boolean
      }
      rep_can_reference_customer: {
        Args: { p_customer_id: string }
        Returns: boolean
      }
      rep_can_write_for: {
        Args: { p_customer_id: string; p_rep_id: string }
        Returns: boolean
      }
      rep_directory: {
        Args: Record<PropertyKey, never>
        Returns: {
          cash_count: number
          cash_total: number
          collected_total: number
          created_at: string
          credit_count: number
          credit_total: number
          customers_count: number
          email: string
          is_active: boolean
          is_linked: boolean
          last_activity: string
          month_collected: number
          month_sales: number
          monthly_target: number
          name: string
          notes: string
          outstanding_total: number
          overdue_count: number
          phone: string
          rep_id: string
        }[]
      }
      rep_has_permission: { Args: { p_key: string }; Returns: boolean }
      reschedule_marketplace_order: {
        Args: {
          p_employee_id?: string
          p_order_id: string
          p_reason?: string
          p_rescheduled_for: string
        }
        Returns: undefined
      }
      resolve_line_packaging: {
        Args: {
          p_product_id: string
          p_sold_unit_type?: string
          p_unit_label?: string
        }
        Returns: {
          conversion_factor: number
          sold_unit_type: string
          unit_label: string
        }[]
      }
      save_cash_invoice: {
        Args: { p_invoice: Json; p_lines: Json }
        Returns: string
      }
      save_cash_invoice_v2: {
        Args: { p_invoice: Json; p_lines: Json }
        Returns: string
      }
      save_credit_invoice: {
        Args: { p_invoice: Json; p_lines: Json; p_manager_override?: boolean }
        Returns: string
      }
      save_employee_profile: {
        Args: {
          p_address?: string
          p_base_salary?: number
          p_department?: string
          p_emergency_contact_name?: string
          p_emergency_contact_phone?: string
          p_employee_id?: string
          p_employment_type?: string
          p_full_name: string
          p_hire_date?: string
          p_is_active?: boolean
          p_is_sales_rep?: boolean
          p_job_title?: string
          p_monthly_target?: number
          p_national_id?: string
          p_notes?: string
          p_payment_method?: string
          p_phone?: string
          p_rep_id?: string
          p_shift_end?: string
          p_shift_start?: string
          p_termination_date?: string
        }
        Returns: {
          employee_id: string
          rep_id: string
        }[]
      }
      save_sales_return: {
        Args: { p_lines: Json; p_return: Json }
        Returns: string
      }
      save_supplier_purchase: {
        Args: { p_lines: Json; p_purchase: Json }
        Returns: string
      }
      save_supplier_return: {
        Args: { p_lines: Json; p_return: Json }
        Returns: string
      }
      settle_monthly_payroll: {
        Args: {
          p_month: number
          p_notes?: string
          p_payment_method?: string
          p_tx_date?: string
          p_year: number
        }
        Returns: {
          expense_id: string
          settled_count: number
          total_net_paid: number
        }[]
      }
      start_orders_delivery: {
        Args: {
          p_employee_id?: string
          p_order_ids: string[]
          p_trip_id?: string
        }
        Returns: number
      }
      stock_alerts_summary: { Args: Record<PropertyKey, never>; Returns: Json }
      stock_movement_history: {
        Args: { p_from?: string; p_product_id?: string; p_to?: string }
        Returns: {
          avg_cost_snapshot: number
          created_at: string
          id: string
          movement_type: string
          notes: string
          product_id: string
          product_name: string
          qty: number
          reference_id: string
          reference_type: string
          unit_cost: number
        }[]
      }
      stock_valuation: {
        Args: Record<PropertyKey, never>
        Returns: {
          avg_cost: number
          category: string
          name_ar: string
          on_hand: number
          product_id: string
          stock_value: number
          unit: string
        }[]
      }
      supplier_statement: {
        Args: { p_from?: string; p_supplier_id: string; p_to?: string }
        Returns: {
          balance: number
          credit: number
          debit: number
          description: string
          ref: string
          reference_id: string
          reference_type: string
          row_no: number
          tx_date: string
          tx_type: string
        }[]
      }
      unpaid_credit_invoices_list: {
        Args: Record<PropertyKey, never>
        Returns: {
          customer_id: string
          customer_name: string
          customer_phone: string
          days_diff: number
          due_date: string
          invoice_date: string
          invoice_id: string
          invoice_no: string
          is_overdue: boolean
          paid_amount: number
          remaining_amount: number
          rep_id: string
          rep_name: string
          status: string
          total_amount: number
        }[]
      }
      validate_marketplace_employee: {
        Args: { p_employee_id: string; p_owner_id: string }
        Returns: string
      }
    }
    Enums: {
      app_role: "manager" | "sales_rep"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["manager", "sales_rep"],
    },
  },
} as const
