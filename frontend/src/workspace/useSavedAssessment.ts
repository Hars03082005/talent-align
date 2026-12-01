import { useEffect, useState } from 'react';
import { readAssessmentResult } from './assessmentResult';
import type { AssessmentResult } from './assessmentResult';

const endpoint = '/api/workspace/assessment';
const storagePrefix = 'talentalign.workspace.assessment.';
const hosted = import.meta.env.MODE === 'site';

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

export function useSavedAssessment(legacy: AssessmentResult | null) {
  const [account, setAccount] = useState<string | null>(null);
  const [result, setResult] = useState(() => hosted ? null : readCached('browser'));
  const [status, setStatus] = useState<SyncState>(hosted ? 'checking' : 'browser');

  useEffect(() => {
    if (!hosted) return;
    const controller = new AbortController();
    async function load() {
      try {
        const saved = await accountAssessment({ signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!saved) {
          setResult(readCached('browser'));
          setStatus('browser');
          return;
        }
        const local = readCached(saved.account);
        setAccount(saved.account);
        if ((local?.completedAt ?? 0) > (saved.result?.completedAt ?? 0) && local) {
          setResult(local);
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
          cache(saved.account, saved.result);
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
  }, []);

  async function saveAssessment(next: AssessmentResult) {
    if (status === 'unavailable' && !account) {
      setResult(next);
      return;
    }
    const localSaved = cache(account ?? 'browser', next);
    setResult(next);
    setStatus(account ? 'saving' : localSaved ? 'browser' : 'memory');
    if (!account) return;
    const updated = await sync(account, next);
    if (updated?.account === account && updated.result) {
      cache(account, updated.result);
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
    retryAssessment: account && result && (status === 'browser' || status === 'memory') ? () => saveAssessment(result) : undefined,
  };
}
