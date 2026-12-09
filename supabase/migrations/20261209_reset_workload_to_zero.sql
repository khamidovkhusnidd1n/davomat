-- ============================================================================
-- DAVOMAT — O'QITUVCHILAR YUKLAMASINI 0 GA TUSHIRISH (2026-12-09)
-- ============================================================================
-- Tarixiy darslar va davomat yozuvlarini O'CHIRMASDAN barcha o'qituvchilar
-- yuklamasini 0 / 200 soatdan yangidan boshlaydi.
-- ============================================================================

ALTER TABLE public.teachers
  ADD COLUMN IF NOT EXISTS workload_reset_at TIMESTAMPTZ;

ALTER TABLE public.teacher_subjects
  ADD COLUMN IF NOT EXISTS allocated_field_hours INTEGER NOT NULL DEFAULT 0;

-- Barcha o'qituvchilar uchun reset nuqtasini hozirgi vaqtga qo'yish va limitni 200 ga normallashtirish
UPDATE public.teachers
SET
  workload_reset_at = now(),
  max_hours = CASE
    WHEN max_hours IS NULL OR max_hours = 120 THEN 200
    ELSE max_hours
  END;

-- Avval qo'lda kiritilgan (manual prior) soatlarni 0 ga tushirish
UPDATE public.teacher_subjects
SET
  completed_hours = 0,
  completed_theory_hours = 0,
  completed_practice_hours = 0;

-- Eski yuklama tranzaksiyalarini tozalash (kelgusi darslar avtomatik yoziladi)
DELETE FROM public.teacher_workload_transactions;

SELECT '20261209_reset_workload_to_zero completed successfully!' AS status;
