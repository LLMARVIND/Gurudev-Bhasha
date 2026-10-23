import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';

interface PlannedAccount {
  key: string;
  email: string;
  type: string;
  name: string;
  profileId: string | null;
  mobile: string | null;
  auth: string;
  profile: string;
  role: string;
  department: string | null;
  departmentId: string | null;
  credentialSaved: boolean;
}

interface PreviewResult {
  planned: PlannedAccount[];
  conflicts: string[];
  counts: { admins: number; leaders: number; sevaks: number; profiles: number; accounts: number };
}

export default function TestAccountSetupPanel({ session }: { session: Session | null }) {
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [credentialsAvailable, setCredentialsAvailable] = useState(false);

  const loadPreview = async (preserveStatus = false) => {
    if (!session?.access_token) return;
    setLoading(true);
    setError('');
    if (!preserveStatus) setMessage('');
    try {
      const response = await fetch('/api/admin/test-accounts/preview', { headers: { Authorization: `Bearer ${session.access_token}` }, cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'The current account setup could not be inspected.');
      const result = data as PreviewResult;
      setPreview(result);
      setCredentialsAvailable(result.planned.some((account) => account.credentialSaved));
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof Error ? cause.message : 'Could not reach the local setup service.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadPreview(); }, [session?.access_token]);

  const downloadCredentials = async () => {
    if (!session?.access_token) return;
    setError('');
    try {
      const response = await fetch('/api/admin/test-accounts/credentials', { headers: { Authorization: `Bearer ${session.access_token}` }, cache: 'no-store' });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error ?? 'The private credential file could not be downloaded.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'roopantaran-hrms-test-accounts.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download the private credential file.');
    }
  };

  const createAccounts = async () => {
    if (!session?.access_token || !preview || preview.conflicts.length) return;
    const confirmed = window.confirm(`Create the listed test setup: ${preview.counts.accounts} Auth logins, ${preview.counts.profiles} Sevak profiles, 3 Admin roles, and 5 department Leader roles? Existing records and passwords will be preserved. New passwords will be saved in the private server CSV.`);
    if (!confirmed) return;
    setRunning(true);
    setCompleted(0);
    setError('');
    setMessage('Starting account setup…');
    try {
      const response = await fetch('/api/admin/test-accounts/create', { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error ?? 'The setup service refused to start.');
      }
      if (!response.body) throw new Error('The setup service returned no progress stream.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      let failed = false;
      let verified = false;
      while (true) {
        const { done, value } = await reader.read();
        pending += decoder.decode(value ?? new Uint8Array(), { stream: !done });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as { type: string; total?: number; completed?: number; account?: string; error?: string; verification?: { authUsers: number; profiles: number; linkedProfiles: number; admins: number; leaders: number; sevaks: number } };
          if (event.type === 'start') setMessage(`Creating and reconciling ${event.total} accounts…`);
          if (event.type === 'progress') { setCompleted(event.completed ?? 0); setCredentialsAvailable(true); }
          if (event.type === 'complete') {
            const counts = event.verification;
            if (!counts || counts.authUsers !== 58 || counts.profiles !== 55 || counts.linkedProfiles !== 55 || counts.admins !== 3 || counts.leaders !== 5 || counts.sevaks !== 50) {
              failed = true;
              setError('The setup finished writing, but its final database verification did not match the required account and profile counts. Retry is safe; existing passwords are not reset.');
            } else {
              verified = true;
              setCredentialsAvailable(true);
              setMessage('Verified in Supabase: 58 Auth users, 55 linked profiles (5 Leaders and 50 Sevaks), 3 Admin roles, and 5 department Leader roles.');
            }
          }
          if (event.type === 'error') { failed = true; setCredentialsAvailable(true); setError(event.error ?? 'Setup stopped after a partial number of changes. Retry is safe; existing passwords are not reset.'); }
        }
        if (done) break;
      }
      if (!failed && !verified) {
        failed = true;
        setCredentialsAvailable(true);
        setError('The setup service ended without a final database verification result. Retry is safe; existing passwords are not reset.');
      }
      if (!failed && verified) await loadPreview(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The setup service failed. Retry is safe; existing passwords are not reset.');
    } finally {
      setRunning(false);
    }
  };

  return <section aria-labelledby="test-account-setup-heading" className="mt-5 rounded-xl border border-amber-200 bg-amber-50/40 p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 id="test-account-setup-heading" className="font-semibold text-[#344b51]">Test account setup</h3><p className="mt-1 max-w-3xl text-sm leading-6 text-[#66777d]">Reconciles 3 Admins, 5 Sevak Leaders, and 50 Sevaks. It uses live department IDs, preserves existing passwords, and records newly generated credentials in a server private CSV.</p></div>
      <button type="button" onClick={() => void loadPreview()} disabled={loading || running} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#344b51] disabled:opacity-50">{loading ? 'Inspecting Supabase…' : 'Refresh preview'}</button>
    </div>
    {error && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {message && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-white p-3 text-sm text-emerald-800">{message}{running && ` Progress: ${completed}/58 accounts.`}</p>}
    {credentialsAvailable && <button type="button" onClick={() => void downloadCredentials()} disabled={running} className="mt-4 min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#344b51] disabled:opacity-50">Download test login credentials</button>}
    {preview && <>
      <p className="mt-4 text-sm font-medium text-[#344b51]">Planned identities: 3 Admins, 5 Leaders, 50 Sevaks; 55 linked Sevak profiles. No other accounts or records are targeted.</p>
      {preview.conflicts.length > 0 && <div role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><p className="font-semibold">Setup is blocked by existing account conflicts:</p><ul className="mt-2 list-inside list-disc">{preview.conflicts.map((item) => <li key={item}>{item}</li>)}</ul></div>}
      <div className="mt-4 max-h-96 overflow-auto rounded-lg border border-slate-200 bg-white"><table className="w-full min-w-[980px] text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-[#485a61]"><tr>{['Type', 'Login', 'Auth account', 'Profile action', 'Profile ID / mobile', 'Role and department', 'Credential'].map((label) => <th key={label} className="px-3 py-2 font-semibold">{label}</th>)}</tr></thead><tbody>{preview.planned.map((account) => <tr key={account.key} className="border-t border-slate-100"><td className="px-3 py-2">{account.type}</td><td className="px-3 py-2 font-mono">{account.email}</td><td className="px-3 py-2">{account.auth}</td><td className="px-3 py-2">{account.profile}</td><td className="px-3 py-2 font-mono">{account.profileId ? `${account.profileId} · ${account.mobile}` : '—'}</td><td className="px-3 py-2">{account.role}{account.department ? ` · ${account.department} (${account.departmentId})` : ''}</td><td className="px-3 py-2">{account.credentialSaved ? 'in private CSV' : account.auth.startsWith('existing') ? 'password preserved; unavailable' : 'generated on creation'}</td></tr>)}</tbody></table></div>
      <button type="button" onClick={() => void createAccounts()} disabled={running || loading || preview.conflicts.length > 0} className="mt-4 min-h-11 rounded-lg bg-[#bd8d36] px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{running ? 'Setting up accounts…' : 'Create listed test accounts'}</button>
    </>}
  </section>;
}
