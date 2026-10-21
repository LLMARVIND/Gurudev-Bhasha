interface SupabaseClientLike {
  from(table: string): any;
}

interface DatabaseError {
  message: string;
  code?: string;
}

export function updateSevakDepartment(
  client: SupabaseClientLike,
  profileId: string,
  departmentId: string,
): Promise<{ data: { id: string; department_id: string } | null; error: DatabaseError | null }>;

export function createGroupLeaderAssignment(
  client: SupabaseClientLike,
  userId: string,
  departmentId: string,
): Promise<{ data: { id: string; user_id: string; department_id: string; created_at: string } | null; error: DatabaseError | null }>;
