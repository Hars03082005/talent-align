import { useEffect, useState } from 'react';
import { readAssessmentResult } from './assessmentResult';
import type { AssessmentResult } from './assessmentResult';
import { supabaseCandidate, supabaseEnabled } from './supabaseCandidate';

const endpoint = '/api/workspace/assessment';
const storagePrefix = 'talentalign.workspace.assessment.';
const hosted = import.meta.env.MODE === 'site' || supabaseEnabled;

function readCached(key: string) {
  try { return readAssessmentResult(JSON.parse(localStorage.getItem(storagePrefix + key) ?? 'null')); }
  catch { return null; }
}

function cache(key: string, result: AssessmentResult) {
  try {
    localStorage.setItem(storagePrefix + key, JSON.stringify(result));
    return true;
  } catch { return false; }
}

type SyncState = 'checking' | 'saving' | 'account' | 'browser' | 'memory' | 'unavailable';

interface AccountAssessment {
  account: string;
  result: AssessmentResult | null;
}

async function accountAssessment(options?: RequestInit): Promise<AccountAssessment | null> {
  const response = await fetch(endpoint, options);
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Assessment sync is unavailable.');
  const data = await response.json();
  if (typeof data.account !== 'string') throw new Error('Invalid assessment response.');
  return { account: data.account, result: readAssessmentResult(data.result) };
}

async function sync(account: string, result: AssessmentResult, signal?: AbortSignal) {
  try {
    return await accountAssessment({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-TalentAlign-Account': account },
      body: JSON.stringify(result),
      signal,
    });
  } catch { return null; }
}

export function useSavedAssessment(legacy: AssessmentResult | null, supabaseAccount?: string | null) {
  const [account, setAccount] = useState<string | null>(null);
  const [result, setResult] = useState(() => hosted ? null : readCached('browser'));
  const [status, setStatus] = useState<SyncState>(hosted ? 'checking' : 'browser');

  useEffect(() => {
    if (!hosted) return;
    const controller = new AbortController();
    async function load() {
      try {
        let saved: AccountAssessment | null;
        if (supabaseAccount === undefined) {
          saved = await accountAssessment({ signal: controller.signal });
        } else if (supabaseAccount && supabaseCandidate) {
          const { data, error } = await supabaseCandidate.rpc('read_candidate_assessment').abortSignal(controller.signal);
          if (error || data?.account !== supabaseAccount) throw new Error('Assessment sync is unavailable.');
          saved = { account: data.account, result: readAssessmentResult(data.result) };
        } else {
          saved = null;
        }
        if (controller.signal.aborted) return;
        if (!saved) {
          setResult(readCached('browser'));
          setStatus('browser');
          return;
        }
        const cacheKey = (supabaseEnabled ? 'supabase.' : '') + saved.account;
        const local = readCached(cacheKey);
        setAccount(saved.account);
        if (local && (!saved.result || (local.completedAt ?? 0) > (saved.result.completedAt ?? 0))) {
          setResult(local);
          if (supabaseEnabled) {
            setStatus('browser');
            return;
          }
          setStatus('saving');
          const updated = await sync(saved.account, local, controller.signal);
          if (controller.signal.aborted) return;
          if (updated?.account === saved.account && updated.result) {
            cache(saved.account, updated.result);
            setResult(updated.result);
            setStatus('account');
          } else {
            setStatus('browser');
          }
          return;
        }
        setResult(saved.result);
        if (saved.result) {
          cache(cacheKey, saved.result);
          setStatus('account');
        } else {
          setStatus('browser');
        }
      } catch {
        if (!controller.signal.aborted) {
          setStatus('unavailable');
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [supabaseAccount]);

  async function saveAssessment(next: AssessmentResult) {
    if (status === 'unavailable' && !account && !supabaseAccount) {
      setResult(next);
      return;
    }
    const activeAccount = supabaseAccount ?? account;
    const localSaved = cache(activeAccount ? (supabaseEnabled ? 'supabase.' : '') + activeAccount : 'browser', next);
    setResult(next);
    setStatus(activeAccount ? 'saving' : localSaved ? 'browser' : 'memory');
    if (!activeAccount) return;
    let updated: AccountAssessment | null;
    if (supabaseEnabled && supabaseCandidate) {
      try {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(next)));
        const attemptKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        const { data, error } = await supabaseCandidate.rpc('record_candidate_assessment', {
          expected_account: activeAccount, attempt_key: attemptKey, result: next,
        });
        updated = error || data?.account !== activeAccount ? null : { account: data.account, result: readAssessmentResult(data.result) };
      } catch {
        updated = null;
      }
    } else {
      updated = await sync(activeAccount, next);
    }
    if (updated?.account === activeAccount && updated.result) {
      cache((supabaseEnabled ? 'supabase.' : '') + activeAccount, updated.result);
      setResult(updated.result);
      setStatus('account');
    } else {
      setStatus(localSaved ? 'browser' : 'memory');
    }
  }

  const browserResult = readCached('browser') ?? legacy;
  return {
    result: account || status === 'checking' || status === 'unavailable' ? result : result ?? legacy,
    status,
    saveAssessment,
    importAssessment: account && !result && browserResult ? () => saveAssessment(browserResult) : undefined,
    retryAssessment: (account || supabaseAccount) && result && (status === 'browser' || status === 'memory') ? () => saveAssessment(result) : undefined,
  };
}
