-- Veritas Academic: Class Record & Academic Management System
-- PostgreSQL / Supabase Migration: Normalized Schema, Grading Functions, and Row Level Security (RLS)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. ENUMS
CREATE TYPE user_role AS ENUM ('super_admin', 'program_head', 'teacher', 'student');
CREATE TYPE grading_period_name AS ENUM ('Prelim', 'Premid', 'Midterm', 'Prefinal', 'Final');
CREATE TYPE attendance_status AS ENUM ('Present', 'Absent', 'Late', 'Excused');
CREATE TYPE activity_type AS ENUM ('Quiz', 'Assignment', 'Professionalism', 'Participation', 'Examination');
CREATE TYPE inc_status AS ENUM ('PASSED', 'INCOMPLETE', 'DROPPED');

-- 2. TABLES
CREATE TABLE departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role user_role NOT NULL,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  identifier TEXT NOT NULL UNIQUE, -- Teacher ID, Student ID / Masterlist #, or Admin ID
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE system_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  institution_name TEXT NOT NULL DEFAULT 'Veritas Higher Education Institution',
  academic_year TEXT NOT NULL DEFAULT '2026-2027',
  semester TEXT NOT NULL DEFAULT '1st Semester',
  passing_grade NUMERIC(5,2) NOT NULL DEFAULT 75.00,
  default_qa_weight NUMERIC(5,2) NOT NULL DEFAULT 30.00,
  default_att_weight NUMERIC(5,2) NOT NULL DEFAULT 20.00,
  default_exam_weight NUMERIC(5,2) NOT NULL DEFAULT 50.00
);

CREATE TABLE subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  units NUMERIC(3,1) NOT NULL DEFAULT 3.0,
  UNIQUE (department_id, code)
);

CREATE TABLE sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  name TEXT NOT NULL UNIQUE,
  year_level INTEGER NOT NULL CHECK (year_level BETWEEN 1 AND 6)
);

CREATE TABLE rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL DEFAULT 40,
  building TEXT NOT NULL
);

-- Unique teacher assignment constraint on (subject + section + room + schedule_slot)
CREATE TABLE schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  schedule_slot TEXT NOT NULL,
  teacher_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  academic_year TEXT NOT NULL DEFAULT '2026-2027',
  semester TEXT NOT NULL DEFAULT '1st Semester',
  UNIQUE (subject_id, section_id, room_id, schedule_slot, academic_year, semester),
  UNIQUE (room_id, schedule_slot, academic_year, semester),
  UNIQUE (teacher_id, schedule_slot, academic_year, semester)
);

CREATE TABLE class_rosters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  masterlist_no INTEGER NOT NULL,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (schedule_id, student_id)
);

CREATE TABLE grading_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  period grading_period_name NOT NULL,
  weight_percent NUMERIC(5,2) NOT NULL DEFAULT 20.00,
  qa_max NUMERIC(6,2) NOT NULL DEFAULT 50.00,
  prof_max NUMERIC(6,2) NOT NULL DEFAULT 0.00,
  att_max NUMERIC(6,2) NOT NULL DEFAULT 3.00,
  attitude_max NUMERIC(6,2) NOT NULL DEFAULT 15.00,
  exam_max NUMERIC(6,2) NOT NULL DEFAULT 50.00,
  UNIQUE (schedule_id, period)
);

CREATE TABLE grade_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL UNIQUE REFERENCES schedules(id) ON DELETE CASCADE,
  qa_weight NUMERIC(5,2) NOT NULL DEFAULT 30.00,
  attendance_weight NUMERIC(5,2) NOT NULL DEFAULT 20.00,
  exam_weight NUMERIC(5,2) NOT NULL DEFAULT 50.00,
  CHECK (qa_weight + attendance_weight + exam_weight = 100.00)
);

CREATE TABLE activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  period grading_period_name NOT NULL,
  activity_date DATE NOT NULL,
  title TEXT NOT NULL,
  type activity_type NOT NULL,
  max_score NUMERIC(6,2) NOT NULL CHECK (max_score > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE activity_scores (
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  score NUMERIC(6,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (activity_id, student_id)
);

CREATE TABLE attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  period grading_period_name NOT NULL,
  session_date DATE NOT NULL,
  topic TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE attendance_records (
  session_id UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status attendance_status NOT NULL DEFAULT 'Present',
  PRIMARY KEY (session_id, student_id)
);

CREATE TABLE student_grades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  period grading_period_name NOT NULL,
  qa_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  prof_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  att_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  attitude_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  exam_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  adjustment NUMERIC(5,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (schedule_id, student_id, period)
);

CREATE TABLE grade_releases (
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  period grading_period_name NOT NULL,
  is_released BOOLEAN NOT NULL DEFAULT FALSE,
  released_at TIMESTAMPTZ,
  PRIMARY KEY (schedule_id, period)
);

CREATE TABLE inc_records (
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  permit BOOLEAN NOT NULL DEFAULT FALSE,
  inc_status inc_status NOT NULL DEFAULT 'PASSED',
  completion_status BOOLEAN NOT NULL DEFAULT FALSE,
  date_complied TEXT DEFAULT '',
  final_adjustment NUMERIC(5,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (schedule_id, student_id)
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role user_role NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. GRADING FUNCTIONS
CREATE OR REPLACE FUNCTION compute_equivalent(raw_total NUMERIC, max_total NUMERIC)
RETURNS NUMERIC AS $$
BEGIN
  IF max_total IS NULL OR max_total <= 0 OR raw_total IS NULL OR raw_total <= 0 THEN
    RETURN 40.00;
  END IF;
  RETURN ROUND(LEAST(1.0, GREATEST(0.0, raw_total / max_total)) * 60.0 + 40.0, 2);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION current_user_role()
RETURNS user_role AS $$
  SELECT role FROM profiles WHERE id = auth.uid();
$$ LANGUAGE sql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION current_user_department()
RETURNS UUID AS $$
  SELECT department_id FROM profiles WHERE id = auth.uid();
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- 4. ROW LEVEL SECURITY (RLS)
ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_rosters ENABLE ROW LEVEL SECURITY;
ALTER TABLE grading_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE grade_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_grades ENABLE ROW LEVEL SECURITY;
ALTER TABLE grade_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE inc_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Profiles: Super Admin sees all; Program Head sees own department; Users see own profile
CREATE POLICY profiles_select ON profiles FOR SELECT USING (
  id = auth.uid()
  OR current_user_role() = 'super_admin'
  OR (current_user_role() = 'program_head' AND department_id = current_user_department())
  OR (current_user_role() = 'teacher' AND role = 'student')
);

CREATE POLICY profiles_manage_admin ON profiles FOR ALL USING (
  current_user_role() = 'super_admin'
  OR (
    current_user_role() = 'program_head'
    AND department_id = current_user_department()
    AND role IN ('teacher', 'student')
  )
);

-- Schedules: Super Admin all; Program Head own dept; Teacher assigned only; Student enrolled only
CREATE POLICY schedules_select ON schedules FOR SELECT USING (
  current_user_role() = 'super_admin'
  OR (current_user_role() = 'program_head' AND department_id = current_user_department())
  OR (current_user_role() = 'teacher' AND teacher_id = auth.uid())
  OR (
    current_user_role() = 'student'
    AND EXISTS (SELECT 1 FROM class_rosters cr WHERE cr.schedule_id = schedules.id AND cr.student_id = auth.uid())
  )
);

CREATE POLICY schedules_manage ON schedules FOR ALL USING (
  current_user_role() = 'super_admin'
  OR (current_user_role() = 'program_head' AND department_id = current_user_department())
);

-- Student Grades: Teachers manage assigned classes; Students read ONLY released periods!
CREATE POLICY student_grades_teacher_all ON student_grades FOR ALL USING (
  current_user_role() = 'super_admin'
  OR EXISTS (
    SELECT 1 FROM schedules s
    WHERE s.id = student_grades.schedule_id
      AND (
        (current_user_role() = 'teacher' AND s.teacher_id = auth.uid())
        OR (current_user_role() = 'program_head' AND s.department_id = current_user_department())
      )
  )
);

CREATE POLICY student_grades_student_released_only ON student_grades FOR SELECT USING (
  current_user_role() = 'student'
  AND student_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM grade_releases gr
    WHERE gr.schedule_id = student_grades.schedule_id
      AND gr.period = student_grades.period
      AND gr.is_released = TRUE
  )
);

-- Attendance Records: Teachers manage assigned classes; Students read own attendance
CREATE POLICY attendance_records_teacher ON attendance_records FOR ALL USING (
  current_user_role() = 'super_admin'
  OR EXISTS (
    SELECT 1 FROM attendance_sessions ses
    JOIN schedules s ON s.id = ses.schedule_id
    WHERE ses.id = attendance_records.session_id
      AND (
        (current_user_role() = 'teacher' AND s.teacher_id = auth.uid())
        OR (current_user_role() = 'program_head' AND s.department_id = current_user_department())
      )
  )
);

CREATE POLICY attendance_records_student ON attendance_records FOR SELECT USING (
  current_user_role() = 'student' AND student_id = auth.uid()
);

-- Audit Logs: Super Admin only
CREATE POLICY audit_logs_super_admin ON audit_logs FOR SELECT USING (
  current_user_role() = 'super_admin'
);
