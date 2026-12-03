-- ============================================================================
-- SUPABASE POSTGRESQL SCHEMA: PRODUCTION ATTENDANCE & ACHIEVEMENT MONITORING
-- ============================================================================
-- Jalankan seluruh skrip ini di Supabase Dashboard -> SQL Editor -> New Query.
-- Skema ini menggantikan Firebase Firestore dan Google Sheets Apps Script
-- dengan tabel relasional PostgreSQL murni (tanpa logika bucketing),
-- dilengkapi dengan Indeks, Trigger updated_at, Realtime Publication, dan RLS.
-- ============================================================================

-- 1. FUNGSI TRIGGER OTOMATIS UNTUK KOLOM updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. TABEL MASTER MANPOWER (public.manpower)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.manpower (
  nik TEXT PRIMARY KEY,
  mp_id TEXT,
  name TEXT NOT NULL,
  line TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '-',
  shift TEXT NOT NULL DEFAULT 'Shift A',
  proses TEXT NOT NULL DEFAULT 'DIRECT',
  join_date DATE,
  old_nik TEXT,
  nik_change_date DATE,
  explicit_line BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_manpower_line ON public.manpower (line);
CREATE INDEX IF NOT EXISTS idx_manpower_section ON public.manpower (line, section);
CREATE INDEX IF NOT EXISTS idx_manpower_mp_id ON public.manpower (mp_id);
CREATE INDEX IF NOT EXISTS idx_manpower_old_nik ON public.manpower (old_nik);

DROP TRIGGER IF EXISTS trg_manpower_updated_at ON public.manpower;
CREATE TRIGGER trg_manpower_updated_at
  BEFORE UPDATE ON public.manpower
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. TABEL RIWAYAT PERUBAHAN KONTRAK / NIK (public.mp_nik_history)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.mp_nik_history (
  id BIGSERIAL PRIMARY KEY,
  mp_id TEXT NOT NULL,
  old_nik TEXT NOT NULL,
  new_nik TEXT NOT NULL,
  change_date DATE,
  reason TEXT NOT NULL DEFAULT 'Perubahan / Perpanjangan Kontrak',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_mp_nik_history_pair UNIQUE (old_nik, new_nik)
);

CREATE INDEX IF NOT EXISTS idx_mp_nik_history_mp_id ON public.mp_nik_history (mp_id);
CREATE INDEX IF NOT EXISTS idx_mp_nik_history_old_nik ON public.mp_nik_history (old_nik);
CREATE INDEX IF NOT EXISTS idx_mp_nik_history_new_nik ON public.mp_nik_history (new_nik);

-- ============================================================================
-- 4. TABEL CATATAN ABSENSI HARIAN (public.attendance_records)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id BIGSERIAL PRIMARY KEY,
  line TEXT NOT NULL,
  nik TEXT NOT NULL,
  year SMALLINT NOT NULL CHECK (year >= 2020 AND year <= 2100),
  month SMALLINT NOT NULL CHECK (month >= 1 AND month <= 12),
  day SMALLINT NOT NULL CHECK (day >= 1 AND day <= 31),
  work_date DATE,
  status TEXT NOT NULL,
  name TEXT,
  section TEXT NOT NULL DEFAULT '-',
  shift TEXT NOT NULL DEFAULT 'Shift A',
  mode TEXT NOT NULL DEFAULT 'HKW',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_attendance_line_nik_ymd UNIQUE (line, nik, year, month, day)
);

CREATE INDEX IF NOT EXISTS idx_attendance_line_ym ON public.attendance_records (line, year, month);
CREATE INDEX IF NOT EXISTS idx_attendance_nik_ym ON public.attendance_records (nik, year, month);
CREATE INDEX IF NOT EXISTS idx_attendance_work_date ON public.attendance_records (work_date);

DROP TRIGGER IF EXISTS trg_attendance_updated_at ON public.attendance_records;
CREATE TRIGGER trg_attendance_updated_at
  BEFORE UPDATE ON public.attendance_records
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. TABEL CATATAN ACHIEVEMENT PRODUKSI HARIAN (public.achievement_records)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.achievement_records (
  id BIGSERIAL PRIMARY KEY,
  line TEXT NOT NULL,
  nik TEXT NOT NULL,
  year SMALLINT NOT NULL CHECK (year >= 2020 AND year <= 2100),
  month SMALLINT NOT NULL CHECK (month >= 1 AND month <= 12),
  day SMALLINT NOT NULL CHECK (day >= 1 AND day <= 31),
  work_date DATE,
  output NUMERIC NOT NULL DEFAULT 0,
  wos NUMERIC NOT NULL DEFAULT 0,
  downtime NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT '',
  name TEXT,
  section TEXT NOT NULL DEFAULT '-',
  shift TEXT NOT NULL DEFAULT 'Shift A',
  mode TEXT NOT NULL DEFAULT 'HKW',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_achievement_line_nik_ymd UNIQUE (line, nik, year, month, day)
);

CREATE INDEX IF NOT EXISTS idx_achievement_line_ym ON public.achievement_records (line, year, month);
CREATE INDEX IF NOT EXISTS idx_achievement_nik_ym ON public.achievement_records (nik, year, month);
CREATE INDEX IF NOT EXISTS idx_achievement_work_date ON public.achievement_records (work_date);

DROP TRIGGER IF EXISTS trg_achievement_updated_at ON public.achievement_records;
CREATE TRIGGER trg_achievement_updated_at
  BEFORE UPDATE ON public.achievement_records
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 6. TABEL TARGET PROSES & MATRIX MASA KERJA PER LINE/SECTION (public.line_targets)
--    (Relasional murni per baris Line + Section, menggantikan dokumen Firestore)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.line_targets (
  id BIGSERIAL PRIMARY KEY,
  line TEXT NOT NULL,
  section TEXT NOT NULL,
  target_output NUMERIC NOT NULL DEFAULT 0 CHECK (target_output >= 0),
  target_wos NUMERIC NOT NULL DEFAULT 0 CHECK (target_wos >= 0),
  pct_lt1m NUMERIC NOT NULL DEFAULT 70 CHECK (pct_lt1m >= 0 AND pct_lt1m <= 200),
  pct_1_3m NUMERIC NOT NULL DEFAULT 80 CHECK (pct_1_3m >= 0 AND pct_1_3m <= 200),
  pct_4_6m NUMERIC NOT NULL DEFAULT 90 CHECK (pct_4_6m >= 0 AND pct_4_6m <= 200),
  pct_6_12m NUMERIC NOT NULL DEFAULT 95 CHECK (pct_6_12m >= 0 AND pct_6_12m <= 200),
  pct_gt1y NUMERIC NOT NULL DEFAULT 100 CHECK (pct_gt1y >= 0 AND pct_gt1y <= 200),
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT 'Monitoring Line',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_line_targets_line_section UNIQUE (line, section)
);

CREATE INDEX IF NOT EXISTS idx_line_targets_line ON public.line_targets (line);

DROP TRIGGER IF EXISTS trg_line_targets_updated_at ON public.line_targets;
CREATE TRIGGER trg_line_targets_updated_at
  BEFORE UPDATE ON public.line_targets
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 7. TABEL LOG MUTASI LINE / SECTION (public.mp_transfer_logs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.mp_transfer_logs (
  id TEXT PRIMARY KEY,
  transfer_type TEXT NOT NULL,
  mp_id TEXT,
  nik TEXT NOT NULL,
  name TEXT,
  from_line TEXT,
  to_line TEXT,
  from_section TEXT,
  to_section TEXT,
  moved_attendance_days INTEGER NOT NULL DEFAULT 0,
  moved_achievement_days INTEGER NOT NULL DEFAULT 0,
  approved_via_audit BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mp_transfer_logs_nik ON public.mp_transfer_logs (nik);
CREATE INDEX IF NOT EXISTS idx_mp_transfer_logs_mp_id ON public.mp_transfer_logs (mp_id);

-- ============================================================================
-- 8. KONFIGURASI SUPABASE REALTIME (REPLICA IDENTITY & PUBLICATION)
-- ============================================================================
ALTER TABLE public.manpower REPLICA IDENTITY FULL;
ALTER TABLE public.mp_nik_history REPLICA IDENTITY FULL;
ALTER TABLE public.attendance_records REPLICA IDENTITY FULL;
ALTER TABLE public.achievement_records REPLICA IDENTITY FULL;
ALTER TABLE public.line_targets REPLICA IDENTITY FULL;
ALTER TABLE public.mp_transfer_logs REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.manpower;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.mp_nik_history;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_records;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.achievement_records;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.line_targets;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.mp_transfer_logs;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END
$$;

-- ============================================================================
-- 9. HAK AKSES ROLE POSTGRESQL (GRANT) & ROW LEVEL SECURITY (RLS)
--    Penting untuk project Supabase baru yang menggunakan Publishable Key:
--    Role `anon` dan `authenticated` membutuhkan GRANT tabel & sequence selain RLS.
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.manpower,
  public.mp_nik_history,
  public.attendance_records,
  public.achievement_records,
  public.line_targets,
  public.mp_transfer_logs
TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

ALTER TABLE public.manpower ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_nik_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievement_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.line_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_transfer_logs ENABLE ROW LEVEL SECURITY;

-- Policies: public.manpower
DROP POLICY IF EXISTS "manpower_select_policy" ON public.manpower;
CREATE POLICY "manpower_select_policy" ON public.manpower
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "manpower_write_policy" ON public.manpower;
CREATE POLICY "manpower_write_policy" ON public.manpower
  FOR ALL TO anon, authenticated
  USING (true)
  WITH CHECK (length(trim(nik)) > 0 AND length(trim(name)) > 0);

-- Policies: public.mp_nik_history
DROP POLICY IF EXISTS "mp_nik_history_select_policy" ON public.mp_nik_history;
CREATE POLICY "mp_nik_history_select_policy" ON public.mp_nik_history
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "mp_nik_history_write_policy" ON public.mp_nik_history;
CREATE POLICY "mp_nik_history_write_policy" ON public.mp_nik_history
  FOR ALL TO anon, authenticated
  USING (true)
  WITH CHECK (length(trim(old_nik)) > 0 AND length(trim(new_nik)) > 0);

-- Policies: public.attendance_records
DROP POLICY IF EXISTS "attendance_select_policy" ON public.attendance_records;
CREATE POLICY "attendance_select_policy" ON public.attendance_records
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "attendance_write_policy" ON public.attendance_records;
CREATE POLICY "attendance_write_policy" ON public.attendance_records
  FOR ALL TO anon, authenticated
  USING (true)
  WITH CHECK (
    length(trim(line)) > 0
    AND length(trim(nik)) > 0
    AND year >= 2020 AND year <= 2100
    AND month >= 1 AND month <= 12
    AND day >= 1 AND day <= 31
  );

-- Policies: public.achievement_records
DROP POLICY IF EXISTS "achievement_select_policy" ON public.achievement_records;
CREATE POLICY "achievement_select_policy" ON public.achievement_records
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "achievement_write_policy" ON public.achievement_records;
CREATE POLICY "achievement_write_policy" ON public.achievement_records
  FOR ALL TO anon, authenticated
  USING (true)
  WITH CHECK (
    length(trim(line)) > 0
    AND length(trim(nik)) > 0
    AND year >= 2020 AND year <= 2100
    AND month >= 1 AND month <= 12
    AND day >= 1 AND day <= 31
  );

-- Policies: public.line_targets
DROP POLICY IF EXISTS "line_targets_select_policy" ON public.line_targets;
CREATE POLICY "line_targets_select_policy" ON public.line_targets
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "line_targets_write_policy" ON public.line_targets;
CREATE POLICY "line_targets_write_policy" ON public.line_targets
  FOR ALL TO anon, authenticated
  USING (true)
  WITH CHECK (
    length(trim(line)) > 0
    AND length(trim(section)) > 0
    AND target_output >= 0
    AND target_wos >= 0
  );

-- Policies: public.mp_transfer_logs
DROP POLICY IF EXISTS "mp_transfer_logs_select_policy" ON public.mp_transfer_logs;
CREATE POLICY "mp_transfer_logs_select_policy" ON public.mp_transfer_logs
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "mp_transfer_logs_write_policy" ON public.mp_transfer_logs;
CREATE POLICY "mp_transfer_logs_write_policy" ON public.mp_transfer_logs
  FOR ALL TO anon, authenticated
  USING (true)
  WITH CHECK (length(trim(nik)) > 0);
