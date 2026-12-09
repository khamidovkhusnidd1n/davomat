import { useState, useEffect } from 'react';
import Modal from '@/components/Modal/Modal';
import { supabase } from '@/lib/supabase';
import {
  DEFAULT_TEACHER_MAX_HOURS,
  getCurrentAcademicYear,
  inferParaCount,
  teacherMatchesEducationType,
} from '@/lib/academicHours';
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
    para_count: 1,
    teacher_id: '',
    subject_id: '',
  });
  const [paraManuallySet, setParaManuallySet] = useState(false);
  const [teachers, setTeachers] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    async function loadData() {
      try {
        const [{ data: { session } }, { data: sData }] = await Promise.all([
          supabase.auth.getSession(),
          supabase.from('subjects').select('id, name').order('name'),
        ]);

        if (session?.access_token) {
          const year = getCurrentAcademicYear();
          const res = await fetch(`/api/teachers/workload?academicYear=${encodeURIComponent(year)}`, {
            headers: { Authorization: `Bearer ${session.access_token}` },
            cache: 'no-store',
          });
          if (res.ok) {
            const json = await res.json();
            setTeachers(json.teachers || []);
          }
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
        const sTime = schedule.start_time ? schedule.start_time.substring(0, 5) : '';
        const eTime = schedule.end_time ? schedule.end_time.substring(0, 5) : '';
        const explicitParas = schedule.para_count || Math.max(1, inferParaCount(sTime, eTime, 1));
        setParaManuallySet(Boolean(schedule.para_count));
        setFormData({
          id: schedule.id,
          group_id: schedule.group_id || '',
          day_of_week: schedule.day_of_week || 1,
          start_date: '',
          start_time: sTime,
          end_time: eTime,
          para_count: explicitParas,
          teacher_id: schedule.teacher_id || '',
          subject_id: schedule.subject_id || '',
        });
      } else {
        setParaManuallySet(false);
        setFormData({
          group_id: '',
          day_of_week: 1,
          start_date: '',
          start_time: '',
          end_time: '',
          para_count: 1,
          teacher_id: '',
          subject_id: '',
        });
      }
    }
  }, [isOpen, schedule, isEdit]);

  const updateTimeField = (field, value) => {
    setFormData((prev) => {
      const next = { ...prev, [field]: value };
      if (!paraManuallySet && next.start_time && next.end_time && next.start_time < next.end_time) {
        next.para_count = Math.max(1, inferParaCount(next.start_time, next.end_time, 1));
      }
      return next;
    });
  };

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
        para_count: Number(formData.para_count) || 1,
        teacher_id: formData.teacher_id || null,
        subject_id: formData.subject_id || null,
      };

      if (isEdit) {
        payload.id = formData.id;
      }

      const lessonDates = [];

      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/schedules/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session?.access_token ? `Bearer ${session.access_token}` : '',
        },
        body: JSON.stringify({
          action: isEdit ? 'update' : 'insert',
          schedule: payload,
          lessons: lessonDates,
        }),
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

  const selectedGroup = groups.find((g) => g.id === formData.group_id);
  const displayTeachers = selectedGroup?.education_type
    ? teachers.filter((t) => teacherMatchesEducationType(t.education_type, selectedGroup.education_type))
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
      title={isEdit ? 'Jadvalni tahrirlash' : "Yangi jadval qo'shish"}
      footer={footer}
    >
      <form className={styles.form} onSubmit={handleSubmit}>
        <div className="form-group">
          <label>Guruh *</label>
          <select
            className="input"
            value={formData.group_id}
            onChange={(e) => {
              const newGId = e.target.value;
              const newG = groups.find((g) => g.id === newGId);
              const curTeacher = teachers.find((t) => t.id === formData.teacher_id);
              const keepTeacher = !newG?.education_type || !curTeacher || teacherMatchesEducationType(curTeacher.education_type, newG.education_type);
              setFormData({
                ...formData,
                group_id: newGId,
                ...(keepTeacher ? {} : { teacher_id: '' }),
              });
            }}
            required
          >
            <option value="">— Guruh tanlang —</option>
            {groups.map((g) => (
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
              onChange={(e) => {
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
              onChange={(e) => setFormData({ ...formData, day_of_week: Number(e.target.value), start_date: '' })}
              required
            >
              {DAYS.map((d) => (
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
            onChange={(e) => setFormData({ ...formData, teacher_id: e.target.value })}
          >
            <option value="">— Tanlanmagan —</option>
            {displayTeachers.map((t) => {
              const taught = t.actual_taught_hours ?? t.completed_hours ?? 0;
              const limit = t.annual_limit || t.max_hours || DEFAULT_TEACHER_MAX_HOURS;
              return (
                <option key={t.id} value={t.id}>
                  {t.full_name} {t.limit_reached ? `(Limit to'lgan: ${taught}/${limit} s)` : `(${taught}/${limit} s)`}
                </option>
              );
            })}
          </select>
        </div>

        <div className="form-group">
          <label>Fan</label>
          <select
            className="input"
            value={formData.subject_id}
            onChange={(e) => setFormData({ ...formData, subject_id: e.target.value })}
          >
            <option value="">— Tanlanmagan —</option>
            {subjects.map((s) => (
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
              onChange={(e) => updateTimeField('start_time', e.target.value)}
              required
            />
          </div>
          <div className="form-group">
            <label>Tugash vaqti *</label>
            <input
              type="time"
              className="input"
              value={formData.end_time}
              onChange={(e) => updateTimeField('end_time', e.target.value)}
              required
            />
          </div>
        </div>

        <div className="form-group">
          <label>Para soni</label>
          <select
            className="input"
            value={formData.para_count}
            onChange={(e) => {
              setParaManuallySet(true);
              setFormData({ ...formData, para_count: Number(e.target.value) });
            }}
          >
            {[1, 2, 3, 4, 5, 6].map((p) => (
              <option key={p} value={p}>{p} para ({p * 2} akademik soat)</option>
            ))}
          </select>
        </div>
      </form>
    </Modal>
  );
}
