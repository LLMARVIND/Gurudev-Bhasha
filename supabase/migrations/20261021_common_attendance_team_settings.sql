-- Persist the existing five member slots, manager, and attendance session choices.
-- IF NOT EXISTS preserves any table and settings already present in Supabase.
CREATE TABLE IF NOT EXISTS public.sevak_common_attendance_team_settings (
    singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
    member_1 UUID REFERENCES public.sevak_profiles(id) ON DELETE SET NULL,
    member_2 UUID REFERENCES public.sevak_profiles(id) ON DELETE SET NULL,
    member_3 UUID REFERENCES public.sevak_profiles(id) ON DELETE SET NULL,
    member_4 UUID REFERENCES public.sevak_profiles(id) ON DELETE SET NULL,
    member_5 UUID REFERENCES public.sevak_profiles(id) ON DELETE SET NULL,
    manager_profile_id UUID REFERENCES public.sevak_profiles(id) ON DELETE SET NULL,
    attendance_types TEXT[] NOT NULL DEFAULT ARRAY['MORNING_SADHANA', 'SEVAKS_MEETING', 'SATSANG'],
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.sevak_common_attendance_team_settings (singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE public.sevak_common_attendance_team_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.sevak_common_attendance_team_settings TO authenticated;

DROP POLICY IF EXISTS "Sevak administrators read common attendance team settings"
    ON public.sevak_common_attendance_team_settings;
CREATE POLICY "Sevak administrators read common attendance team settings"
    ON public.sevak_common_attendance_team_settings FOR SELECT TO authenticated
    USING (public.has_sevak_admin_role());

DROP POLICY IF EXISTS "Sevak administrators update common attendance team settings"
    ON public.sevak_common_attendance_team_settings;
CREATE POLICY "Sevak administrators update common attendance team settings"
    ON public.sevak_common_attendance_team_settings FOR UPDATE TO authenticated
    USING (public.has_sevak_admin_role())
    WITH CHECK (public.has_sevak_admin_role());
