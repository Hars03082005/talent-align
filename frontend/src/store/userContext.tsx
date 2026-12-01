// frontend/src/store/userContext.tsx

import React, { createContext, useContext, useState, useEffect } from 'react';
import { ExtendedUserProfile } from '../types';
import { api } from '../api/client';

interface UserContextType {
  userId: string;
  sessionId: string;
  setSessionId: (id: string) => void;
  user: ExtendedUserProfile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  updateUser: (data: Partial<ExtendedUserProfile>) => Promise<void>;
  savedJobIds: Set<string>;
  toggleSaveJob: (jobId: string) => Promise<void>;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export const UserProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [userId] = useState<string>(() => {
    const stored = localStorage.getItem('pta_user_id');
    return stored && stored !== 'demo-candidate-001' ? stored : crypto.randomUUID();
  });
  const [sessionId, setSessionIdState] = useState<string>(() => {
    const stored = localStorage.getItem('pta_session_id');
    return stored && stored !== 'session-demo-001' ? stored : '';
  });
  const [user, setUser] = useState<ExtendedUserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [savedJobIds, setSavedJobIds] = useState<Set<string>>(new Set());

  const setSessionId = (id: string) => {
    setSessionIdState(id);
    localStorage.setItem('pta_session_id', id);
  };

  const refreshProfile = async () => {
    try {
      setLoading(true);
      const profile = await api.getProfile(userId);
      setUser(profile);
      try {
        const saved = await api.getSavedJobs(userId);
        setSavedJobIds(new Set(saved.map((j) => j.id)));
      } catch {
        // ignore
      }
    } catch (e) {
      setUser(null);
      setSavedJobIds(new Set());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    localStorage.setItem('pta_user_id', userId);
    refreshProfile();
  }, [userId]);

  const updateUser = async (data: Partial<ExtendedUserProfile>) => {
    setUser(await api.updateProfile(userId, data));
  };

  const toggleSaveJob = async (jobId: string) => {
    if (savedJobIds.has(jobId)) {
      await api.removeJobApplication(userId, jobId);
      setSavedJobIds(prev => new Set([...prev].filter(id => id !== jobId)));
    } else {
      await api.saveJobApplication(userId, jobId, 'saved');
      setSavedJobIds(prev => new Set([...prev, jobId]));
    }
  };

  return (
    <UserContext.Provider
      value={{
        userId,
        sessionId,
        setSessionId,
        user,
        loading,
        refreshProfile,
        updateUser,
        savedJobIds,
        toggleSaveJob,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = (): UserContextType => {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error('useUser must be used within UserProvider');
  return ctx;
};
