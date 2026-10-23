import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BATCH_MARKER = 'roopantaran-central-hrms-test-accounts-v1';
const EMAIL_DOMAIN = 'example.com';

function parseCsvRow(row) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < row.length; index += 1) {
    const char = row[index];
    if (char === '"' && quoted && row[index + 1] === '"') { cell += '"'; index += 1; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { cells.push(cell); cell = ''; }
    else cell += char;
  }
  if (quoted) throw new Error('The test-account CSV contains an unterminated quoted field.');
  cells.push(cell);
  return cells;
}

async function readSampleSevaks(csvPath) {
  const content = await readFile(csvPath, 'utf8');
  const rows = content.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map(parseCsvRow);
  const header = rows.shift()?.map((cell) => cell.trim().toLowerCase());
  if (!header || !['sevak_id', 'department'].every((column) => header.includes(column))) {
    throw new Error('The Sevak sample CSV must include sevak_id and department columns.');
  }
  const index = Object.fromEntries(header.map((name, column) => [name, column]));
  const samples = rows.map((row) => ({ id: row[index.sevak_id]?.trim(), departmentName: row[index.department]?.trim() }));
  if (samples.length !== 50 || samples.some((sample) => !sample.id || !sample.departmentName) || new Set(samples.map((sample) => sample.id)).size !== samples.length) {
    throw new Error(`The Sevak sample CSV must contain exactly 50 rows with unique IDs and departments; found ${samples.length}.`);
  }
  return samples;
}

export function makeTestAccountPlan(departments, sampleSevaks) {
  const active = [...departments].filter((department) => department.is_active).sort((a, b) => a.name.localeCompare(b.name));
  if (active.length < 5) throw new Error(`At least five active departments are required; Supabase returned ${active.length}.`);
  if (sampleSevaks?.length !== 50) throw new Error('Exactly 50 Sevak sample rows are required.');
  const sampledDepartments = [...new Set(sampleSevaks.map((sample) => sample.departmentName))].slice(0, 5);
  if (sampledDepartments.length < 5) throw new Error('The sample data must cover at least five departments for the Sevak Leaders.');
  const leaderDepartments = sampledDepartments.map((name) => active.find((department) => department.name.trim().toLowerCase() === name.toLowerCase()));
  if (leaderDepartments.some((department) => !department)) {
    throw new Error(`The sample data requires active departments: ${sampledDepartments.join(', ')}.`);
  }
  const sevakDepartments = sampleSevaks.map((sample) => {
    const department = active.find((item) => item.name.trim().toLowerCase() === sample.departmentName.toLowerCase());
    if (!department) throw new Error(`The Sevak sample requires an active department named ${sample.departmentName}.`);
    return department;
  });
  const accounts = [
    ...Array.from({ length: 3 }, (_, index) => ({ key: `admin-${String(index + 1).padStart(2, '0')}`, kind: 'admin', email: `roopantaran.hrms.admin${String(index + 1).padStart(2, '0')}@${EMAIL_DOMAIN}`, name: `HRMS Test Admin ${String(index + 1).padStart(2, '0')}` })),
    ...Array.from({ length: 5 }, (_, index) => ({ key: `leader-${String(index + 1).padStart(2, '0')}`, kind: 'leader', email: `roopantaran.hrms.leader${String(index + 1).padStart(2, '0')}@${EMAIL_DOMAIN}`, name: `HRMS Test Sevak Leader ${String(index + 1).padStart(2, '0')}`, profileId: `HRMS-TEST-LEADER-${String(index + 1).padStart(2, '0')}`, mobile: `+1555555${String(100 + index).padStart(4, '0')}`, department: leaderDepartments[index] })),
    ...sampleSevaks.map((sample, index) => ({ key: `sevak-${String(index + 1).padStart(3, '0')}`, kind: 'sevak', email: `roopantaran.hrms.sevak${String(index + 1).padStart(3, '0')}@${EMAIL_DOMAIN}`, name: `HRMS Test Sevak ${String(index + 1).padStart(3, '0')}`, profileId: `HRMS-TEST-SEVAK-${String(index + 1).padStart(4, '0')}`, mobile: `+1555555${String(105 + index).padStart(4, '0')}`, department: sevakDepartments[index] })),
  ];
  return accounts;
}

function csvCell(value) {
  const text = String(value ?? '');
  return `"${text.replaceAll('"', '""')}"`;
}

export async function readCredentialCsv(csvPath) {
  try {
    const content = await readFile(csvPath, 'utf8');
    const rows = content.split(/\r?\n/).filter(Boolean);
    const credentials = new Map();
    for (const row of rows.slice(1)) {
      const cells = parseCsvRow(row);
      if (cells[0]) credentials.set(cells[0], { email: cells[1], password: cells[2], kind: cells[3], name: cells[4], status: cells[5] });
    }
    return credentials;
  } catch (error) {
    if (error?.code === 'ENOENT') return new Map();
    throw error;
  }
}

async function writeCredentialCsv(csvPath, rows) {
  await mkdir(path.dirname(csvPath), { recursive: true });
  const header = ['key', 'email', 'password', 'type', 'name', 'status'].join(',');
  const body = [...rows.values()].map((row) => [row.key, row.email, row.password, row.kind, row.name, row.status].map(csvCell).join(',')).join('\n');
  const temporaryPath = `${csvPath}.tmp`;
  await writeFile(temporaryPath, `${header}\n${body}${body ? '\n' : ''}`, { encoding: 'utf8', mode: 0o600 });
  await rename(temporaryPath, csvPath);
  try { await (await import('node:fs/promises')).chmod(csvPath, 0o600); } catch { /* Windows ACLs govern private files on Windows. */ }
}

async function listAllUsers(admin) {
  const users = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Supabase Auth users could not be inspected: ${error.message}`);
    users.push(...(data.users ?? []));
    if ((data.users ?? []).length < 1000) return users;
  }
}

export async function verifyProvisionedAccounts({ userClient, adminClient, accounts }) {
  const [users, profilesResult, rolesResult] = await Promise.all([
    listAllUsers(adminClient),
    userClient.from('sevak_profiles').select('id,sevak_id,auth_user_id,department_id,status,approval_status').or('sevak_id.like.HRMS-TEST-LEADER-%,sevak_id.like.HRMS-TEST-SEVAK-%'),
    userClient.from('sevak_role_assignments').select('id,user_id,role,department_id'),
  ]);
  if (profilesResult.error) throw new Error(`Final verification could not read Sevak profiles: ${profilesResult.error.message}`);
  if (rolesResult.error) throw new Error(`Final verification could not read role assignments: ${rolesResult.error.message}`);

  const usersByEmail = new Map(users.map((user) => [user.email?.toLowerCase(), user]));
  const profilesById = new Map((profilesResult.data ?? []).map((profile) => [profile.sevak_id, profile]));
  const roleRows = rolesResult.data ?? [];
  const verifiedUserIds = new Set();
  const verifiedProfileUserIds = new Set();
  const errors = [];
  for (const account of accounts) {
    const user = usersByEmail.get(account.email.toLowerCase());
    if (!user || user.app_metadata?.test_account_batch !== BATCH_MARKER || user.app_metadata?.test_account_key !== account.key) {
      errors.push(`Auth account ${account.email} is missing or has unexpected ownership metadata.`);
      continue;
    }
    if (verifiedUserIds.has(user.id)) errors.push(`Auth account ${account.email} shares a user ID with another test account.`);
    verifiedUserIds.add(user.id);

    if (account.kind === 'admin') {
      if (!roleRows.some((row) => row.user_id === user.id && row.role === 'admin' && row.department_id === null)) {
        errors.push(`Admin role verification failed for ${account.email}.`);
      }
      continue;
    }

    const profile = profilesById.get(account.profileId);
    if (!profile) {
      errors.push(`Profile ${account.profileId} is missing.`);
      continue;
    }
    if (profile.auth_user_id !== user.id) errors.push(`Profile ${account.profileId} is not linked to ${account.email}.`);
    if (verifiedProfileUserIds.has(profile.auth_user_id)) errors.push(`Profile ${account.profileId} shares an Auth user with another profile.`);
    verifiedProfileUserIds.add(profile.auth_user_id);
    if (profile.department_id !== account.department.id) errors.push(`Profile ${account.profileId} has the wrong department link.`);
    if (profile.status !== 'active' || profile.approval_status !== 'approved') errors.push(`Profile ${account.profileId} is not active and approved.`);
    if (account.kind === 'leader' && !roleRows.some((row) => row.user_id === user.id && row.role === 'group_leader' && row.department_id === account.department.id)) {
      errors.push(`Group Leader role verification failed for ${account.email}.`);
    }
  }

  const authAccounts = accounts.filter((account) => usersByEmail.has(account.email.toLowerCase()));
  if (authAccounts.length !== 58) errors.push(`Expected 58 Auth users; found ${authAccounts.length}.`);
  if (verifiedUserIds.size !== 58) errors.push(`Expected 58 distinct Auth user IDs; found ${verifiedUserIds.size}.`);
  if (profilesById.size !== 55) errors.push(`Expected 55 linked test profiles; found ${profilesById.size}.`);
  if (verifiedProfileUserIds.size !== 55) errors.push(`Expected 55 distinct profile Auth links; found ${verifiedProfileUserIds.size}.`);
  if (errors.length) throw new Error(`Final verification failed: ${errors.join(' ')}`);
  return { authUsers: authAccounts.length, profiles: profilesById.size, linkedProfiles: verifiedProfileUserIds.size, admins: 3, leaders: 5, sevaks: 50 };
}

export async function inspectTestAccountPlan({ userClient, adminClient, csvPath, sampleCsvPath }) {
  const [departmentsResult, users, profilesResult, rolesResult] = await Promise.all([
    userClient.from('sevak_departments').select('id,name,is_active').order('name'),
    listAllUsers(adminClient),
    userClient.from('sevak_profiles').select('id,sevak_id,auth_user_id,department_id').or('sevak_id.like.HRMS-TEST-LEADER-%,sevak_id.like.HRMS-TEST-SEVAK-%'),
    userClient.from('sevak_role_assignments').select('id,user_id,role,department_id'),
  ]);
  if (departmentsResult.error) throw new Error(`Departments could not be read under the current admin session: ${departmentsResult.error.message}`);
  if (profilesResult.error) throw new Error(`Existing test profiles could not be inspected: ${profilesResult.error.message}`);
  if (rolesResult.error) throw new Error(`Existing test role assignments could not be inspected: ${rolesResult.error.message}`);
  const sampleSevaks = await readSampleSevaks(sampleCsvPath);
  const accounts = makeTestAccountPlan(departmentsResult.data ?? [], sampleSevaks);
  const existingByEmail = new Map(users.map((user) => [user.email?.toLowerCase(), user]));
  const existingByProfileId = new Map((profilesResult.data ?? []).map((profile) => [profile.sevak_id, profile]));
  const csv = await readCredentialCsv(csvPath);
  const conflicts = [];
  const planned = accounts.map((account) => {
    const user = existingByEmail.get(account.email.toLowerCase());
    const profile = account.profileId ? existingByProfileId.get(account.profileId) : null;
    if (user && user.app_metadata?.test_account_batch !== BATCH_MARKER) conflicts.push(`${account.email} already exists and is not marked as owned by this setup.`);
    if (profile && user && profile.auth_user_id !== user.id) conflicts.push(`${account.profileId} is linked to a different or missing Auth user; refusing to relink or overwrite it.`);
    if (profile && !user) conflicts.push(`${account.profileId} exists without its expected Auth user; refusing to relink or overwrite it.`);
    if (profile && account.department && profile.department_id !== account.department.id) conflicts.push(`${account.profileId} already belongs to a different department; refusing to move it.`);
    const roleExists = user && (rolesResult.data ?? []).some((row) => row.user_id === user.id && row.role === (account.kind === 'admin' ? 'admin' : 'group_leader') && row.department_id === (account.kind === 'admin' ? null : account.department.id));
    return {
      key: account.key, email: account.email, type: account.kind, name: account.name,
      profileId: account.profileId ?? null, mobile: account.mobile ?? null,
      auth: user ? 'existing (password preserved)' : 'create',
      profile: account.profileId ? (profile ? 'existing (preserved)' : 'create') : 'not applicable',
      role: account.kind === 'admin' ? `admin (global; ${roleExists ? 'existing' : 'create'})` : account.kind === 'leader' ? `group_leader (${account.department.name}; ${roleExists ? 'existing' : 'create'})` : 'none',
      departmentId: account.department?.id ?? null,
      department: account.department?.name ?? null,
      credentialSaved: Boolean(csv.get(account.key)?.password && !csv.get(account.key).password.startsWith('[pre-existing')),
    };
  });
  return { accounts, planned, departments: departmentsResult.data ?? [], conflicts, csvRows: csv };
}

export async function provisionTestAccounts({ userClient, adminClient, csvPath, sampleCsvPath, onProgress = () => {} }) {
  const inspection = await inspectTestAccountPlan({ userClient, adminClient, csvPath, sampleCsvPath });
  if (inspection.conflicts.length) throw Object.assign(new Error(inspection.conflicts.join(' ')), { status: 409, conflicts: inspection.conflicts, plan: inspection.planned });
  const users = await listAllUsers(adminClient);
  const usersByEmail = new Map(users.map((user) => [user.email?.toLowerCase(), user]));
  const existingProfiles = await userClient.from('sevak_profiles').select('id,sevak_id,auth_user_id,department_id').or('sevak_id.like.HRMS-TEST-LEADER-%,sevak_id.like.HRMS-TEST-SEVAK-%');
  if (existingProfiles.error) throw new Error(`Existing test profiles could not be inspected: ${existingProfiles.error.message}`);
  const profileRows = new Map((existingProfiles.data ?? []).map((profile) => [profile.sevak_id, profile]));
  const roleRowsResult = await userClient.from('sevak_role_assignments').select('id,user_id,role,department_id');
  if (roleRowsResult.error) throw new Error(`Existing test role assignments could not be inspected: ${roleRowsResult.error.message}`);
  const roleRows = roleRowsResult.data ?? [];
  const credentialRows = inspection.csvRows;
  const results = [];
  for (let index = 0; index < inspection.accounts.length; index += 1) {
    const account = inspection.accounts[index];
    let user = usersByEmail.get(account.email.toLowerCase());
    let credential = credentialRows.get(account.key);
    if (!user) {
      const password = credential?.status === 'pending creation' ? credential.password : randomBytes(24).toString('base64url');
      credential = { key: account.key, email: account.email, password, kind: account.kind, name: account.name, status: 'pending creation' };
      credentialRows.set(account.key, credential);
      await writeCredentialCsv(csvPath, credentialRows);
      const { data, error } = await adminClient.auth.admin.createUser({
        email: account.email,
        password,
        email_confirm: true,
        app_metadata: { test_account_batch: BATCH_MARKER, test_account_key: account.key },
        user_metadata: { test_account_type: account.kind, full_name: account.name },
      });
      if (error || !data.user) throw new Error(`Could not create ${account.email}: ${error?.message ?? 'Auth returned no user.'}`);
      user = data.user;
      credential.status = 'created';
      await writeCredentialCsv(csvPath, credentialRows);
    } else if (credential) {
      credential.status = 'existing; password unchanged';
      await writeCredentialCsv(csvPath, credentialRows);
    } else {
      credentialRows.set(account.key, { key: account.key, email: account.email, password: '[pre-existing; not retrievable]', kind: account.kind, name: account.name, status: 'existing; password unchanged' });
      await writeCredentialCsv(csvPath, credentialRows);
    }

    if (account.kind === 'admin') {
      const exists = roleRows.some((row) => row.user_id === user.id && row.role === 'admin' && row.department_id === null);
      if (!exists) {
        const { error } = await adminClient.from('sevak_role_assignments').insert({ user_id: user.id, role: 'admin', department_id: null });
        if (error) throw new Error(`Auth account exists, but admin role for ${account.email} could not be created: ${error.message}`);
      }
    } else {
      let profile = profileRows.get(account.profileId);
      if (!profile) {
        const { data, error } = await userClient.from('sevak_profiles').insert({
          sevak_id: account.profileId,
          name: account.name,
          mobile: account.mobile,
          department: account.department.name,
          department_id: account.department.id,
          status: 'active',
          approval_status: 'approved',
          auth_user_id: user.id,
        }).select('id,sevak_id,auth_user_id,department_id').single();
        if (error || !data) throw new Error(`Auth account exists, but profile ${account.profileId} could not be created: ${error?.message ?? 'Supabase returned no row.'}`);
        profile = data;
        profileRows.set(account.profileId, profile);
      }
      if (profile.auth_user_id !== user.id) throw new Error(`Profile ${account.profileId} is linked to a different Auth user; stopping without changing it.`);
      if (account.kind === 'leader') {
        const exists = roleRows.some((row) => row.user_id === user.id && row.role === 'group_leader' && row.department_id === account.department.id);
        if (!exists) {
          const { error } = await userClient.from('sevak_role_assignments').insert({ user_id: user.id, role: 'group_leader', department_id: account.department.id });
          if (error) throw new Error(`Auth and profile exist for ${account.email}, but Group Leader role could not be created: ${error.message}`);
        }
      }
    }
    results.push({ key: account.key, email: account.email, status: 'complete' });
    onProgress({ completed: index + 1, total: inspection.accounts.length, account: account.email });
  }
  const verification = await verifyProvisionedAccounts({ userClient, adminClient, accounts: inspection.accounts });
  return { completed: results.length, results, csvPath, plan: inspection.planned, verification };
}

export { BATCH_MARKER };
