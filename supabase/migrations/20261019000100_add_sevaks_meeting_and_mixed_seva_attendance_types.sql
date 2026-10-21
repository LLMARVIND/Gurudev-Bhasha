-- Extend the attendance type allowlist while keeping the existing schema and
-- department rules intact. The new session types use the existing non-SEVA
-- behavior and store department as NULL.
ALTER TABLE public.sevak_attendance
    DROP CONSTRAINT IF EXISTS sevak_attendance_type_check;

ALTER TABLE public.sevak_attendance
    ADD CONSTRAINT sevak_attendance_type_check
    CHECK (attendance_type IN (
        'MORNING_SADHANA',
        'SEVA',
        'SATSANG',
        'SEVAKS_MEETING',
        'MIXED_SEVA'
    ));
