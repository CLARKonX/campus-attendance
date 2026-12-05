import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './config.js';

export const isSupabaseConfigured = Boolean(
    SUPABASE_URL
    && SUPABASE_PUBLISHABLE_KEY
    && !SUPABASE_URL.includes('YOUR_PROJECT_ID')
    && !SUPABASE_PUBLISHABLE_KEY.includes('YOUR_SUPABASE_PUBLISHABLE_KEY')
);

export const supabase = isSupabaseConfigured
    ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;
