import { useState, useEffect } from 'react';
import Modal from '@/components/Modal/Modal';
import { supabase } from '@/lib/supabase';
import {
  calculateAcademicHours,
  isLessonDeducted,
  teacherMatchesEducationType,
  getManualSubjectHours,
  DEFAULT_TEACHER_MAX_HOURS,
} from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';
import styles from '../students/StudentModal.module.css';

const DAYS = [
  { val: 1, label: 'Dushanba' },
  { val: 2, label: 'Seshanba' },
  { val: 3, label: 'Chorshanba' },
  { val: 4, label: 'Payshanba' },
  { val: 5, label: 'Juma' },
  { val: 6, label: 'Shanba' },
];

export default function ScheduleModal({ isOpen, onClose, schedule, groups, onSuccess }) {
  const isEdit = !!schedule;

  const [formData, setFormData] = useState({
    group_id: '',
    day_of_week: 1,
    start_date: '',
    start_time: '',
    end_time: '',
    teacher_id: '',
    subject_id: ''
  });
  const [teachers, setTeachers] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    async function loadData() {
      try {
        const [{ data: tData }, { data: sData }, allLessons] = await Promise.all([
          supabase
            .from('teachers')
            .select(`
              id,
              full_name,
              education_type,
              max_hours,
              teacher_subjects(completed_hours, completed_theory_hours, completed_practice_hours)
            `)
            .order('full_name'),
          supabase.from('subjects').select('id, name').order('name'),
          fetchAllRows(() =>
            supabase
              .from('lessons')
              .select('teacher_id, lesson_date, start_time, end_time')
              .not('teacher_id', 'is', null)
          ),
        ]);

        if (tData) {
          const lessonsByTeacher = new Map();
          for (const l of allLessons) {
            if (!lessonsByTeacher.has(l.teacher_id)) lessonsByTeacher.set(l.teacher_id, []);
            lessonsByTeacher.get(l.teacher_id).push(l);
          }

          const teachersWithStats = tData.map((t) => {
            const lesData = lessonsByTeacher.get(t.id) || [];
            const manualCompleted = t.teacher_subjects?.reduce((sum, ts) => sum + getManualSubjectHours(ts), 0) || 0;
            const dynamicHours = lesData
              .filter(l => isLessonDeducted(l.lesson_date, l.start_time))
              .reduce((sum, l) => sum + calculateAcademicHours(l.start_time, l.end_time), 0);

            const completedHours = manualCompleted + dynamicHours;
            const maxLimit = t.max_hours || DEFAULT_TEACHER_MAX_HOURS;

            return {
              ...t,
              max_hours: maxLimit,
              completed_hours: completedHours,
              limit_reached: completedHours >= maxLimit
            };
          });
          setTeachers(teachersWithStats);
        }
        if (sData) setSubjects(sData);
      } catch (err) {
        console.error('ScheduleModal loadData error:', err);
      }
    }
    if (isOpen) {
      loadData();
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      if (isEdit) {
        setFormData({
          id: schedule.id,
          group_id: schedule.group_id || '',
          day_of_week: schedule.day_of_week || 1,
          start_date: '',
          start_time: schedule.start_time ? schedule.start_time.substring(0, 5) : '',
          end_time: schedule.end_time ? schedule.end_time.substring(0, 5) : '',
          teacher_id: schedule.teacher_id || '',
          subject_id: schedule.subject_id || '',
        });
      } else {
        setFormData({ group_id: '', day_of_week: 1, start_date: '', start_time: '', end_time: '', teacher_id: '', subject_id: '' });
      }
    }
  }, [isOpen, schedule, isEdit]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.group_id) {
      alert('Iltimos, guruhni tanlang.');
      return;
    }

    const dayVal = Number(formData.day_of_week);
    if (!Number.isInteger(dayVal) || dayVal < 1 || dayVal > 6) {
      alert("Hafta kuni Dushanba (1) dan Shanba (6) gacha bo'lishi kerak.");
      return;
    }

    if (!formData.start_time || !formData.end_time) {
      alert("Iltimos, darsning boshlanish va tugash vaqtini kiriting.");
      return;
    }

    if (formData.start_time >= formData.end_time) {
      alert("Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak.");
      return;
    }

    setLoading(true);

    try {
      const payload = {
        group_id: formData.group_id,
        day_of_week: dayVal,
        start_time: formData.start_time,
        end_time: formData.end_time,
        teacher_id: formData.teacher_id || null,
        subject_id: formData.subject_id || null,
      };

      if (isEdit) {
        payload.id = formData.id;
      }

      // Darslar mas'ul tomonidan qo'lda kiritilishi kerak (TZ talabi)
      const lessonDates = [];

      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/schedules/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session?.access_token ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({
          action: isEdit ? 'update' : 'insert',
          schedule: payload,
          lessons: lessonDates
        })
      });

      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Saqlashda xatolik yuz berdi');

      onSuccess?.();
      onClose();
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  const selectedGroup = groups.find(g => g.id === formData.group_id);
  const displayTeachers = selectedGroup?.education_type
    ? teachers.filter(t => teacherMatchesEducationType(t.education_type, selectedGroup.education_type))
    : teachers;

  const footer = (
    <>
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={loading}>Bekor qilish</button>
      <button type="button" className="btn btn-primary" onClick={handleSubmit} disabled={loading}>
        {loading ? 'Saqlanmoqda...' : 'Saqlash'}
      </button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? "Jadvalni tahrirlash" : "Yangi jadval qo'shish"}
      footer={footer}
    >
      <form className={styles.form} onSubmit={handleSubmit}>
        <div className="form-group">
          <label>Guruh *</label>
          <select
            className="input"
            value={formData.group_id}
            onChange={e => {
              const newGId = e.target.value;
              const newG = groups.find(g => g.id === newGId);
              const curTeacher = teachers.find(t => t.id === formData.teacher_id);
              const keepTeacher = !newG?.education_type || !curTeacher || teacherMatchesEducationType(curTeacher.education_type, newG.education_type);
              setFormData({
                ...formData,
                group_id: newGId,
                ...(keepTeacher ? {} : { teacher_id: '' })
              });
            }}
            required
          >
            <option value="">— Guruh tanlang —</option>
            {groups.map(g => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label>Hafta kuni *</label>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <input
              type="date"
              className="input"
              style={{ flex: 1 }}
              value={formData.start_date}
              onChange={e => {
                const val = e.target.value;
                if (!val) {
                  setFormData({ ...formData, start_date: '' });
                  return;
                }
                const jsDay = new Date(val + 'T12:00:00').getDay();
                if (jsDay === 0) {
                  alert("Yakshanba kuniga haftalik jadval qo'yib bo'lmaydi (Dushanba–Shanba)");
                  return;
                }
                setFormData({ ...formData, start_date: val, day_of_week: jsDay });
              }}
              placeholder="Sana tanlang"
            />
            <select
              className="input"
              style={{ flex: 1 }}
              value={formData.day_of_week}
              onChange={e => setFormData({ ...formData, day_of_week: Number(e.target.value), start_date: '' })}
              required
            >
              {DAYS.map(d => (
                <option key={d.val} value={d.val}>{d.label}</option>
              ))}
            </select>
          </div>
          <small style={{ color: 'var(--text-muted)', fontSize: '0.75rem', marginTop: '4px', display: 'block' }}>
            Sana tanlasangiz hafta kuni avtomatik belgilanadi
          </small>
        </div>

        <div className="form-group">
          <label>O'qituvchi</label>
          <select
            className="input"
            value={formData.teacher_id}
            onChange={e => setFormData({ ...formData, teacher_id: e.target.value })}
          >
            <option value="">— Tanlanmagan —</option>
            {displayTeachers.map(t => (
              <option key={t.id} value={t.id}>
                {t.full_name} {t.limit_reached ? `(Limit to'lgan: ${t.completed_hours}/${t.max_hours || DEFAULT_TEACHER_MAX_HOURS} s)` : `(${t.completed_hours}/${t.max_hours || DEFAULT_TEACHER_MAX_HOURS} s)`}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label>Fan</label>
          <select
            className="input"
            value={formData.subject_id}
            onChange={e => setFormData({ ...formData, subject_id: e.target.value })}
          >
            <option value="">— Tanlanmagan —</option>
            {subjects.map(s => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>

        <div className={styles.row}>
          <div className="form-group">
            <label>Boshlanish vaqti *</label>
            <input
              type="time"
              className="input"
              value={formData.start_time}
              onChange={e => setFormData({ ...formData, start_time: e.target.value })}
              required
            />
          </div>
          <div className="form-group">
            <label>Tugash vaqti *</label>
            <input
              type="time"
              className="input"
              value={formData.end_time}
              onChange={e => setFormData({ ...formData, end_time: e.target.value })}
              required
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
