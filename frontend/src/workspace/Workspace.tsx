import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ArrowUpRight, Bookmark, BriefcaseBusiness, BarChart3, Brain, ChevronRight, CircleUserRound, Compass, Crosshair, ListChecks, Map, Menu, Target, X } from 'lucide-react';
import snapshot from './jobs.snapshot.json';
import { Jobs } from './Jobs';
import { PlanPage, ProfilePage, RolePage, RoleMatchesPage, RolesPage, SavedPage } from './Pages';
import { CareerRoadmap } from './CareerRoadmap';
import { AssessmentPage } from './AssessmentPage';
import { applyAssessment, previousAssessment } from './assessmentResult';
import { blankCandidate } from './profile';
import { useSavedAssessment } from './useSavedAssessment';
import { emptyCandidateState, isCandidateState } from './candidateState';
import type { CandidateState } from './candidateState';
import { HostedCopilot } from './HostedCopilot';
import { SupabaseSignIn } from './SupabaseSignIn';
import { supabaseCandidate, supabaseEnabled } from './supabaseCandidate';
import type { Candidate, Feed, Job, Tracked, TrackerStatus } from './model';

function readState<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem('talentalign.workspace.' + key) ?? 'null') as T ?? fallback; }
  catch { return fallback; }
}

function useStored<T>(key: string, fallback: T) {
  const [value, set] = useState(() => readState(key, fallback));
  useEffect(() => {
    try { localStorage.setItem('talentalign.workspace.' + key, JSON.stringify(value)); } catch { /* Browser storage may be unavailable. */ }
  }, [key, value]);
  return [value, set] as const;
}

const navigation = [
  { path: '/jobs', title: 'Job explorer', icon: BriefcaseBusiness },
  { path: '/profile', title: 'Resume & profile', icon: CircleUserRound },
  { path: '/assessment', title: 'Archetype assessment', icon: Brain },
  { path: '/matches', title: 'Role matches', icon: Target },
  { path: '/roadmap', title: 'Career roadmap', icon: Map },
  { path: '/roles', title: 'Career roles', icon: BarChart3 },
  { path: '/plan', title: 'Job action plan', icon: ListChecks },
  { path: '/saved', title: 'Saved jobs', icon: Bookmark },
  ...(import.meta.env.MODE === 'site' ? [{ path: '/copilot', title: 'Career Copilot', icon: Brain }] : []),
];

const builtForSites = import.meta.env.MODE === 'site';
const candidateEndpoint = '/api/workspace/candidate';

interface AccountWorkspace {
  account: string;
  revision: number;
  state: CandidateState;
}

function browserState(): CandidateState {
  return { profile: readState('profile', null), saved: readState('saved', []), progress: readState('progress', []) };
}

async function loadWorkspace(account?: string | null): Promise<AccountWorkspace | null> {
  let value;
  if (supabaseEnabled) {
    if (!supabaseCandidate) throw new Error('Workspace sync is unavailable.');
    if (!account) return null;
    const { data, error } = await supabaseCandidate.rpc('read_candidate_workspace');
    if (error || data?.account !== account) throw new Error('Workspace sync is unavailable.');
    value = data;
  } else {
    const response = await fetch(candidateEndpoint);
    if (response.status === 401) return null;
    if (!response.ok) throw new Error('Workspace sync is unavailable.');
    value = await response.json();
  }
  if (typeof value.account !== 'string' || !Number.isSafeInteger(value.revision) || !isCandidateState(value.state)) {
    throw new Error('Invalid workspace response.');
  }
  return value;
}

function Shell({ workspace, supabaseAccount }: { workspace: AccountWorkspace | null | undefined; supabaseAccount?: string | null }) {
  const location = useLocation();
  const [state, setState] = useState(() => workspace === null ? browserState() : workspace?.state ?? emptyCandidateState);
  const [synced, setSynced] = useState(state);
  const [revision, setRevision] = useState(workspace?.revision ?? 0);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const { profile: candidate, saved, progress } = state;
  const setProfile = (profile: Candidate) => setState(previous => ({ ...previous, profile }));
  const setSaved = (update: (items: Tracked[]) => Tracked[]) => setState(previous => ({ ...previous, saved: update(previous.saved) }));
  const setProgress = (update: (items: string[]) => string[]) => setState(previous => ({ ...previous, progress: update(previous.progress) }));
  const assessment = useSavedAssessment(previousAssessment(workspace ? browserState().profile : candidate), supabaseAccount);
  const profile = assessment.result ? applyAssessment(candidate ?? blankCandidate, assessment.result) : candidate;
  const [planPath, rememberPlan] = useStored('plan', '/plan');
  const [feed, setFeed] = useState<Feed>(snapshot as Feed);
  const [loading, setLoading] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const title = navigation.find(item => location.pathname.startsWith(item.path))?.title ?? 'Job explorer';

  useEffect(() => {
    if (workspace !== null) return;
    try {
      for (const [key, value] of Object.entries(state)) localStorage.setItem('talentalign.workspace.' + key, JSON.stringify(value));
    } catch { /* The current page retains state while browser storage is unavailable. */ }
  }, [state, workspace]);

  async function saveWorkspace() {
    if (!workspace || syncing) return;
    setSyncing(true);
    setSyncError('');
    try {
      let result;
      if (supabaseEnabled && supabaseCandidate) {
        const { data, error } = await supabaseCandidate.rpc('write_candidate_workspace', {
          expected_account: workspace.account, expected_revision: revision, candidate_state: state,
        });
        if (error?.code === 'PT409') throw new Error('The account or workspace changed. Reload to get the latest saved version.');
        if (error) throw new Error('Workspace sync failed. Check your sign-in and retry.');
        result = data;
      } else {
        const response = await fetch(candidateEndpoint, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-TalentAlign-Account': workspace.account },
          body: JSON.stringify({ revision, state }),
        });
        if (response.status === 409) throw new Error('The account or workspace changed. Reload to get the latest saved version.');
        if (!response.ok) throw new Error('Workspace sync failed. Retry to save your changes.');
        result = await response.json();
      }
      if (result.account !== workspace.account || result.revision !== revision + 1) throw new Error('Could not confirm the save. Retry to verify it.');
      setRevision(result.revision);
      setSynced(state);
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : 'Workspace sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  function importBrowserState() {
    const existing = browserState();
    if (!isCandidateState(existing)) {
      setSyncError('The browser workspace contains unsupported data.');
      return;
    }
    const importedProfile = existing.profile && { ...existing.profile };
    if (importedProfile) {
      delete importedProfile.assessment;
      delete importedProfile.assessmentInterests;
      delete importedProfile.assessmentWorkStyles;
    }
    setState(previous => {
      const knownJobs = new Set(previous.saved.map(item => item.job.id));
      const addedJobs = existing.saved.filter(item => {
        if (knownJobs.has(item.job.id)) return false;
        knownJobs.add(item.job.id);
        return true;
      });
      const profile = previous.profile ?? importedProfile;
      const progress = [...new Set([...previous.progress, ...existing.progress])];
      if (profile === previous.profile && !addedJobs.length && progress.length === previous.progress.length) return previous;
      return { profile, saved: [...previous.saved, ...addedJobs], progress };
    });
  }

  const load = useCallback(async (force = false, signal?: AbortSignal) => {
    setLoading(true);
    try {
      const response = await fetch('/api/workspace/jobs' + (force ? '?refresh=1' : ''), { signal });
      if (!response.ok) throw new Error('Employer feed unavailable');
      const result = await response.json() as Feed;
      if (!Array.isArray(result.jobs)) throw new Error('Invalid employer feed');
      if (result.jobs.length) setFeed(result);
    } catch {
      if (!signal?.aborted) setFeed(previous => ({ ...previous, status: 'snapshot' }));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(false, controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    window.scrollTo(0, 0);
    setMobileMenu(false);
    if (location.pathname === '/plan' && location.search) rememberPlan(location.pathname + location.search);
  }, [location.pathname, location.search, rememberPlan]);

  function toggleSave(job: Job) {
    setSaved(items => items.some(item => item.job.id === job.id) ? items.filter(item => item.job.id !== job.id) : [...items, { job, status: 'Saved' }]);
  }

  function updateStatus(id: string, status: TrackerStatus) {
    setSaved(items => items.map(item => item.job.id === id ? { ...item, status } : item));
  }

  function toggleProgress(key: string) {
    setProgress(items => items.includes(key) ? items.filter(value => value !== key) : [...items, key]);
  }

  return <div className="workspace">
    <a href="#workspace-content" className="skip">Skip to content</a>
    {mobileMenu && <button type="button" className="mobile-overlay" onClick={() => setMobileMenu(false)} aria-label="Close navigation" />}
    <aside className={'workspace-sidebar ' + (mobileMenu ? 'open' : '')}>
      <Link className="brand" to="/jobs"><span className="brand-symbol"><Crosshair size={24} strokeWidth={2.25} /></span><span><strong>Talent<span>Align</span></strong><small>Career intelligence</small></span></Link>
      <button className="bare-icon sidebar-close" type="button" aria-label="Close navigation" onClick={() => setMobileMenu(false)}><X size={22}/></button>
      <nav aria-label="Workspace navigation"><p>WORKSPACE</p>
        {navigation.map(({ path, title: label, icon: Icon }) => <NavLink key={path} to={path === '/plan' ? planPath : path} className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}><Icon size={20} strokeWidth={1.8}/><span>{label}</span>{path === '/saved' && saved.length > 0 && <small>{saved.length}</small>}</NavLink>)}
      </nav>
      <div className="sidebar-foot">
        {!builtForSites && <a href="/legacy/matches" className="sidebar-legacy">Open full Python workspace <ArrowUpRight size={14}/></a>}
        <div className="sidebar-project"><Compass size={17}/><span>Proactive Talent Alignment for Sustainable Employment</span></div>
        <Link className="sidebar-profile" to="/profile"><span className="avatar">{profile?.name ? profile.name.charAt(0).toUpperCase() : <CircleUserRound size={21}/>}</span><span><strong>{profile?.name || 'Candidate profile'}</strong><small>{profile ? profile.skills.length + ' skills added' : 'Add your skills'}</small></span><ChevronRight size={16}/></Link>
      </div>
    </aside>
    <div className="workspace-main">
      <header className="topbar"><div className="breadcrumbs"><button type="button" aria-label="Open navigation" aria-expanded={mobileMenu} className="icon-button mobile-menu" onClick={() => setMobileMenu(!mobileMenu)}><Menu size={21}/></button><span>Workspace</span><ChevronRight size={15}/><strong>{title}</strong></div><div className="top-actions"><Link className="button outline top-profile" to="/profile"><CircleUserRound size={17}/>{profile ? 'Edit profile' : 'Set up profile'}</Link></div></header>
      <main id="workspace-content" className="workspace-content">
        {builtForSites && <div className="top-actions">
          {workspace ? <>
            <button type="button" className="button outline" disabled={syncing || state === synced} onClick={() => void saveWorkspace()}>{syncing ? 'Saving…' : syncError ? 'Retry account save' : 'Save workspace to account'}</button>
            <button type="button" className="button outline" onClick={importBrowserState}>Import browser workspace</button>
            {supabaseEnabled
              ? <button type="button" className="button outline" onClick={() => void supabaseCandidate?.auth.signOut({ scope: 'local' }).then(({ error }) => { if (error) setSyncError('Sign-out failed. Try again.'); })}>Sign out</button>
              : <a href="/signout-with-chatgpt" target="_top">Sign out</a>}
          </> : workspace === null
            ? supabaseEnabled ? <Link to="/signin">Sign in to sync</Link> : <a href="/signin-with-chatgpt" target="_top">Sign in to sync</a>
            : <span role="status">Workspace sync is unavailable. Changes are available on this page.</span>}
        </div>}
        {syncError && <p role="status">{syncError}</p>}
        {location.pathname === '/assessment' && assessment.importAssessment && <button type="button" className="button outline" disabled={assessment.status === 'saving'} onClick={() => void assessment.importAssessment?.()}>Import this browser's assessment</button>}
        <Routes>
          <Route path="/jobs" element={<Jobs feed={feed} candidate={profile?.skills.length ? profile : null} tracked={saved} toggleSave={toggleSave} loading={loading} refresh={() => void load(true)} />} />
          <Route path="/profile" element={<ProfilePage key={candidate ? 'saved' : 'new'} candidate={candidate} hasAssessment={Boolean(assessment.result)} save={setProfile} />} />
          <Route path="/assessment" element={<AssessmentPage {...assessment} />} />
          <Route path="/matches" element={<RoleMatchesPage candidate={profile} />} />
          <Route path="/roadmap" element={<CareerRoadmap candidate={profile} progress={progress} toggle={toggleProgress} />} />
          <Route path="/roles" element={<RolesPage candidate={profile} />} />
          <Route path="/roles/:id" element={<RolePage candidate={profile} />} />
          <Route path="/plan" element={new URLSearchParams(location.search).has("role") ? <Navigate replace to={"/roadmap" + location.search}/> : <PlanPage feed={feed} candidate={profile} tracked={saved} progress={progress} toggle={toggleProgress} />} />
          <Route path="/saved" element={<SavedPage tracked={saved} current={Object.fromEntries(feed.jobs.map(job => [job.id, job]))} onStatus={updateStatus} remove={id => setSaved(items => items.filter(item => item.job.id !== id))} />} />
          {builtForSites && <Route path="/copilot" element={<HostedCopilot signedIn={Boolean(workspace)} />} />}
          {supabaseEnabled && <Route path="/signin" element={supabaseAccount ? <Navigate to="/jobs" replace /> : <SupabaseSignIn />} />}
          <Route path="*" element={<Navigate to="/jobs" replace />} />
        </Routes>
      </main>
    </div>
  </div>;
}

export function Workspace() {
  const [supabaseAccount, setSupabaseAccount] = useState<string | null | undefined>(undefined);
  const [connection, setConnection] = useState<{ loading: boolean; account?: string | null; workspace?: AccountWorkspace | null }>({
    loading: builtForSites || supabaseEnabled, workspace: builtForSites || supabaseEnabled ? undefined : null,
  });
  useEffect(() => {
    if (!supabaseEnabled) return;
    if (!supabaseCandidate) {
      setSupabaseAccount(null);
      return;
    }
    const { data } = supabaseCandidate.auth.onAuthStateChange((_event, session) => {
      setSupabaseAccount(session?.user.id ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if ((!builtForSites && !supabaseEnabled) || (supabaseEnabled && supabaseAccount === undefined)) return;
    let active = true;
    void loadWorkspace(supabaseAccount).then(workspace => {
      if (active) setConnection({ loading: false, workspace, account: supabaseAccount });
    }).catch(() => {
      if (active) setConnection({ loading: false, account: supabaseAccount });
    });
    return () => { active = false; };
  }, [supabaseAccount]);
  if (connection.loading || (supabaseEnabled && connection.account !== supabaseAccount)) return <p role="status">Loading career workspace…</p>;
  return <BrowserRouter><Shell key={supabaseAccount ?? 'browser'} workspace={connection.workspace} supabaseAccount={supabaseAccount} /></BrowserRouter>;
}
