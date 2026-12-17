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
      account_access_regions: {
        Row: {
          checked_at: string
          country_code: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          country_code: string
          user_id: string
        }
        Update: {
          checked_at?: string
          country_code?: string
          user_id?: string
        }
        Relationships: []
      }
      account_verification_badges: {
        Row: {
          user_id: string
          verified_at: string
        }
        ComputedFields: never
        Insert: {
          user_id: string
          verified_at?: string
        }
        Update: {
          user_id?: string
          verified_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_verification_badges_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      account_verification_requests: {
        Row: {
          category: string
          evidence_url: string
          explanation: string
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          submitted_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          evidence_url: string
          explanation: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_at?: string
          user_id: string
        }
        Update: {
          category?: string
          evidence_url?: string
          explanation?: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_verification_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      adult_verifications: {
        Row: {
          country: string | null
          created_at: string
          document_path: string | null
          document_type: string | null
          id: string | null
          id_date_of_birth: string | null
          rejection_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          selfie_path: string | null
          status: string
          submitted_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          country?: string | null
          created_at?: string
          document_path?: string | null
          document_type?: string | null
          id?: string | null
          id_date_of_birth?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          selfie_path?: string | null
          status?: string
          submitted_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          country?: string | null
          created_at?: string
          document_path?: string | null
          document_type?: string | null
          id?: string | null
          id_date_of_birth?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          selfie_path?: string | null
          status?: string
          submitted_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      age_verifications: {
        Row: {
          country: string | null
          created_at: string
          document_path: string | null
          document_type: string | null
          id: string | null
          id_date_of_birth: string | null
          rejection_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          selfie_path: string | null
          status: string
          submitted_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          country?: string | null
          created_at?: string
          document_path?: string | null
          document_type?: string | null
          id?: string | null
          id_date_of_birth?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          selfie_path?: string | null
          status?: string
          submitted_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          country?: string | null
          created_at?: string
          document_path?: string | null
          document_type?: string | null
          id?: string | null
          id_date_of_birth?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          selfie_path?: string | null
          status?: string
          submitted_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_messages: {
        Row: {
          content: string
          created_at: string
          id: string
          role: string
          thread_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: string
          role: string
          thread_id: string
          user_id?: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          role?: string
          thread_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "ai_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_threads: {
        Row: {
          created_at: string
          id: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          id: number
          is_maintenance: boolean | null
          maintenance_message: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          id?: number
          is_maintenance?: boolean | null
          maintenance_message?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: number
          is_maintenance?: boolean | null
          maintenance_message?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      banned_users: {
        Row: {
          auto: boolean
          banned_at: string
          banned_by: string | null
          created_at: string
          expires_at: string | null
          id: string
          is_permanent: boolean
          kind: string
          reason: string | null
          report_count: number | null
          user_id: string | null
          username: string
        }
        ComputedFields: never
        Insert: {
          auto?: boolean
          banned_at?: string
          banned_by?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          is_permanent?: boolean
          kind?: string
          reason?: string | null
          report_count?: number | null
          user_id?: string | null
          username: string
        }
        Update: {
          auto?: boolean
          banned_at?: string
          banned_by?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          is_permanent?: boolean
          kind?: string
          reason?: string | null
          report_count?: number | null
          user_id?: string | null
          username?: string
        }
        Relationships: []
      }
      banned_words: {
        Row: {
          created_at: string
          id: string
          severity: string
          word: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          severity?: string
          word: string
        }
        Update: {
          created_at?: string
          id?: string
          severity?: string
          word?: string
        }
        Relationships: []
      }
      beta_features: {
        Row: {
          enabled: boolean
          feature_name: string
          id: string
          tested_by: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          feature_name: string
          id?: string
          tested_by?: string | null
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          feature_name?: string
          id?: string
          tested_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      blocked_users: {
        Row: {
          blocked_username: string
          blocker_id: string
          blocker_username: string
          created_at: string
          id: string
        }
        ComputedFields: never
        Insert: {
          blocked_username: string
          blocker_id: string
          blocker_username: string
          created_at?: string
          id?: string
        }
        Update: {
          blocked_username?: string
          blocker_id?: string
          blocker_username?: string
          created_at?: string
          id?: string
        }
        Relationships: []
      }
      bot_accounts: {
        Row: {
          created_at: string
          handle: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          handle: string
          user_id: string
        }
        Update: {
          created_at?: string
          handle?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bot_accounts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      browser_bookmarks: {
        Row: {
          created_at: string
          id: string
          title: string
          url: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          title?: string
          url: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          title?: string
          url?: string
          user_id?: string
        }
        Relationships: []
      }
      browser_history: {
        Row: {
          created_at: string
          id: string
          query: string | null
          url: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          query?: string | null
          url?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          query?: string | null
          url?: string | null
          user_id?: string
        }
        Relationships: []
      }
      christmas_live_event: {
        Row: {
          created_at: string
          ends_at_time: string
          event_day: number
          event_end_day: number
          event_month: number
          id: string
          recurs_yearly: boolean
          slug: string
          starts_at_time: string
          tagline: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ends_at_time?: string
          event_day?: number
          event_end_day?: number
          event_month?: number
          id?: string
          recurs_yearly?: boolean
          slug: string
          starts_at_time?: string
          tagline?: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          ends_at_time?: string
          event_day?: number
          event_end_day?: number
          event_month?: number
          id?: string
          recurs_yearly?: boolean
          slug?: string
          starts_at_time?: string
          tagline?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      coin_cashouts: {
        Row: {
          amount_cents: number
          coins: number
          created_at: string
          diamonds: number
          id: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          coins: number
          created_at?: string
          diamonds: number
          id?: string
          status?: string
          user_id: string
        }
        Update: {
          amount_cents?: number
          coins?: number
          created_at?: string
          diamonds?: number
          id?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coin_cashouts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      coin_purchases: {
        Row: {
          amount_cents: number
          coins: number
          created_at: string
          id: string
          pack_id: string
          paid_at: string | null
          status: string
          stripe_session_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          coins: number
          created_at?: string
          id?: string
          pack_id: string
          paid_at?: string | null
          status?: string
          stripe_session_id?: string | null
          user_id: string
        }
        Update: {
          amount_cents?: number
          coins?: number
          created_at?: string
          id?: string
          pack_id?: string
          paid_at?: string | null
          status?: string
          stripe_session_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coin_purchases_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      coin_venmo_orders: {
        Row: {
          admin_note: string | null
          amount_cents: number
          coins: number
          created_at: string
          id: string
          pack_id: string
          payer_handle: string | null
          reference_code: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
          user_id: string
          venmo_note: string | null
        }
        ComputedFields: never
        Insert: {
          admin_note?: string | null
          amount_cents: number
          coins: number
          created_at?: string
          id?: string
          pack_id: string
          payer_handle?: string | null
          reference_code: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id: string
          venmo_note?: string | null
        }
        Update: {
          admin_note?: string | null
          amount_cents?: number
          coins?: number
          created_at?: string
          id?: string
          pack_id?: string
          payer_handle?: string | null
          reference_code?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          venmo_note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "coin_venmo_orders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comment_likes: {
        Row: {
          comment_id: string
          created_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          comment_id: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          comment_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comment_likes_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
        ]
      }
      comments: {
        Row: {
          banned_by: string | null
          body: string
          created_at: string
          gif_credit: string | null
          gif_url: string | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          parent_id: string | null
          user_id: string | null
          username: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          body: string
          created_at?: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          parent_id?: string | null
          user_id?: string | null
          username: string
          video_id: string
        }
        Update: {
          banned_by?: string | null
          body?: string
          created_at?: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          parent_id?: string | null
          user_id?: string | null
          username?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      connected_accounts: {
        Row: {
          connected_at: string
          id: string
          identifier: string | null
          provider: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string
          id?: string
          identifier?: string | null
          provider: string
          user_id: string
        }
        Update: {
          connected_at?: string
          id?: string
          identifier?: string | null
          provider?: string
          user_id?: string
        }
        Relationships: []
      }
      country_test_mode: {
        Row: {
          mode: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          mode?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          mode?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      creator_fund_earnings: {
        Row: {
          amount: number
          created_at: string
          earnings: number
          id: string
          milestone_views: number
          user_id: string
          video_id: string | null
          views: number
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          earnings?: number
          id?: string
          milestone_views: number
          user_id: string
          video_id?: string | null
          views?: number
        }
        Update: {
          amount?: number
          created_at?: string
          earnings?: number
          id?: string
          milestone_views?: number
          user_id?: string
          video_id?: string | null
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "creator_fund_earnings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_fund_earnings_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_member_posts: {
        Row: {
          caption: string
          created_at: string
          creator_id: string
          environment: string
          id: string
          media_path: string
          media_type: string
        }
        ComputedFields: never
        Insert: {
          caption?: string
          created_at?: string
          creator_id: string
          environment: string
          id?: string
          media_path: string
          media_type: string
        }
        Update: {
          caption?: string
          created_at?: string
          creator_id?: string
          environment?: string
          id?: string
          media_path?: string
          media_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_member_posts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_memberships: {
        Row: {
          cancel_at_period_end: boolean
          creator_id: string
          environment: string
          id: string
          paid_until: string | null
          status: string
          stripe_customer_id: string
          stripe_subscription_id: string
          subscriber_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean
          creator_id: string
          environment: string
          id?: string
          paid_until?: string | null
          status: string
          stripe_customer_id: string
          stripe_subscription_id: string
          subscriber_id: string
          updated_at?: string
        }
        Update: {
          cancel_at_period_end?: boolean
          creator_id?: string
          environment?: string
          id?: string
          paid_until?: string | null
          status?: string
          stripe_customer_id?: string
          stripe_subscription_id?: string
          subscriber_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_memberships_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_memberships_subscriber_id_fkey"
            columns: ["subscriber_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_subscription_settings: {
        Row: {
          creator_id: string
          currency: string
          enabled: boolean
          monthly_price_cents: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          creator_id: string
          currency?: string
          enabled?: boolean
          monthly_price_cents?: number | null
          updated_at?: string
        }
        Update: {
          creator_id?: string
          currency?: string
          enabled?: boolean
          monthly_price_cents?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_subscription_settings_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      dating_blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
          id: string
        }
        ComputedFields: never
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
          id?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
          id?: string
        }
        Relationships: []
      }
      dating_matches: {
        Row: {
          created_at: string
          id: string
          user_a: string
          user_b: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          user_a: string
          user_b: string
        }
        Update: {
          created_at?: string
          id?: string
          user_a?: string
          user_b?: string
        }
        Relationships: []
      }
      dating_messages: {
        Row: {
          banned_by: string | null
          body: string
          created_at: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          match_id: string
          sender_id: string
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          body: string
          created_at?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          match_id: string
          sender_id: string
        }
        Update: {
          banned_by?: string | null
          body?: string
          created_at?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          match_id?: string
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dating_messages_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "dating_matches"
            referencedColumns: ["id"]
          },
        ]
      }
      dating_profiles: {
        Row: {
          age: number
          banned_by: string | null
          bio: string
          city: string
          created_at: string
          display_name: string
          gender: string
          handle: string
          height: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          interested_in: string
          interests: string[]
          job_title: string
          looking_for: string
          paused: boolean
          photos: string[]
          prompts: NonNullable<Json>
          school: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          age: number
          banned_by?: string | null
          bio?: string
          city?: string
          created_at?: string
          display_name: string
          gender?: string
          handle: string
          height?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          interested_in?: string
          interests?: string[]
          job_title?: string
          looking_for?: string
          paused?: boolean
          photos?: string[]
          prompts?: NonNullable<Json>
          school?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          age?: number
          banned_by?: string | null
          bio?: string
          city?: string
          created_at?: string
          display_name?: string
          gender?: string
          handle?: string
          height?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          interested_in?: string
          interests?: string[]
          job_title?: string
          looking_for?: string
          paused?: boolean
          photos?: string[]
          prompts?: NonNullable<Json>
          school?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      dating_swipes: {
        Row: {
          action: string
          created_at: string
          from_user_id: string
          id: string
          note: string | null
          to_user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          from_user_id: string
          id?: string
          note?: string | null
          to_user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          from_user_id?: string
          id?: string
          note?: string | null
          to_user_id?: string
        }
        Relationships: []
      }
      deleted_content: {
        Row: {
          deleted_at: string
          deleted_by: string | null
          id: string
          reason: string | null
          row_data: NonNullable<Json>
          row_id: string | null
          table_name: string
        }
        ComputedFields: never
        Insert: {
          deleted_at?: string
          deleted_by?: string | null
          id?: string
          reason?: string | null
          row_data: NonNullable<Json>
          row_id?: string | null
          table_name: string
        }
        Update: {
          deleted_at?: string
          deleted_by?: string | null
          id?: string
          reason?: string | null
          row_data?: NonNullable<Json>
          row_id?: string | null
          table_name?: string
        }
        Relationships: []
      }
      diamond_exchanges: {
        Row: {
          coins: number
          created_at: string
          diamonds: number
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          coins: number
          created_at?: string
          diamonds: number
          id?: string
          user_id: string
        }
        Update: {
          coins?: number
          created_at?: string
          diamonds?: number
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "diamond_exchanges_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      direct_messages: {
        Row: {
          banned_by: string | null
          created_at: string
          deleted_at: string | null
          deleted_by_recipient: boolean | null
          deleted_by_sender: boolean | null
          from_id: string | null
          from_username: string
          gif_credit: string | null
          gif_url: string | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          is_view_once: boolean | null
          media_caption: string | null
          media_duration: number | null
          media_has_coolerup_watermark: boolean | null
          media_has_external_watermark: boolean | null
          media_thumbnail: string | null
          media_type: string | null
          media_url: string | null
          media_video_id: string | null
          media_video_url: string | null
          media_watermark_type: string | null
          message: string
          reply_to_message_id: string | null
          to_id: string | null
          to_username: string
          view_once: boolean | null
          view_once_expires_at: string | null
          view_once_opened_at: string | null
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by_recipient?: boolean | null
          deleted_by_sender?: boolean | null
          from_id?: string | null
          from_username: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_view_once?: boolean | null
          media_caption?: string | null
          media_duration?: number | null
          media_has_coolerup_watermark?: boolean | null
          media_has_external_watermark?: boolean | null
          media_thumbnail?: string | null
          media_type?: string | null
          media_url?: string | null
          media_video_id?: string | null
          media_video_url?: string | null
          media_watermark_type?: string | null
          message: string
          reply_to_message_id?: string | null
          to_id?: string | null
          to_username: string
          view_once?: boolean | null
          view_once_expires_at?: string | null
          view_once_opened_at?: string | null
        }
        Update: {
          banned_by?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by_recipient?: boolean | null
          deleted_by_sender?: boolean | null
          from_id?: string | null
          from_username?: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_view_once?: boolean | null
          media_caption?: string | null
          media_duration?: number | null
          media_has_coolerup_watermark?: boolean | null
          media_has_external_watermark?: boolean | null
          media_thumbnail?: string | null
          media_type?: string | null
          media_url?: string | null
          media_video_id?: string | null
          media_video_url?: string | null
          media_watermark_type?: string | null
          message?: string
          reply_to_message_id?: string | null
          to_id?: string | null
          to_username?: string
          view_once?: boolean | null
          view_once_expires_at?: string | null
          view_once_opened_at?: string | null
        }
        Relationships: []
      }
      event_reminders: {
        Row: {
          created_at: string
          event_id: string
          going: boolean
          id: string
          remind: boolean
          reminded_day_before: boolean
          reminded_half_hour: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          going?: boolean
          id?: string
          remind?: boolean
          reminded_day_before?: boolean
          reminded_half_hour?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          event_id?: string
          going?: boolean
          id?: string
          remind?: boolean
          reminded_day_before?: boolean
          reminded_half_hour?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_reminders_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "christmas_live_event"
            referencedColumns: ["id"]
          },
        ]
      }
      follow_requests: {
        Row: {
          created_at: string
          id: string
          requester_id: string
          requester_username: string
          status: string
          target_id: string
          target_username: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          requester_id: string
          requester_username: string
          status?: string
          target_id: string
          target_username: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          requester_id?: string
          requester_username?: string
          status?: string
          target_id?: string
          target_username?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "follow_requests_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      follower_rewards: {
        Row: {
          claimed: boolean
          created_at: string
          follower_count: number
          id: string
          notified: boolean
          paid_at: string | null
          paid_by: string | null
          payout_method: string | null
          payout_note: string | null
          payout_requested_at: string | null
          payout_venmo_handle: string | null
          reward_amount: number
          user_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          claimed?: boolean
          created_at?: string
          follower_count?: number
          id?: string
          notified?: boolean
          paid_at?: string | null
          paid_by?: string | null
          payout_method?: string | null
          payout_note?: string | null
          payout_requested_at?: string | null
          payout_venmo_handle?: string | null
          reward_amount?: number
          user_id: string
          username?: string | null
        }
        Update: {
          claimed?: boolean
          created_at?: string
          follower_count?: number
          id?: string
          notified?: boolean
          paid_at?: string | null
          paid_by?: string | null
          payout_method?: string | null
          payout_note?: string | null
          payout_requested_at?: string | null
          payout_venmo_handle?: string | null
          reward_amount?: number
          user_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "follower_rewards_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      follows: {
        Row: {
          created_at: string
          follower_id: string | null
          follower_username: string
          following_username: string
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          follower_id?: string | null
          follower_username: string
          following_username: string
          id?: string
        }
        Update: {
          created_at?: string
          follower_id?: string | null
          follower_username?: string
          following_username?: string
          id?: string
        }
        Relationships: []
      }
      free_coin_claims: {
        Row: {
          claimed_at: string
          coins_given: number
          id: string
          user_id: string | null
          username: string | null
          venmo_clicked: boolean
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          coins_given?: number
          id?: string
          user_id?: string | null
          username?: string | null
          venmo_clicked?: boolean
        }
        Update: {
          claimed_at?: string
          coins_given?: number
          id?: string
          user_id?: string | null
          username?: string | null
          venmo_clicked?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "free_coin_claims_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      full_video_comment_likes: {
        Row: {
          comment_id: string
          created_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          comment_id: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          comment_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "full_video_comment_likes_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "full_video_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      full_video_comments: {
        Row: {
          banned_by: string | null
          body: string
          created_at: string
          gif_credit: string | null
          gif_url: string | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          parent_id: string | null
          user_id: string | null
          username: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          body: string
          created_at?: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          parent_id?: string | null
          user_id?: string | null
          username: string
          video_id: string
        }
        Update: {
          banned_by?: string | null
          body?: string
          created_at?: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          parent_id?: string | null
          user_id?: string | null
          username?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "full_video_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "full_video_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "full_video_comments_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "full_videos"
            referencedColumns: ["id"]
          },
        ]
      }
      full_video_likes: {
        Row: {
          created_at: string
          id: string
          reaction: string
          user_id: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          reaction: string
          user_id: string
          video_id: string
        }
        Update: {
          created_at?: string
          id?: string
          reaction?: string
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "full_video_likes_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "full_videos"
            referencedColumns: ["id"]
          },
        ]
      }
      full_videos: {
        Row: {
          ad_video_url: string | null
          banned_by: string | null
          category: string
          created_at: string
          description: string
          duration: number
          has_external_watermark: boolean | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          is_mature: boolean
          is_paid: boolean
          is_private: boolean
          is_youtube: boolean
          original_source: string | null
          price_cents: number | null
          status: string
          tags: string[]
          thumbnail_url: string | null
          title: string
          user_id: string
          username: string
          video_1080_url: string | null
          video_480_url: string | null
          video_720_url: string | null
          video_url: string
          views: number
          youtube_id: string | null
        }
        ComputedFields: never
        Insert: {
          ad_video_url?: string | null
          banned_by?: string | null
          category?: string
          created_at?: string
          description?: string
          duration?: number
          has_external_watermark?: boolean | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_mature?: boolean
          is_paid?: boolean
          is_private?: boolean
          is_youtube?: boolean
          original_source?: string | null
          price_cents?: number | null
          status?: string
          tags?: string[]
          thumbnail_url?: string | null
          title: string
          user_id: string
          username: string
          video_1080_url?: string | null
          video_480_url?: string | null
          video_720_url?: string | null
          video_url: string
          views?: number
          youtube_id?: string | null
        }
        Update: {
          ad_video_url?: string | null
          banned_by?: string | null
          category?: string
          created_at?: string
          description?: string
          duration?: number
          has_external_watermark?: boolean | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_mature?: boolean
          is_paid?: boolean
          is_private?: boolean
          is_youtube?: boolean
          original_source?: string | null
          price_cents?: number | null
          status?: string
          tags?: string[]
          thumbnail_url?: string | null
          title?: string
          user_id?: string
          username?: string
          video_1080_url?: string | null
          video_480_url?: string | null
          video_720_url?: string | null
          video_url?: string
          views?: number
          youtube_id?: string | null
        }
        Relationships: []
      }
      gif_reports: {
        Row: {
          created_at: string
          gif_id: string
          id: string
          reason: string
          reporter_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          gif_id: string
          id?: string
          reason?: string
          reporter_id?: string | null
        }
        Update: {
          created_at?: string
          gif_id?: string
          id?: string
          reason?: string
          reporter_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gif_reports_gif_id_fkey"
            columns: ["gif_id"]
            isOneToOne: false
            referencedRelation: "gifs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gif_reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      gifs: {
        Row: {
          banned_by: string | null
          created_at: string
          gif_url: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          is_public: boolean
          source_video_id: string | null
          title: string
          use_count: number
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          created_at?: string
          gif_url: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_public?: boolean
          source_video_id?: string | null
          title?: string
          use_count?: number
          user_id?: string | null
        }
        Update: {
          banned_by?: string | null
          created_at?: string
          gif_url?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_public?: boolean
          source_video_id?: string | null
          title?: string
          use_count?: number
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gifs_source_video_id_fkey"
            columns: ["source_video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gifs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      gift_card_orders: {
        Row: {
          amount_cents: number
          card_id: string
          card_name: string
          code: string | null
          created_at: string
          id: string
          payment_intent_id: string | null
          provider_order_id: string | null
          recipient_email: string
          redemption_url: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          card_id: string
          card_name: string
          code?: string | null
          created_at?: string
          id?: string
          payment_intent_id?: string | null
          provider_order_id?: string | null
          recipient_email: string
          redemption_url?: string | null
          status?: string
          user_id: string
        }
        Update: {
          amount_cents?: number
          card_id?: string
          card_name?: string
          code?: string | null
          created_at?: string
          id?: string
          payment_intent_id?: string | null
          provider_order_id?: string | null
          recipient_email?: string
          redemption_url?: string | null
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      gift_claims: {
        Row: {
          amount: number
          coins: number
          created_at: string
          diamonds: number
          gift: string | null
          gift_id: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          coins?: number
          created_at?: string
          diamonds?: number
          gift?: string | null
          gift_id: string
          id?: string
          user_id: string
        }
        Update: {
          amount?: number
          coins?: number
          created_at?: string
          diamonds?: number
          gift?: string | null
          gift_id?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gift_claims_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_join_requests: {
        Row: {
          created_at: string
          group_id: string
          id: string
          status: string
          user_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          group_id: string
          id?: string
          status?: string
          user_id: string
          username?: string | null
        }
        Update: {
          created_at?: string
          group_id?: string
          id?: string
          status?: string
          user_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_join_requests_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_members: {
        Row: {
          group_id: string
          id: string
          joined_at: string
          role: string
          user_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          group_id: string
          id?: string
          joined_at?: string
          role?: string
          user_id: string
          username?: string | null
        }
        Update: {
          group_id?: string
          id?: string
          joined_at?: string
          role?: string
          user_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_post_comments: {
        Row: {
          banned_by: string | null
          body: string
          created_at: string
          gif_credit: string | null
          gif_url: string | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          post_id: string
          user_id: string
          username: string
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          body?: string
          created_at?: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          post_id: string
          user_id: string
          username: string
        }
        Update: {
          banned_by?: string | null
          body?: string
          created_at?: string
          gif_credit?: string | null
          gif_url?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          post_id?: string
          user_id?: string
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_post_comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "group_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      group_post_likes: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_post_likes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "group_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      group_posts: {
        Row: {
          banned_by: string | null
          caption: string | null
          created_at: string
          group_id: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          image_url: string | null
          likes: number
          user_id: string
          username: string | null
          video_url: string | null
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          caption?: string | null
          created_at?: string
          group_id: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          image_url?: string | null
          likes?: number
          user_id: string
          username?: string | null
          video_url?: string | null
        }
        Update: {
          banned_by?: string | null
          caption?: string | null
          created_at?: string
          group_id?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          image_url?: string | null
          likes?: number
          user_id?: string
          username?: string | null
          video_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_posts_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      groups: {
        Row: {
          avatar_image: string | null
          cover_image: string | null
          created_at: string
          creator_id: string
          creator_username: string | null
          description: string | null
          id: string
          members_count: number
          name: string
          privacy: string
        }
        ComputedFields: never
        Insert: {
          avatar_image?: string | null
          cover_image?: string | null
          created_at?: string
          creator_id: string
          creator_username?: string | null
          description?: string | null
          id?: string
          members_count?: number
          name: string
          privacy?: string
        }
        Update: {
          avatar_image?: string | null
          cover_image?: string | null
          created_at?: string
          creator_id?: string
          creator_username?: string | null
          description?: string | null
          id?: string
          members_count?: number
          name?: string
          privacy?: string
        }
        Relationships: []
      }
      gta6_badges: {
        Row: {
          awarded_at: string
          handle: string
        }
        ComputedFields: never
        Insert: {
          awarded_at?: string
          handle: string
        }
        Update: {
          awarded_at?: string
          handle?: string
        }
        Relationships: []
      }
      hidden_content: {
        Row: {
          banned_by: string | null
          body: string | null
          caption: string | null
          content_id: string
          content_table: string | null
          content_type: string
          hidden_at: string
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          level: number | null
          media_kind: string | null
          media_verdict: Json | null
          payload: Json | null
          reason: string | null
          restored_at: string | null
          restored_by: string | null
          scope: string | null
          status: string
          thumbnail_blurred: boolean
          thumbnail_url: string | null
          user_id: string | null
          username: string | null
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          body?: string | null
          caption?: string | null
          content_id: string
          content_table?: string | null
          content_type: string
          hidden_at?: string
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          level?: number | null
          media_kind?: string | null
          media_verdict?: Json | null
          payload?: Json | null
          reason?: string | null
          restored_at?: string | null
          restored_by?: string | null
          scope?: string | null
          status?: string
          thumbnail_blurred?: boolean
          thumbnail_url?: string | null
          user_id?: string | null
          username?: string | null
        }
        Update: {
          banned_by?: string | null
          body?: string | null
          caption?: string | null
          content_id?: string
          content_table?: string | null
          content_type?: string
          hidden_at?: string
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          level?: number | null
          media_kind?: string | null
          media_verdict?: Json | null
          payload?: Json | null
          reason?: string | null
          restored_at?: string | null
          restored_by?: string | null
          scope?: string | null
          status?: string
          thumbnail_blurred?: boolean
          thumbnail_url?: string | null
          user_id?: string | null
          username?: string | null
        }
        Relationships: []
      }
      identity_bans: {
        Row: {
          active: boolean
          banned_user_id: string | null
          banned_username: string | null
          created_at: string
          id: string
          kind: string
          reason: string | null
          value_hash: string
          value_hint: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          banned_user_id?: string | null
          banned_username?: string | null
          created_at?: string
          id?: string
          kind: string
          reason?: string | null
          value_hash: string
          value_hint?: string | null
        }
        Update: {
          active?: boolean
          banned_user_id?: string | null
          banned_username?: string | null
          created_at?: string
          id?: string
          kind?: string
          reason?: string | null
          value_hash?: string
          value_hint?: string | null
        }
        Relationships: []
      }
      kid_watch_history: {
        Row: {
          caption: string
          creator_username: string
          id: string
          parent_user_id: string
          video_id: string
          watched_at: string
        }
        ComputedFields: never
        Insert: {
          caption?: string
          creator_username?: string
          id?: string
          parent_user_id: string
          video_id: string
          watched_at?: string
        }
        Update: {
          caption?: string
          creator_username?: string
          id?: string
          parent_user_id?: string
          video_id?: string
          watched_at?: string
        }
        Relationships: []
      }
      likes: {
        Row: {
          created_at: string
          device_id: string | null
          user_id: string | null
          video_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id?: string | null
          user_id?: string | null
          video_id: string
        }
        Update: {
          created_at?: string
          device_id?: string | null
          user_id?: string | null
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "likes_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      live_gifts: {
        Row: {
          coins: number | null
          created_at: string | null
          diamonds: number | null
          gift_type: string | null
          id: string
          live_id: string | null
          quantity: number | null
          receiver_id: string | null
          sender_id: string | null
        }
        ComputedFields: never
        Insert: {
          coins?: number | null
          created_at?: string | null
          diamonds?: number | null
          gift_type?: string | null
          id?: string
          live_id?: string | null
          quantity?: number | null
          receiver_id?: string | null
          sender_id?: string | null
        }
        Update: {
          coins?: number | null
          created_at?: string | null
          diamonds?: number | null
          gift_type?: string | null
          id?: string
          live_id?: string | null
          quantity?: number | null
          receiver_id?: string | null
          sender_id?: string | null
        }
        Relationships: []
      }
      live_guests: {
        Row: {
          id: string
          is_active: boolean
          joined_at: string
          live_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          is_active?: boolean
          joined_at?: string
          live_id: string
          user_id: string
        }
        Update: {
          id?: string
          is_active?: boolean
          joined_at?: string
          live_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_guests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      live_join_requests: {
        Row: {
          created_at: string
          id: string
          live_id: string
          requester_id: string
          responded_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          live_id: string
          requester_id: string
          responded_at?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          live_id?: string
          requester_id?: string
          responded_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_join_requests_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      live_mods: {
        Row: {
          added_by: string
          created_at: string
          id: string
          live_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_by: string
          created_at?: string
          id?: string
          live_id: string
          user_id: string
        }
        Update: {
          added_by?: string
          created_at?: string
          id?: string
          live_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_mods_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_mods_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      live_mutes: {
        Row: {
          created_at: string
          id: string
          live_id: string
          muted_by: string
          until: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          live_id: string
          muted_by: string
          until?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          live_id?: string
          muted_by?: string
          until?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_mutes_muted_by_fkey"
            columns: ["muted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_mutes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      live_room_state: {
        Row: {
          comments_off: boolean
          live_id: string
          pinned: Json | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          comments_off?: boolean
          live_id: string
          pinned?: Json | null
          updated_at?: string
        }
        Update: {
          comments_off?: boolean
          live_id?: string
          pinned?: Json | null
          updated_at?: string
        }
        Relationships: []
      }
      marketplace_items: {
        Row: {
          banned_by: string | null
          category: string
          created_at: string
          description: string | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          image_url: string | null
          location: string | null
          price: number
          seller_username: string
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          category?: string
          created_at?: string
          description?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          image_url?: string | null
          location?: string | null
          price: number
          seller_username: string
          title: string
          user_id: string
        }
        Update: {
          banned_by?: string | null
          category?: string
          created_at?: string
          description?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          image_url?: string | null
          location?: string | null
          price?: number
          seller_username?: string
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          banned_by: string | null
          created_at: string | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          message: string | null
          receiver_id: string | null
          sender_id: string | null
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          created_at?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          message?: string | null
          receiver_id?: string | null
          sender_id?: string | null
        }
        Update: {
          banned_by?: string | null
          created_at?: string | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          message?: string | null
          receiver_id?: string | null
          sender_id?: string | null
        }
        Relationships: []
      }
      moderation_allowlist: {
        Row: {
          allowed_by: string
          content_id: string
          content_type: string
          created_at: string
          id: string
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          allowed_by?: string
          content_id: string
          content_type: string
          created_at?: string
          id?: string
          reason?: string | null
        }
        Update: {
          allowed_by?: string
          content_id?: string
          content_type?: string
          created_at?: string
          id?: string
          reason?: string | null
        }
        Relationships: []
      }
      moderation_log: {
        Row: {
          action: string
          actor: string | null
          actor_id: string | null
          auto: boolean
          content_excerpt: string | null
          content_id: string | null
          content_type: string | null
          created_at: string
          expires_at: string | null
          id: string
          is_permanent: boolean
          kind: string | null
          reason: string | null
          report_count: number | null
          strike_count: number | null
          user_id: string | null
          username: string | null
          window_hours: number | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          actor_id?: string | null
          auto?: boolean
          content_excerpt?: string | null
          content_id?: string | null
          content_type?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          is_permanent?: boolean
          kind?: string | null
          reason?: string | null
          report_count?: number | null
          strike_count?: number | null
          user_id?: string | null
          username?: string | null
          window_hours?: number | null
        }
        Update: {
          action?: string
          actor?: string | null
          actor_id?: string | null
          auto?: boolean
          content_excerpt?: string | null
          content_id?: string | null
          content_type?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          is_permanent?: boolean
          kind?: string | null
          reason?: string | null
          report_count?: number | null
          strike_count?: number | null
          user_id?: string | null
          username?: string | null
          window_hours?: number | null
        }
        Relationships: []
      }
      moderation_media_queue: {
        Row: {
          attempts: number
          content_id: string
          content_type: string
          created_at: string
          id: string
          last_error: string | null
          media_kind: string
          media_url: string
          priority: boolean
          scanned_at: string | null
          status: string
          verdict: Json | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          content_id: string
          content_type: string
          created_at?: string
          id?: string
          last_error?: string | null
          media_kind: string
          media_url: string
          priority?: boolean
          scanned_at?: string | null
          status?: string
          verdict?: Json | null
        }
        Update: {
          attempts?: number
          content_id?: string
          content_type?: string
          created_at?: string
          id?: string
          last_error?: string | null
          media_kind?: string
          media_url?: string
          priority?: boolean
          scanned_at?: string | null
          status?: string
          verdict?: Json | null
        }
        Relationships: []
      }
      muted_words: {
        Row: {
          id: string
          word: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          word: string
        }
        Update: {
          id?: string
          word?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          actor_user_id: string | null
          created_at: string | null
          id: string
          read: boolean | null
          target_user_id: string | null
          text: string | null
          type: string | null
          video_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          created_at?: string | null
          id?: string
          read?: boolean | null
          target_user_id?: string | null
          text?: string | null
          type?: string | null
          video_id?: string | null
        }
        Update: {
          actor_user_id?: string | null
          created_at?: string | null
          id?: string
          read?: boolean | null
          target_user_id?: string | null
          text?: string | null
          type?: string | null
          video_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      parent_controls: {
        Row: {
          age_group: string
          blocked_creators: string[]
          blocked_video_ids: string[]
          kids_mode_active: boolean
          pin_hash: string | null
          time_limit_minutes: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          age_group?: string
          blocked_creators?: string[]
          blocked_video_ids?: string[]
          kids_mode_active?: boolean
          pin_hash?: string | null
          time_limit_minutes?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          age_group?: string
          blocked_creators?: string[]
          blocked_video_ids?: string[]
          kids_mode_active?: boolean
          pin_hash?: string | null
          time_limit_minutes?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      payouts: {
        Row: {
          amount: number
          destination: string | null
          diamonds: number
          id: string
          method: string
          note: string | null
          paid_at: string | null
          paid_by: string | null
          requested_at: string
          status: string
          user_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          destination?: string | null
          diamonds?: number
          id?: string
          method?: string
          note?: string | null
          paid_at?: string | null
          paid_by?: string | null
          requested_at?: string
          status?: string
          user_id: string
          username?: string | null
        }
        Update: {
          amount?: number
          destination?: string | null
          diamonds?: number
          id?: string
          method?: string
          note?: string | null
          paid_at?: string | null
          paid_by?: string | null
          requested_at?: string
          status?: string
          user_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payouts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pending_purchases: {
        Row: {
          amount: number
          amount_cents: number
          created_at: string
          id: string
          item_id: string
          item_label: string
          item_type: string
          metadata: NonNullable<Json>
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          amount_cents: number
          created_at?: string
          id?: string
          item_id: string
          item_label?: string
          item_type: string
          metadata?: NonNullable<Json>
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          amount_cents?: number
          created_at?: string
          id?: string
          item_id?: string
          item_label?: string
          item_type?: string
          metadata?: NonNullable<Json>
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      pexels_sources: {
        Row: {
          added_by: string | null
          created_at: string
          enabled: boolean
          id: string
          kind: string
          label: string
          last_error: string | null
          last_synced_at: string | null
          value: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          kind: string
          label?: string
          last_error?: string | null
          last_synced_at?: string | null
          value?: string
        }
        Update: {
          added_by?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          kind?: string
          label?: string
          last_error?: string | null
          last_synced_at?: string | null
          value?: string
        }
        Relationships: []
      }
      pexels_sync_runs: {
        Row: {
          api_calls: number
          finished_at: string | null
          id: string
          message: string | null
          sources_checked: number
          started_at: string
          status: string
          trigger: string
          videos_added: number
          videos_skipped: number
        }
        ComputedFields: never
        Insert: {
          api_calls?: number
          finished_at?: string | null
          id?: string
          message?: string | null
          sources_checked?: number
          started_at?: string
          status?: string
          trigger?: string
          videos_added?: number
          videos_skipped?: number
        }
        Update: {
          api_calls?: number
          finished_at?: string | null
          id?: string
          message?: string | null
          sources_checked?: number
          started_at?: string
          status?: string
          trigger?: string
          videos_added?: number
          videos_skipped?: number
        }
        Relationships: []
      }
      pexels_sync_settings: {
        Row: {
          auto_publish: boolean
          enabled: boolean
          id: number
          interval_minutes: number
          max_per_run: number
          max_per_source: number
          owner_user_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_publish?: boolean
          enabled?: boolean
          id?: number
          interval_minutes?: number
          max_per_run?: number
          max_per_source?: number
          owner_user_id?: string | null
          updated_at?: string
        }
        Update: {
          auto_publish?: boolean
          enabled?: boolean
          id?: number
          interval_minutes?: number
          max_per_run?: number
          max_per_source?: number
          owner_user_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      profile_backgrounds: {
        Row: {
          created_at: string
          id: string
          media_type: string
          media_url: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          media_type: string
          media_url: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          media_type?: string
          media_url?: string
          user_id?: string
        }
        Relationships: []
      }
      profile_customization: {
        Row: {
          accent_color: string
          background_color: string
          background_type: string
          background_value: string | null
          banner_image_url: string | null
          bio_font: string
          created_at: string
          is_public: boolean
          layout_style: string
          profile_song_name: string | null
          profile_song_url: string | null
          show_top_friends: boolean
          text_color: string
          top_friends: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accent_color?: string
          background_color?: string
          background_type?: string
          background_value?: string | null
          banner_image_url?: string | null
          bio_font?: string
          created_at?: string
          is_public?: boolean
          layout_style?: string
          profile_song_name?: string | null
          profile_song_url?: string | null
          show_top_friends?: boolean
          text_color?: string
          top_friends?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          accent_color?: string
          background_color?: string
          background_type?: string
          background_value?: string | null
          banner_image_url?: string | null
          bio_font?: string
          created_at?: string
          is_public?: boolean
          layout_style?: string
          profile_song_name?: string | null
          profile_song_url?: string | null
          show_top_friends?: boolean
          text_color?: string
          top_friends?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          allow_messages_from_everyone: boolean
          avatar_url: string | null
          ban_reason: string | null
          banned_by: string | null
          bio: string | null
          birthday: string | null
          cover_deleted_at: string | null
          cover_hidden: boolean
          cover_url: string | null
          created_at: string
          display_name: string | null
          handle: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          is_admin: boolean
          is_banned: boolean
          is_muted: boolean
          is_private: boolean
          links: NonNullable<Json>
          mute_until: string | null
          onboarding_complete: boolean
          profile_visibility: NonNullable<Json>
          show_liked: boolean
          username: string | null
          venmo_handle: string | null
          warning_count: number
        }
        ComputedFields: never
        Insert: {
          allow_messages_from_everyone?: boolean
          avatar_url?: string | null
          ban_reason?: string | null
          banned_by?: string | null
          bio?: string | null
          birthday?: string | null
          cover_deleted_at?: string | null
          cover_hidden?: boolean
          cover_url?: string | null
          created_at?: string
          display_name?: string | null
          handle: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id: string
          is_admin?: boolean
          is_banned?: boolean
          is_muted?: boolean
          is_private?: boolean
          links?: NonNullable<Json>
          mute_until?: string | null
          onboarding_complete?: boolean
          profile_visibility?: NonNullable<Json>
          show_liked?: boolean
          username?: string | null
          venmo_handle?: string | null
          warning_count?: number
        }
        Update: {
          allow_messages_from_everyone?: boolean
          avatar_url?: string | null
          ban_reason?: string | null
          banned_by?: string | null
          bio?: string | null
          birthday?: string | null
          cover_deleted_at?: string | null
          cover_hidden?: boolean
          cover_url?: string | null
          created_at?: string
          display_name?: string | null
          handle?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_admin?: boolean
          is_banned?: boolean
          is_muted?: boolean
          is_private?: boolean
          links?: NonNullable<Json>
          mute_until?: string | null
          onboarding_complete?: boolean
          profile_visibility?: NonNullable<Json>
          show_liked?: boolean
          username?: string | null
          venmo_handle?: string | null
          warning_count?: number
        }
        Relationships: []
      }
      push_config: {
        Row: {
          created_at: string
          id: string
          private_key: string
          public_key: string
          subject: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          private_key: string
          public_key: string
          subject: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          private_key?: string
          public_key?: string
          subject?: string
          updated_at?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          p256dh: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          p256dh?: string
          user_id?: string
        }
        Relationships: []
      }
      redeemed_codes: {
        Row: {
          cancelled_at: string | null
          code: string
          id: string
          redeemed_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          code: string
          id?: string
          redeemed_at?: string
          user_id: string
        }
        Update: {
          cancelled_at?: string | null
          code?: string
          id?: string
          redeemed_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "redeemed_codes_code_fkey"
            columns: ["code"]
            isOneToOne: false
            referencedRelation: "subscription_codes"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "redeemed_codes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      report_email_config: {
        Row: {
          from_email: string | null
          id: string
          provider: string | null
          resend_api_key: string | null
          sendgrid_api_key: string | null
          smtp_host: string | null
          smtp_pass: string | null
          smtp_port: number | null
          smtp_user: string | null
          updated_at: string
          webhook_url: string | null
        }
        ComputedFields: never
        Insert: {
          from_email?: string | null
          id?: string
          provider?: string | null
          resend_api_key?: string | null
          sendgrid_api_key?: string | null
          smtp_host?: string | null
          smtp_pass?: string | null
          smtp_port?: number | null
          smtp_user?: string | null
          updated_at?: string
          webhook_url?: string | null
        }
        Update: {
          from_email?: string | null
          id?: string
          provider?: string | null
          resend_api_key?: string | null
          sendgrid_api_key?: string | null
          smtp_host?: string | null
          smtp_pass?: string | null
          smtp_port?: number | null
          smtp_user?: string | null
          updated_at?: string
          webhook_url?: string | null
        }
        Relationships: []
      }
      reports: {
        Row: {
          action_taken: string | null
          auto_actioned: boolean
          created_at: string
          details: string | null
          id: string
          reason: string
          reported_user_id: string | null
          reported_username: string
          reported_video_id: string | null
          reporter_id: string
          reporter_username: string
          status: string
          video_id: string | null
        }
        ComputedFields: never
        Insert: {
          action_taken?: string | null
          auto_actioned?: boolean
          created_at?: string
          details?: string | null
          id?: string
          reason: string
          reported_user_id?: string | null
          reported_username: string
          reported_video_id?: string | null
          reporter_id: string
          reporter_username: string
          status?: string
          video_id?: string | null
        }
        Update: {
          action_taken?: string | null
          auto_actioned?: boolean
          created_at?: string
          details?: string | null
          id?: string
          reason?: string
          reported_user_id?: string | null
          reported_username?: string
          reported_video_id?: string | null
          reporter_id?: string
          reporter_username?: string
          status?: string
          video_id?: string | null
        }
        Relationships: []
      }
      reposts: {
        Row: {
          created_at: string
          id: string
          user_id: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          user_id: string
          video_id: string
        }
        Update: {
          created_at?: string
          id?: string
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reposts_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      reserved_usernames: {
        Row: {
          reason: string | null
          username: string
        }
        ComputedFields: never
        Insert: {
          reason?: string | null
          username: string
        }
        Update: {
          reason?: string | null
          username?: string
        }
        Relationships: []
      }
      review_queue: {
        Row: {
          content_id: string | null
          content_type: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          id: string
          level: number
          payload: Json | null
          reason: string | null
          status: string
          user_id: string | null
          username: string | null
        }
        ComputedFields: never
        Insert: {
          content_id?: string | null
          content_type?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          level?: number
          payload?: Json | null
          reason?: string | null
          status?: string
          user_id?: string | null
          username?: string | null
        }
        Update: {
          content_id?: string | null
          content_type?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          level?: number
          payload?: Json | null
          reason?: string | null
          status?: string
          user_id?: string | null
          username?: string | null
        }
        Relationships: []
      }
      saved_full_videos: {
        Row: {
          created_at: string
          user_id: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          user_id: string
          video_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_full_videos_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "full_videos"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_sounds: {
        Row: {
          created_at: string
          sound_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          sound_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          sound_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_sounds_sound_id_fkey"
            columns: ["sound_id"]
            isOneToOne: false
            referencedRelation: "sounds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_sounds_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_videos: {
        Row: {
          created_at: string
          user_id: string
          video_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          user_id: string
          video_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_videos_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      search_history: {
        Row: {
          created_at: string
          id: string
          query: string
          query_key: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          query: string
          query_key?: never
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          query?: string
          query_key?: never
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "search_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sounds: {
        Row: {
          audio_url: string | null
          banned_by: string | null
          cover_url: string | null
          created_at: string
          creator_username: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          original_video_id: string | null
          source: string
          title: string
          user_id: string | null
          uses_count: number
          youtube_url: string | null
        }
        ComputedFields: never
        Insert: {
          audio_url?: string | null
          banned_by?: string | null
          cover_url?: string | null
          created_at?: string
          creator_username: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          original_video_id?: string | null
          source?: string
          title: string
          user_id?: string | null
          uses_count?: number
          youtube_url?: string | null
        }
        Update: {
          audio_url?: string | null
          banned_by?: string | null
          cover_url?: string | null
          created_at?: string
          creator_username?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          original_video_id?: string | null
          source?: string
          title?: string
          user_id?: string | null
          uses_count?: number
          youtube_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sounds_original_video_id_fkey"
            columns: ["original_video_id"]
            isOneToOne: true
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sounds_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      stage_performers: {
        Row: {
          created_at: string
          event_id: string
          id: string
          position: number
          rights_note: string | null
          song_kind: string
          song_title: string
          status: string
          updated_at: string
          user_id: string | null
          username: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          id?: string
          position: number
          rights_note?: string | null
          song_kind?: string
          song_title: string
          status?: string
          updated_at?: string
          user_id?: string | null
          username: string
        }
        Update: {
          created_at?: string
          event_id?: string
          id?: string
          position?: number
          rights_note?: string | null
          song_kind?: string
          song_title?: string
          status?: string
          updated_at?: string
          user_id?: string | null
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "stage_performers_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "christmas_live_event"
            referencedColumns: ["id"]
          },
        ]
      }
      stage_state: {
        Row: {
          current_performer_id: string | null
          event_id: string
          is_live: boolean
          started_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          current_performer_id?: string | null
          event_id: string
          is_live?: boolean
          started_at?: string | null
          updated_at?: string
        }
        Update: {
          current_performer_id?: string | null
          event_id?: string
          is_live?: boolean
          started_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stage_state_current_performer_id_fkey"
            columns: ["current_performer_id"]
            isOneToOne: false
            referencedRelation: "stage_performers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stage_state_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "christmas_live_event"
            referencedColumns: ["id"]
          },
        ]
      }
      stories: {
        Row: {
          banned_by: string | null
          created_at: string
          expires_at: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          likes_count: number
          media_type: string
          media_url: string
          user_id: string
          username: string
          views_count: number
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          created_at?: string
          expires_at?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          likes_count?: number
          media_type?: string
          media_url: string
          user_id: string
          username: string
          views_count?: number
        }
        Update: {
          banned_by?: string | null
          created_at?: string
          expires_at?: string
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          likes_count?: number
          media_type?: string
          media_url?: string
          user_id?: string
          username?: string
          views_count?: number
        }
        Relationships: []
      }
      story_highlight_items: {
        Row: {
          created_at: string
          highlight_id: string
          id: string
          media_type: string
          media_url: string
          position: number
          story_created_at: string
          story_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          highlight_id: string
          id?: string
          media_type: string
          media_url: string
          position?: number
          story_created_at?: string
          story_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          highlight_id?: string
          id?: string
          media_type?: string
          media_url?: string
          position?: number
          story_created_at?: string
          story_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_highlight_items_highlight_id_fkey"
            columns: ["highlight_id"]
            isOneToOne: false
            referencedRelation: "story_highlights"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "story_highlight_items_story_id_fkey"
            columns: ["story_id"]
            isOneToOne: false
            referencedRelation: "stories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "story_highlight_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      story_highlights: {
        Row: {
          cover_url: string | null
          created_at: string
          id: string
          title: string
          updated_at: string
          user_id: string
          username: string
        }
        ComputedFields: never
        Insert: {
          cover_url?: string | null
          created_at?: string
          id?: string
          title: string
          updated_at?: string
          user_id: string
          username: string
        }
        Update: {
          cover_url?: string | null
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_highlights_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      story_likes: {
        Row: {
          created_at: string
          id: string
          story_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          story_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          story_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_likes_story_id_fkey"
            columns: ["story_id"]
            isOneToOne: false
            referencedRelation: "stories"
            referencedColumns: ["id"]
          },
        ]
      }
      story_views: {
        Row: {
          id: string
          story_id: string
          viewed_at: string
          viewer_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          story_id: string
          viewed_at?: string
          viewer_id: string
        }
        Update: {
          id?: string
          story_id?: string
          viewed_at?: string
          viewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_views_story_id_fkey"
            columns: ["story_id"]
            isOneToOne: false
            referencedRelation: "stories"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_codes: {
        Row: {
          active: boolean
          code: string
          created_at: string
          created_by: string
          expires_at: string | null
          max_uses: number
          months: number
          plan: string
          uses_count: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          created_by?: string
          expires_at?: string | null
          max_uses?: number
          months: number
          plan: string
          uses_count?: number
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          created_by?: string
          expires_at?: string | null
          max_uses?: number
          months?: number
          plan?: string
          uses_count?: number
        }
        Relationships: []
      }
      subscription_trials: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          plan_id: string
          started_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          plan_id: string
          started_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          plan_id?: string
          started_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_trials_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          created_at: string
          current_period_end: string | null
          granted_by: string | null
          id: string
          is_lifetime: boolean
          plan: string
          revoked_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_period_end?: string | null
          granted_by?: string | null
          id?: string
          is_lifetime?: boolean
          plan?: string
          revoked_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_period_end?: string | null
          granted_by?: string | null
          id?: string
          is_lifetime?: boolean
          plan?: string
          revoked_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tiktok_accounts: {
        Row: {
          access_expires_at: string
          access_token: string
          avatar_url: string | null
          created_at: string
          display_name: string | null
          follower_count: number
          following_count: number
          last_synced_at: string | null
          likes_count: number
          open_id: string
          refresh_expires_at: string | null
          refresh_token: string
          scope: string | null
          union_id: string | null
          updated_at: string
          user_id: string
          username: string
          video_count: number
        }
        ComputedFields: never
        Insert: {
          access_expires_at: string
          access_token: string
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          follower_count?: number
          following_count?: number
          last_synced_at?: string | null
          likes_count?: number
          open_id: string
          refresh_expires_at?: string | null
          refresh_token: string
          scope?: string | null
          union_id?: string | null
          updated_at?: string
          user_id: string
          username: string
          video_count?: number
        }
        Update: {
          access_expires_at?: string
          access_token?: string
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          follower_count?: number
          following_count?: number
          last_synced_at?: string | null
          likes_count?: number
          open_id?: string
          refresh_expires_at?: string | null
          refresh_token?: string
          scope?: string | null
          union_id?: string | null
          updated_at?: string
          user_id?: string
          username?: string
          video_count?: number
        }
        Relationships: []
      }
      tiktok_imports: {
        Row: {
          imported_at: string
          tiktok_id: string
          user_id: string
          video_id: string | null
        }
        ComputedFields: never
        Insert: {
          imported_at?: string
          tiktok_id: string
          user_id: string
          video_id?: string | null
        }
        Update: {
          imported_at?: string
          tiktok_id?: string
          user_id?: string
          video_id?: string | null
        }
        Relationships: []
      }
      tiktok_publishes: {
        Row: {
          caption: string | null
          created_at: string
          error: string | null
          id: string
          mode: string
          status: string
          tiktok_publish_id: string | null
          updated_at: string
          user_id: string
          video_id: string | null
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          created_at?: string
          error?: string | null
          id?: string
          mode?: string
          status?: string
          tiktok_publish_id?: string | null
          updated_at?: string
          user_id: string
          video_id?: string | null
        }
        Update: {
          caption?: string | null
          created_at?: string
          error?: string | null
          id?: string
          mode?: string
          status?: string
          tiktok_publish_id?: string | null
          updated_at?: string
          user_id?: string
          video_id?: string | null
        }
        Relationships: []
      }
      tiktok_sources: {
        Row: {
          added_by: string | null
          created_at: string
          enabled: boolean
          id: string
          kind: string
          label: string
          last_error: string | null
          last_synced_at: string | null
          value: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          kind: string
          label?: string
          last_error?: string | null
          last_synced_at?: string | null
          value: string
        }
        Update: {
          added_by?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          kind?: string
          label?: string
          last_error?: string | null
          last_synced_at?: string | null
          value?: string
        }
        Relationships: []
      }
      tiktok_sync_runs: {
        Row: {
          finished_at: string | null
          id: string
          message: string | null
          sources_checked: number
          started_at: string
          status: string
          trigger: string
          videos_added: number
          videos_skipped: number
        }
        ComputedFields: never
        Insert: {
          finished_at?: string | null
          id?: string
          message?: string | null
          sources_checked?: number
          started_at?: string
          status?: string
          trigger?: string
          videos_added?: number
          videos_skipped?: number
        }
        Update: {
          finished_at?: string | null
          id?: string
          message?: string | null
          sources_checked?: number
          started_at?: string
          status?: string
          trigger?: string
          videos_added?: number
          videos_skipped?: number
        }
        Relationships: []
      }
      tiktok_sync_settings: {
        Row: {
          auto_publish: boolean
          enabled: boolean
          id: number
          interval_minutes: number
          max_per_source: number
          owner_user_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_publish?: boolean
          enabled?: boolean
          id?: number
          interval_minutes?: number
          max_per_source?: number
          owner_user_id?: string | null
          updated_at?: string
        }
        Update: {
          auto_publish?: boolean
          enabled?: boolean
          id?: number
          interval_minutes?: number
          max_per_source?: number
          owner_user_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      user_balance: {
        Row: {
          diamonds: number
          real_balance: number
          total_earned: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          diamonds?: number
          real_balance?: number
          total_earned?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          diamonds?: number
          real_balance?: number
          total_earned?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_balance_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_coins: {
        Row: {
          balance: number
          diamonds: number
          last_gift_id: string | null
          paid_balance: number
          total_earned: number
          total_recharged: number
          total_spent: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          balance?: number
          diamonds?: number
          last_gift_id?: string | null
          paid_balance?: number
          total_earned?: number
          total_recharged?: number
          total_spent?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          balance?: number
          diamonds?: number
          last_gift_id?: string | null
          paid_balance?: number
          total_earned?: number
          total_recharged?: number
          total_spent?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_coins_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_devices: {
        Row: {
          created_at: string
          device_id: string
          id: string
          last_seen: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id: string
          id?: string
          last_seen?: string
          user_id: string
        }
        Update: {
          created_at?: string
          device_id?: string
          id?: string
          last_seen?: string
          user_id?: string
        }
        Relationships: []
      }
      user_presence: {
        Row: {
          handle: string
          is_online: boolean
          last_active: string
          show_online: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          handle: string
          is_online?: boolean
          last_active?: string
          show_online?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          handle?: string
          is_online?: boolean
          last_active?: string
          show_online?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_presence_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_settings: {
        Row: {
          settings: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          settings?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          settings?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_strikes: {
        Row: {
          ban_count: number
          ban_until: string | null
          banned_at: string | null
          created_at: string
          is_permanent: boolean
          last_content_id: string | null
          last_content_type: string | null
          last_kind: string | null
          last_reason: string | null
          muted_until: string | null
          strike_count: number
          updated_at: string
          user_id: string
          username: string
        }
        ComputedFields: never
        Insert: {
          ban_count?: number
          ban_until?: string | null
          banned_at?: string | null
          created_at?: string
          is_permanent?: boolean
          last_content_id?: string | null
          last_content_type?: string | null
          last_kind?: string | null
          last_reason?: string | null
          muted_until?: string | null
          strike_count?: number
          updated_at?: string
          user_id: string
          username: string
        }
        Update: {
          ban_count?: number
          ban_until?: string | null
          banned_at?: string | null
          created_at?: string
          is_permanent?: boolean
          last_content_id?: string | null
          last_content_type?: string | null
          last_kind?: string | null
          last_reason?: string | null
          muted_until?: string | null
          strike_count?: number
          updated_at?: string
          user_id?: string
          username?: string
        }
        Relationships: []
      }
      user_subscriptions: {
        Row: {
          auto_renew: boolean
          billing_interval: string
          created_at: string
          expires_at: string | null
          id: string
          plan_id: string
          plan_name: string | null
          source: string | null
          started_at: string
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auto_renew?: boolean
          billing_interval?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          plan_id: string
          plan_name?: string | null
          source?: string | null
          started_at?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          auto_renew?: boolean
          billing_interval?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          plan_id?: string
          plan_name?: string | null
          source?: string | null
          started_at?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      video_purchases: {
        Row: {
          amount_cents: number
          buyer_id: string
          coins_spent: number
          created_at: string
          creator_cents: number
          creator_id: string
          id: string
          kind: string
          paid_with: string
          platform_cents: number
          video_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          buyer_id: string
          coins_spent?: number
          created_at?: string
          creator_cents: number
          creator_id: string
          id?: string
          kind: string
          paid_with: string
          platform_cents: number
          video_id: string
        }
        Update: {
          amount_cents?: number
          buyer_id?: string
          coins_spent?: number
          created_at?: string
          creator_cents?: number
          creator_id?: string
          id?: string
          kind?: string
          paid_with?: string
          platform_cents?: number
          video_id?: string
        }
        Relationships: []
      }
      video_views: {
        Row: {
          created_at: string
          id: string
          user_id: string
          video_id: string
          viewer_id: string | null
          views: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          user_id: string
          video_id: string
          viewer_id?: string | null
          views?: number
        }
        Update: {
          created_at?: string
          id?: string
          user_id?: string
          video_id?: string
          viewer_id?: string | null
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "video_views_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "video_views_viewer_id_fkey"
            columns: ["viewer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      videos: {
        Row: {
          banned_by: string | null
          caption: string
          comments_count: number
          content_hash: string | null
          created_at: string
          has_external_watermark: boolean | null
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          is_mature: boolean
          is_paid: boolean
          is_private: boolean
          is_tiktok: boolean
          kid_age_group: string
          kid_safe: boolean
          likes_count: number
          original_source: string | null
          price_cents: number | null
          quality: string
          reposts_count: number
          rights_basis: string | null
          shares_count: number
          sound_id: string | null
          source_author: string | null
          source_id: string | null
          source_provider: string | null
          source_url: string | null
          thumbnail_url: string | null
          tiktok_author: string | null
          tiktok_id: string | null
          user_id: string | null
          username: string
          video_1080_url: string | null
          video_360_url: string | null
          video_480_url: string | null
          video_720_url: string | null
          video_url: string
          views_count: number
        }
        ComputedFields: never
        Insert: {
          banned_by?: string | null
          caption?: string
          comments_count?: number
          content_hash?: string | null
          created_at?: string
          has_external_watermark?: boolean | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_mature?: boolean
          is_paid?: boolean
          is_private?: boolean
          is_tiktok?: boolean
          kid_age_group?: string
          kid_safe?: boolean
          likes_count?: number
          original_source?: string | null
          price_cents?: number | null
          quality?: string
          reposts_count?: number
          rights_basis?: string | null
          shares_count?: number
          sound_id?: string | null
          source_author?: string | null
          source_id?: string | null
          source_provider?: string | null
          source_url?: string | null
          thumbnail_url?: string | null
          tiktok_author?: string | null
          tiktok_id?: string | null
          user_id?: string | null
          username: string
          video_1080_url?: string | null
          video_360_url?: string | null
          video_480_url?: string | null
          video_720_url?: string | null
          video_url: string
          views_count?: number
        }
        Update: {
          banned_by?: string | null
          caption?: string
          comments_count?: number
          content_hash?: string | null
          created_at?: string
          has_external_watermark?: boolean | null
          hidden?: boolean
          hidden_at?: string | null
          hidden_by?: string | null
          hidden_reason?: string | null
          id?: string
          is_mature?: boolean
          is_paid?: boolean
          is_private?: boolean
          is_tiktok?: boolean
          kid_age_group?: string
          kid_safe?: boolean
          likes_count?: number
          original_source?: string | null
          price_cents?: number | null
          quality?: string
          reposts_count?: number
          rights_basis?: string | null
          shares_count?: number
          sound_id?: string | null
          source_author?: string | null
          source_id?: string | null
          source_provider?: string | null
          source_url?: string | null
          thumbnail_url?: string | null
          tiktok_author?: string | null
          tiktok_id?: string | null
          user_id?: string | null
          username?: string
          video_1080_url?: string | null
          video_360_url?: string | null
          video_480_url?: string | null
          video_720_url?: string | null
          video_url?: string
          views_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "videos_sound_id_fkey"
            columns: ["sound_id"]
            isOneToOne: false
            referencedRelation: "sounds"
            referencedColumns: ["id"]
          },
        ]
      }
      warnings: {
        Row: {
          acknowledged: boolean
          consumed: boolean
          content_id: string | null
          content_type: string | null
          created_at: string
          id: string
          level: number
          reason: string | null
          user_id: string | null
          username: string | null
        }
        ComputedFields: never
        Insert: {
          acknowledged?: boolean
          consumed?: boolean
          content_id?: string | null
          content_type?: string | null
          created_at?: string
          id?: string
          level?: number
          reason?: string | null
          user_id?: string | null
          username?: string | null
        }
        Update: {
          acknowledged?: boolean
          consumed?: boolean
          content_id?: string | null
          content_type?: string | null
          created_at?: string
          id?: string
          level?: number
          reason?: string | null
          user_id?: string | null
          username?: string | null
        }
        Relationships: []
      }
      watch_history: {
        Row: {
          created_at: string
          creator: string
          id: string
          source: string
          source_url: string
          thumbnail_url: string
          title: string
          user_id: string
          video_id: string
          video_url: string
          watch_route_id: string
          watched_at: string
          youtube_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          creator?: string
          id: string
          source: string
          source_url?: string
          thumbnail_url?: string
          title?: string
          user_id: string
          video_id: string
          video_url?: string
          watch_route_id?: string
          watched_at?: string
          youtube_id?: string
        }
        Update: {
          created_at?: string
          creator?: string
          id?: string
          source?: string
          source_url?: string
          thumbnail_url?: string
          title?: string
          user_id?: string
          video_id?: string
          video_url?: string
          watch_route_id?: string
          watched_at?: string
          youtube_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "watch_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      watch_history_settings: {
        Row: {
          save_watch_history: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          save_watch_history?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          save_watch_history?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "watch_history_settings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      youtube_cache: {
        Row: {
          cached_at: string
          expires_at: string
          query: string
          videos: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          cached_at?: string
          expires_at: string
          query: string
          videos?: NonNullable<Json>
        }
        Update: {
          cached_at?: string
          expires_at?: string
          query?: string
          videos?: NonNullable<Json>
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _parent_pin_ok: {
        Args: { _hash: string; _pin: string }
        Returns: boolean
      }
      _record_paid_video_purchase: {
        Args: {
          p_buyer: string
          p_kind: string
          p_paid_with: string
          p_video_id: string
        }
        Returns: Json
      }
      account_id_approved: { Args: { _uid: string }; Returns: boolean }
      account_id_required: { Args: { _uid: string }; Returns: boolean }
      account_is_banned: { Args: { _uid: string }; Returns: boolean }
      add_live_mod: {
        Args: { p_live_id: string; p_user_id: string }
        Returns: number
      }
      admin_adult_verifications: {
        Args: { _status?: string }
        Returns: {
          country: string
          display_name: string
          document_path: string
          document_type: string
          id_date_of_birth: string
          profile_birthday: string
          rejection_reason: string
          reviewed_at: string
          selfie_path: string
          status: string
          submitted_at: string
          user_id: string
          username: string
        }[]
      }
      admin_age_verifications: {
        Args: { _status?: string }
        Returns: {
          country: string
          display_name: string
          document_path: string
          document_type: string
          id_date_of_birth: string
          profile_birthday: string
          rejection_reason: string
          reviewed_at: string
          selfie_path: string
          status: string
          submitted_at: string
          user_id: string
          username: string
        }[]
      }
      admin_ban: {
        Args: {
          _hours?: number
          _permanent?: boolean
          _reason?: string
          _username: string
        }
        Returns: Json
      }
      admin_ban_list: {
        Args: Record<PropertyKey, never>
        Returns: {
          active: boolean
          auto: boolean
          banned_by: string
          created_at: string
          expires_at: string
          id: string
          identity_count: number
          is_permanent: boolean
          kind: string
          last_content_type: string
          last_kind: string
          reason: string
          strike_count: number
          user_id: string
          username: string
        }[]
      }
      admin_bans: {
        Args: Record<PropertyKey, never>
        Returns: {
          active: boolean
          auto: boolean
          banned_by: string
          created_at: string
          expires_at: string
          id: string
          is_permanent: boolean
          kind: string
          reason: string
          report_count: number
          user_id: string
          username: string
        }[]
      }
      admin_bot_logs: {
        Args: { p_limit?: number }
        Returns: {
          action: string
          actor: string
          auto: boolean
          content_excerpt: string
          content_id: string
          content_type: string
          created_at: string
          expires_at: string
          id: string
          is_permanent: boolean
          kind: string
          reason: string
          strike_count: number
          user_id: string
          username: string
        }[]
      }
      admin_coin_venmo_orders: { Args: { _limit?: number }; Returns: Json }
      admin_create_subscription_code: {
        Args: {
          _code: string
          _expires_at?: string
          _max_uses: number
          _months: number
          _plan: string
        }
        Returns: Json
      }
      admin_credit_coins: {
        Args: {
          _coins: number
          _diamonds?: number
          _reason?: string
          _user_id: string
        }
        Returns: {
          balance: number
          diamonds: number
          last_gift_id: string | null
          paid_balance: number
          total_earned: number
          total_recharged: number
          total_spent: number
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "user_coins"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_delete_reported_post: {
        Args: { _report_id: string }
        Returns: Json
      }
      admin_delete_subscription_code: { Args: { _code: string }; Returns: Json }
      admin_dismiss_report: { Args: { _report_id: string }; Returns: Json }
      admin_follower_payouts: { Args: { _limit?: number }; Returns: Json }
      admin_grant_lifetime: {
        Args: { _handle: string; _plan: string }
        Returns: Json
      }
      admin_hidden_content: {
        Args: { _limit?: number }
        Returns: {
          banned_by: string
          body: string
          content_id: string
          content_type: string
          created_at: string
          hidden_at: string
          likes: number
          media_url: string
          preview: string
          reason: string
          report_reason: string
          reported_by: string
          status: string
          thumbnail_blurred: boolean
          thumbnail_url: string
          user_id: string
          username: string
          views: number
        }[]
      }
      admin_hide_content: {
        Args: { _content_id: string; _content_type: string; _reason?: string }
        Returns: Json
      }
      admin_keep_hidden: {
        Args: { _content_id: string; _content_type: string }
        Returns: Json
      }
      admin_list_lifetime: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_list_subscription_codes: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_list_videos_for_kids: {
        Args: { _filter?: string; _limit?: number; _search?: string }
        Returns: {
          caption: string
          created_at: string
          hidden: boolean
          id: string
          is_mature: boolean
          is_paid: boolean
          is_tiktok: boolean
          kid_age_group: string
          kid_safe: boolean
          username: string
          video_url: string
        }[]
      }
      admin_mark_creator_payout_paid: {
        Args: { p_note?: string; p_payout_id: string }
        Returns: Json
      }
      admin_mark_payout_paid: {
        Args: { _method?: string; _note?: string; _reward_id: string }
        Returns: Json
      }
      admin_moderation_log: {
        Args: { _limit?: number }
        Returns: {
          action: string
          actor: string
          auto: boolean
          created_at: string
          expires_at: string
          id: string
          is_permanent: boolean
          reason: string
          report_count: number
          username: string
        }[]
      }
      admin_payout_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_payouts: { Args: { p_limit?: number }; Returns: Json }
      admin_reports: {
        Args: { _limit?: number }
        Returns: {
          action_taken: string
          created_at: string
          details: string
          id: string
          reason: string
          reported_user_id: string
          reported_username: string
          reported_video_id: string
          reporter_username: string
          status: string
          video_id: string
        }[]
      }
      admin_reset_profile_customization: {
        Args: { _target_user_id?: string; _target_username?: string }
        Returns: Json
      }
      admin_restore_all_auto_banned: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_restore_hidden: {
        Args: { _content_id: string; _content_type: string }
        Returns: Json
      }
      admin_review_adult_verification: {
        Args: { _approve: boolean; _reason?: string; _user_id: string }
        Returns: Json
      }
      admin_review_age_verification: {
        Args: { _approve: boolean; _reason?: string; _user_id: string }
        Returns: Json
      }
      admin_review_coin_venmo_order: {
        Args: { _action: string; _note?: string; _order_id: string }
        Returns: Json
      }
      admin_review_decide: {
        Args: { _action: string; _id: string }
        Returns: string
      }
      admin_review_queue: {
        Args: { _limit?: number }
        Returns: {
          content_id: string
          content_type: string
          created_at: string
          id: string
          level: number
          payload: Json
          reason: string
          status: string
          username: string
        }[]
      }
      admin_revoke_lifetime: { Args: { _user_id: string }; Returns: Json }
      admin_search_users: { Args: { _q: string }; Returns: Json }
      admin_set_subscription_code_active: {
        Args: { _active: boolean; _code: string }
        Returns: Json
      }
      admin_set_video_kid_safe: {
        Args: { _age_group?: string; _kid_safe: boolean; _video_id: string }
        Returns: Json
      }
      admin_unban: { Args: { _username: string }; Returns: Json }
      admin_warnings: {
        Args: { _limit?: number }
        Returns: {
          consumed: boolean
          content_id: string
          content_type: string
          created_at: string
          id: string
          reason: string
          user_id: string
          username: string
        }[]
      }
      adult_id_approved: { Args: { _uid: string }; Returns: boolean }
      am_apply: {
        Args: { _ctype: string; _id: string; _row: Json }
        Returns: string
      }
      am_classify: { Args: { _scope: string; _text: string }; Returns: string }
      am_has_column: {
        Args: { _column: string; _table: string }
        Returns: boolean
      }
      am_hide: {
        Args: {
          _content_id: string
          _content_type: string
          _level?: number
          _payload?: Json
          _reason: string
          _thumbnail_blurred?: boolean
          _thumbnail_url?: string
          _user_id?: string
          _username?: string
        }
        Returns: string
      }
      am_i_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      am_is_hate: { Args: { _text: string }; Returns: boolean }
      am_level: { Args: { _kind: string; _text: string }; Returns: number }
      am_restore: {
        Args: { _content_id: string; _content_type: string }
        Returns: string
      }
      am_review: {
        Args: {
          _content_id: string
          _content_type: string
          _payload?: Json
          _reason: string
          _user_id?: string
          _username?: string
        }
        Returns: string
      }
      am_text_for: { Args: { _ctype: string; _v: Json }; Returns: string }
      am_warn: {
        Args: {
          _content_id: string
          _content_type: string
          _payload?: Json
          _reason: string
          _user_id?: string
          _username?: string
        }
        Returns: string
      }
      app_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          is_maintenance: boolean
          maintenance_message: string
          updated_at: string
        }[]
      }
      apply_moderation: {
        Args: {
          _action: string
          _actor?: string
          _auto?: boolean
          _hours?: number
          _kind?: string
          _permanent?: boolean
          _reason: string
          _report_count?: number
          _user_id: string
          _username: string
          _window_hours?: number
        }
        Returns: Json
      }
      award_first_follower_reward: {
        Args: { _user_id: string; _username?: string }
        Returns: Json
      }
      award_gta6_badge: { Args: Record<PropertyKey, never>; Returns: boolean }
      ban_identity: {
        Args: {
          p_kind: string
          p_reason: string
          p_user_id: string
          p_username: string
          p_value: string
        }
        Returns: undefined
      }
      ban_status_for_handle: {
        Args: { _handle: string }
        Returns: {
          expires_at: string
          is_banned: boolean
          is_permanent: boolean
          reason: string
        }[]
      }
      banned_handles: { Args: Record<PropertyKey, never>; Returns: string[] }
      can_notify: { Args: { _target: string }; Returns: boolean }
      can_read_avatar_object: { Args: { _name: string }; Returns: boolean }
      can_read_video_object: { Args: { _name: string }; Returns: boolean }
      can_send_dm: {
        Args: { _recipient_id: string; _sender_id: string }
        Returns: boolean
      }
      can_use_country_test_mode: { Args: { _uid: string }; Returns: boolean }
      can_view_account: {
        Args: { _owner_handle: string; _owner_id: string; _viewer_id: string }
        Returns: boolean
      }
      can_view_story_highlight: {
        Args: { _owner_id: string }
        Returns: boolean
      }
      check_creator_fund: { Args: { p_user_id?: string }; Returns: Json }
      check_identity_ban: {
        Args: { p_kind: string; p_value: string }
        Returns: Json
      }
      claim_free_subscription: { Args: { p_plan_id: string }; Returns: Json }
      coin_admin_ok: { Args: Record<PropertyKey, never>; Returns: boolean }
      contains_banned_word: { Args: { _text: string }; Returns: boolean }
      create_sound_from_video: { Args: { _video_id: string }; Returns: string }
      credit_user_coins: {
        Args: { p_coins: number; p_user_id: string }
        Returns: Json
      }
      effective_account_country: { Args: { _uid: string }; Returns: string }
      end_live_session: { Args: { p_live_id: string }; Returns: undefined }
      follower_count: { Args: { _user_id: string }; Returns: number }
      get_owner_country_test_mode: { Args: { _uid: string }; Returns: string }
      get_story_viewers: {
        Args: { _story_id: string }
        Returns: {
          avatar_url: string
          display_name: string
          handle: string
          liked: boolean
          verified: boolean
          viewed_at: string
          viewer_id: string
        }[]
      }
      grant_paid_video_purchase: {
        Args: {
          p_buyer: string
          p_kind: string
          p_payment_ref?: string
          p_video_id: string
        }
        Returns: Json
      }
      handle_is_banned: { Args: { _username: string }; Returns: boolean }
      has_creator_membership: {
        Args: { _creator: string; _environment: string }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      id_check_started_at: { Args: Record<PropertyKey, never>; Returns: string }
      identity_hash: { Args: { _value: string }; Returns: string }
      increment_full_video_views: {
        Args: { video_id: string }
        Returns: undefined
      }
      increment_gif_use: { Args: { p_gif_id: string }; Returns: undefined }
      increment_share: { Args: { _video_id: string }; Returns: undefined }
      increment_sound_play: { Args: { _sound_id: string }; Returns: undefined }
      increment_sound_use: { Args: { _sound_id: string }; Returns: undefined }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_admin_uid: { Args: { _uid: string }; Returns: boolean }
      is_age_verified_adult: { Args: { _user_id?: string }; Returns: boolean }
      is_approved_follower: {
        Args: { _owner_handle: string; _owner_id: string; _viewer_id: string }
        Returns: boolean
      }
      is_banned: { Args: { _username: string }; Returns: boolean }
      is_banned_uid: { Args: { _uid: string }; Returns: boolean }
      is_banned_username: { Args: { _username: string }; Returns: boolean }
      is_codes_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_group_admin: { Args: { _group_id: string }; Returns: boolean }
      is_group_member:
        | { Args: { _group_id: string; _user_id: string }; Returns: boolean }
        | { Args: { gid: string }; Returns: boolean }
      is_group_staff: { Args: { gid: string }; Returns: boolean }
      is_kids_admin: { Args: { _uid?: string }; Returns: boolean }
      is_lifetime_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_live_mod: {
        Args: { p_live_id: string; p_user_id: string }
        Returns: boolean
      }
      is_muted: { Args: { _username: string }; Returns: boolean }
      is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_owner_uid: { Args: { _uid: string }; Returns: boolean }
      is_pending_purchase_owner: { Args: { _uid?: string }; Returns: boolean }
      is_reserved_username: { Args: { _username: string }; Returns: boolean }
      kids_mode_set: {
        Args: { p_active: boolean; p_pin: string }
        Returns: boolean
      }
      leave_live_guest: {
        Args: { p_live_id: string; p_user_id?: string }
        Returns: undefined
      }
      moderation_media_pending: {
        Args: { _limit?: number }
        Returns: {
          attempts: number
          content_id: string
          content_type: string
          created_at: string
          id: string
          media_kind: string
          media_url: string
        }[]
      }
      mute_live_user: {
        Args: { p_live_id: string; p_minutes?: number; p_user_id: string }
        Returns: string
      }
      my_account_access: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_approved: boolean
          adult_rejection_reason: string
          adult_reviewed_at: string
          adult_status: string
          adult_submitted_at: string
          country: string
          document_type: string
          exempt: boolean
          id_required: boolean
          is_adult: boolean
          rejection_reason: string
          reviewed_at: string
          status: string
          submitted_at: string
        }[]
      }
      my_adult_verification: {
        Args: Record<PropertyKey, never>
        Returns: {
          country: string
          document_type: string
          rejection_reason: string
          reviewed_at: string
          status: string
          submitted_at: string
        }[]
      }
      my_age_verification: {
        Args: Record<PropertyKey, never>
        Returns: {
          country: string
          document_type: string
          rejection_reason: string
          reviewed_at: string
          status: string
          submitted_at: string
        }[]
      }
      my_ban_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          expires_at: string
          is_banned: boolean
          is_permanent: boolean
          reason: string
        }[]
      }
      my_code_subscriptions: { Args: Record<PropertyKey, never>; Returns: Json }
      my_coin_venmo_orders: { Args: Record<PropertyKey, never>; Returns: Json }
      my_country_test_mode: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      my_creator_fund: { Args: Record<PropertyKey, never>; Returns: Json }
      my_earnings_summary: { Args: Record<PropertyKey, never>; Returns: Json }
      my_follower_reward: { Args: Record<PropertyKey, never>; Returns: Json }
      my_gift_earnings: { Args: { p_limit?: number }; Returns: Json }
      my_lifetime_subscription: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      my_offline_entitlement: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      my_paid_video_earnings: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      my_paid_video_entitlements: {
        Args: { p_full_ids?: string[]; p_short_ids?: string[] }
        Returns: {
          kind: string
          video_id: string
        }[]
      }
      my_payouts: { Args: { p_limit?: number }; Returns: Json }
      my_profile: {
        Args: Record<PropertyKey, never>
        Returns: {
          allow_messages_from_everyone: boolean
          avatar_url: string | null
          ban_reason: string | null
          banned_by: string | null
          bio: string | null
          birthday: string | null
          cover_deleted_at: string | null
          cover_hidden: boolean
          cover_url: string | null
          created_at: string
          display_name: string | null
          handle: string
          hidden: boolean
          hidden_at: string | null
          hidden_by: string | null
          hidden_reason: string | null
          id: string
          is_admin: boolean
          is_banned: boolean
          is_muted: boolean
          is_private: boolean
          links: NonNullable<Json>
          mute_until: string | null
          onboarding_complete: boolean
          profile_visibility: NonNullable<Json>
          show_liked: boolean
          username: string | null
          venmo_handle: string | null
          warning_count: number
        }[]
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      my_purchased_videos: {
        Args: { p_limit?: number }
        Returns: {
          amount_cents: number
          caption: string
          created_at: string
          kind: string
          purchase_id: string
          thumbnail_url: string
          username: string
          video_id: string
          video_url: string
        }[]
      }
      my_real_balance: { Args: Record<PropertyKey, never>; Returns: number }
      my_strike_status: { Args: Record<PropertyKey, never>; Returns: Json }
      my_tiktok_account: {
        Args: Record<PropertyKey, never>
        Returns: {
          avatar_url: string
          connected_at: string
          display_name: string
          follower_count: number
          following_count: number
          last_synced_at: string
          likes_count: number
          open_id: string
          scope: string
          username: string
          video_count: number
        }[]
      }
      my_wallet: { Args: Record<PropertyKey, never>; Returns: Json }
      my_warning_count: { Args: Record<PropertyKey, never>; Returns: number }
      norm_handle: { Args: { _handle: string }; Returns: string }
      owner_grant_lifetime: {
        Args: { _handle: string; _plan?: string }
        Returns: Json
      }
      owner_revoke_lifetime: { Args: { _handle: string }; Returns: Json }
      owner_unban: { Args: { p_username: string }; Returns: Json }
      paid_video_lock_state: {
        Args: { p_full_ids?: string[]; p_short_ids?: string[] }
        Returns: {
          kind: string
          owned: boolean
          price_cents: number
          video_id: string
        }[]
      }
      paid_video_split: {
        Args: { p_amount_cents: number }
        Returns: {
          creator_cents: number
          platform_cents: number
        }[]
      }
      parent_controls_get: {
        Args: Record<PropertyKey, never>
        Returns: {
          age_group: string
          blocked_creators: string[]
          blocked_video_ids: string[]
          has_pin: boolean
          kids_mode_active: boolean
          time_limit_minutes: number
          updated_at: string
        }[]
      }
      parent_controls_update: {
        Args: {
          p_age_group: string
          p_blocked_creators: string[]
          p_blocked_video_ids: string[]
          p_time_limit_minutes: number
        }
        Returns: boolean
      }
      parent_pin_check: { Args: { p_pin: string }; Returns: boolean }
      parent_pin_set: {
        Args: { p_current_pin: string; p_new_pin: string }
        Returns: boolean
      }
      personalized_feed_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      pexels_claim_run: {
        Args: { p_interval_minutes: number; p_trigger: string }
        Returns: string
      }
      pin_live_message: {
        Args: { p_live_id: string; p_message: Json }
        Returns: Json
      }
      profile_customization_is_admin: {
        Args: { _uid?: string }
        Returns: boolean
      }
      profile_plan_badge: { Args: { _handle: string }; Returns: string }
      profile_public_counts: { Args: { _username: string }; Returns: Json }
      public_account_settings: {
        Args: { p_ids: string[] }
        Returns: {
          settings: Json
          user_id: string
        }[]
      }
      public_verified_accounts: {
        Args: Record<PropertyKey, never>
        Returns: {
          handle: string
          user_id: string
        }[]
      }
      purchase_paid_video: {
        Args: { p_kind: string; p_paid_with?: string; p_video_id: string }
        Returns: Json
      }
      record_dating_swipe: {
        Args: { _action: string; _note?: string; _to_user_id: string }
        Returns: Json
      }
      record_story_view: { Args: { _story_id: string }; Returns: undefined }
      record_video_view: { Args: { p_video_id: string }; Returns: Json }
      redeem_subscription_code: { Args: { _code: string }; Returns: Json }
      register_device: { Args: { p_device_id: string }; Returns: Json }
      remove_follower: { Args: { _follower_username: string }; Returns: Json }
      remove_live_mod: {
        Args: { p_live_id: string; p_user_id: string }
        Returns: number
      }
      report_content: {
        Args: {
          _details?: string
          _reason: string
          _reported_username: string
          _video_id: string
        }
        Returns: Json
      }
      request_follow: { Args: { _target_username: string }; Returns: Json }
      request_follower_payout: {
        Args: { _venmo_handle: string }
        Returns: Json
      }
      request_join_live: { Args: { p_live_id: string }; Returns: string }
      request_payout: {
        Args: { p_amount?: number; p_destination?: string; p_method?: string }
        Returns: Json
      }
      respond_follow_request: {
        Args: { _accept: boolean; _request_id: string }
        Returns: Json
      }
      respond_join_request: {
        Args: { p_accept: boolean; p_request_id: string }
        Returns: string
      }
      review_account_verification: {
        Args: { _approve: boolean; _reason?: string; _user_id: string }
        Returns: undefined
      }
      review_manual_venmo_purchase: {
        Args: { p_approve: boolean; p_order_id: string }
        Returns: Json
      }
      safety_account_ban_sweep: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      safety_account_strikes: { Args: { _uid: string }; Returns: number }
      safety_apply_media_verdict: {
        Args: {
          _content_id: string
          _content_type: string
          _media_kind?: string
          _media_url?: string
          _verdict: Json
        }
        Returns: string
      }
      safety_ban_account: {
        Args: { _handle?: string; _reason?: string; _uid: string }
        Returns: string
      }
      safety_ban_threshold: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      safety_bot_uid: { Args: Record<PropertyKey, never>; Returns: string }
      safety_check: {
        Args: {
          _id: string
          _owner: string
          _scope: string
          _text: string
          _type: string
        }
        Returns: string
      }
      safety_classify: {
        Args: { _scope?: string; _text: string }
        Returns: string
      }
      safety_enqueue_media: {
        Args: {
          _content_id: string
          _content_type: string
          _media_kind: string
          _media_url: string
        }
        Returns: undefined
      }
      safety_extra_reason: { Args: { _text: string }; Returns: string }
      safety_fingerprint_hit: { Args: { _hash: string }; Returns: string }
      safety_has_word: {
        Args: { _n: string; _p: string; _sq: string }
        Returns: boolean
      }
      safety_is_allowlisted: {
        Args: { _content_id: string; _content_type: string }
        Returns: boolean
      }
      safety_is_owner_handle: { Args: { _username: string }; Returns: boolean }
      safety_media_failed: {
        Args: {
          _content_id: string
          _content_type: string
          _error: string
          _media_kind?: string
        }
        Returns: undefined
      }
      safety_media_for: {
        Args: { _ctype: string; _v: Json }
        Returns: {
          media_kind: string
          media_url: string
        }[]
      }
      safety_media_queue_stats: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      safety_media_requeue: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      safety_media_resolve_pending: { Args: { _limit?: number }; Returns: Json }
      safety_normalize: { Args: { _text: string }; Returns: string }
      safety_owner_id_for: {
        Args: { _ctype: string; _v: Json }
        Returns: string
      }
      safety_preview_for: {
        Args: { _ctype: string; _v: Json }
        Returns: string
      }
      safety_reason: { Args: { _kind: string }; Returns: string }
      safety_reporter_trusted: {
        Args: { _reporter_id: string; _video_owner?: string }
        Returns: boolean
      }
      safety_restore: {
        Args: {
          _content_id: string
          _content_type: string
          _restored_by?: string
        }
        Returns: boolean
      }
      safety_sweep: { Args: { _limit?: number }; Returns: Json }
      safety_table_for: { Args: { _content_type: string }; Returns: string }
      safety_takedown: {
        Args: {
          _content_id: string
          _content_type: string
          _media_kind?: string
          _media_verdict?: Json
          _payload?: Json
          _reason: string
          _thumbnail_blurred?: boolean
          _thumbnail_url?: string
          _user_id?: string
          _username?: string
        }
        Returns: string
      }
      safety_text_for: { Args: { _ctype: string; _v: Json }; Returns: string }
      send_live_gift: {
        Args: {
          p_coins: number
          p_gift_type: string
          p_live_id: string
          p_quantity?: number
          p_receiver_id: string
        }
        Returns: {
          balance: number
          gift_id: string
        }[]
      }
      set_app_status: {
        Args: { _maintenance: boolean; _message?: string }
        Returns: undefined
      }
      set_event_reminder: {
        Args: { _event_slug?: string; _going: boolean; _remind: boolean }
        Returns: {
          created_at: string
          event_id: string
          going: boolean
          id: string
          remind: boolean
          reminded_day_before: boolean
          reminded_half_hour: boolean
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "event_reminders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_live_comments: {
        Args: { p_live_id: string; p_off: boolean }
        Returns: boolean
      }
      set_my_venmo_handle: { Args: { p_handle: string }; Returns: Json }
      set_owner_country_test_mode: { Args: { _mode: string }; Returns: string }
      set_video_sound: {
        Args: { _sound_id: string; _video_id: string }
        Returns: undefined
      }
      show_limit: { Args: Record<PropertyKey, never>; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      sound_title_for_video: {
        Args: { _caption: string; _username: string }
        Returns: string
      }
      stage_add_performer: {
        Args: {
          _event_slug?: string
          _rights_note?: string
          _song_kind?: string
          _song_title: string
          _username: string
        }
        Returns: {
          created_at: string
          event_id: string
          id: string
          position: number
          rights_note: string | null
          song_kind: string
          song_title: string
          status: string
          updated_at: string
          user_id: string | null
          username: string
        }
        SetofOptions: {
          from: "*"
          to: "stage_performers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      stage_bring_on: {
        Args: { _id: string }
        Returns: {
          current_performer_id: string | null
          event_id: string
          is_live: boolean
          started_at: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "stage_state"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      stage_end: {
        Args: { _event_slug?: string }
        Returns: {
          current_performer_id: string | null
          event_id: string
          is_live: boolean
          started_at: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "stage_state"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      stage_next_singer: {
        Args: { _event_slug?: string }
        Returns: {
          current_performer_id: string | null
          event_id: string
          is_live: boolean
          started_at: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "stage_state"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      stage_remove_performer: { Args: { _id: string }; Returns: undefined }
      submit_account_verification: {
        Args: { _category: string; _evidence_url: string; _explanation: string }
        Returns: undefined
      }
      submit_adult_verification: {
        Args: {
          _country?: string
          _document_path: string
          _document_type: string
          _id_date_of_birth?: string
          _selfie_path: string
        }
        Returns: string
      }
      submit_age_verification: {
        Args: {
          _country?: string
          _document_path: string
          _document_type: string
          _id_date_of_birth?: string
          _selfie_path: string
        }
        Returns: string
      }
      submit_coin_venmo_payment: {
        Args: { _order_id: string; _payer_handle: string; _venmo_note?: string }
        Returns: Json
      }
      take_follower_reward_notice: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      tiktok_claim_run: {
        Args: { p_interval_minutes: number; p_trigger: string }
        Returns: string
      }
      unmute_live_user: {
        Args: { p_live_id: string; p_user_id: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user"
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
      app_role: ["admin", "moderator", "user"],
    },
  },
} as const
