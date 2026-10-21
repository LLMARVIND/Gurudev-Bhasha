export async function updateSevakDepartment(client, profileId, departmentId) {
  if (!profileId || !departmentId) {
    return { data: null, error: { message: 'Choose a Sevak and an active department before saving.' } };
  }
  try {
    const result = await client.from('sevak_profiles')
      .update({ department_id: departmentId })
      .eq('id', profileId)
      .select('id, department_id')
      .maybeSingle();
    if (result.error) return { data: null, error: result.error };
    if (!result.data) return { data: null, error: { message: 'The profile was not found or cannot be updated under the current authorization.' } };
    return { data: result.data, error: null };
  } catch (cause) {
    return { data: null, error: { message: cause instanceof Error ? cause.message : 'Could not reach Supabase.' } };
  }
}

export async function createGroupLeaderAssignment(client, userId, departmentId) {
  if (!userId || !departmentId) {
    return { data: null, error: { message: 'Choose a linked user and an active department before saving.' } };
  }
  try {
    const result = await client.from('sevak_role_assignments')
      .insert({ user_id: userId, role: 'group_leader', department_id: departmentId })
      .select('id, user_id, department_id, created_at')
      .single();
    if (result.error) return { data: null, error: result.error };
    if (!result.data) return { data: null, error: { message: 'Supabase did not confirm the Group Leader assignment.' } };
    return { data: result.data, error: null };
  } catch (cause) {
    return { data: null, error: { message: cause instanceof Error ? cause.message : 'Could not reach Supabase.' } };
  }
}
