import type { Candidate, Tracked } from './model';

export interface CandidateState {
  profile: Candidate | null;
  saved: Tracked[];
  progress: string[];
}

export const emptyCandidateState: CandidateState = { profile: null, saved: [], progress: [] };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

export function isCandidateState(value: unknown): value is CandidateState {
  if (!object(value) || !Array.isArray(value.saved) || !strings(value.progress)) return false;
  const profile = value.profile;
  if (profile !== null && (!object(profile) ||
    !['name', 'level', 'mode', 'target'].every(key => typeof profile[key] === 'string') ||
    !['education', 'degreeStream', 'experienceBand', 'preferredWorkStyle'].every(key => profile[key] === undefined || typeof profile[key] === 'string') ||
    !strings(profile.skills) || !strings(profile.interests))) return false;
  return value.saved.every(item => {
    if (!object(item) || typeof item.status !== 'string' || !['Saved', 'Applied', 'Interview'].includes(item.status) || !object(item.job)) return false;
    const job = item.job;
    return ['id', 'title', 'company', 'location', 'mode', 'level', 'source', 'summary', 'url'].every(key => typeof job[key] === 'string') &&
      typeof job.url === 'string' && /^https?:\/\//i.test(job.url) &&
      ['published', 'updated'].every(key => job[key] === null || typeof job[key] === 'string') &&
      strings(job.skills) && strings(job.preferred) && strings(job.qualifications);
  });
}
