import { createClient } from '@supabase/supabase-js';

export const supabaseEnabled = import.meta.env.VITE_CANDIDATE_STORE === 'supabase';
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

function client() {
  if (!supabaseEnabled || !url || !key) return null;
  // Publishable keys are intentionally included in the browser bundle.
  if (!key.startsWith('sb_publishable_') || !url.startsWith('https://')) return null;
  try {
    return createClient(url, key, { auth: { flowType: 'pkce' } });
  } catch {
    return null;
  }
}

export const supabaseCandidate = client();
