'use client';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Modal from '@/components/Modal/Modal';
import {
  calculateAcademicHours,
  isLessonDeducted,
  getTashkentTodayStr,
  teacherMatchesEducationType,
  getManualSubjectHours,
  DEFAULT_TEACHER_MAX_HOURS,
} from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';

export default function LessonModal({ isOpen, onClose, lesson, groups, prefilledDate, prefilledGroupId, onSuccess }) {
  const [loading, setLoading] = useState(false);
  const [subjects, setSubjects] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [teacherSubjects, setTeacherSubjects] = useState([]);

  const [formData, setFormData] = useState({
    id: '',
    group_id: '',
    lesson_date: '',
    title: '',
    start_time: '09:00',
    end_time: '13:00',
    subject_id: '',
    teacher_id: '',
    custom_subject_name: '',
    lesson_type: 'practice'
  });

  useEffect(() => {
    fetchSubjects();
    fetchTeachers();
    fetchTeacherSubjects();
  }, []);

  useEffect(() => {
    if (lesson) {
      const parts = lesson.title ? lesson.title.split(' | ') : [];
      const titleWithoutTime = parts.length > 1 ? parts.slice(1).join(' | ') : (parts[0] || '');

      setFormData({
        id: lesson.id || '',
        group_id: lesson.group_id || '',
        lesson_date: lesson.lesson_date || '',
        title: titleWithoutTime === (lesson.subjects?.name || '') ? '' : titleWithoutTime,
        start_time: lesson.start_time?.substring(0, 5) || '09:00',
        end_time: lesson.end_time?.substring(0, 5) || '13:00',
        subject_id: lesson.subject_id || '',
        teacher_id: lesson.teacher_id || '',
        custom_subject_name: lesson.subject_id ? '' : titleWithoutTime,
        lesson_type: lesson.lesson_type || 'practice'
      });
    } else {
      setFormData({
        id: '',
        group_id: prefilledGroupId || '',
        lesson_date: prefilledDate || getTashkentTodayStr(),
        title: '',
        start_time: '09:00',
        end_time: '13:00',
        subject_id: '',
        teacher_id: '',
        custom_subject_name: '',
        lesson_type: 'practice'
      });
    }
  }, [lesson, prefilledDate, prefilledGroupId, isOpen]);

  async function fetchSubjects() {
    const { data } = await supabase.from('subjects').select('id, name').order('name');
    if (data) setSubjects(data);
  }

  async function fetchTeachers() {
    const [{ data }, allLessons] = await Promise.all([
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
      fetchAllRows(() =>
        supabase
          .from('lessons')
          .select('teacher_id, lesson_date, start_time, end_time')
          .not('teacher_id', 'is', null)
      ),
    ]);

    if (data) {
      const lessonsByTeacher = new Map();
      for (const l of allLessons) {
        if (!lessonsByTeacher.has(l.teacher_id)) lessonsByTeacher.set(l.teacher_id, []);
        lessonsByTeacher.get(l.teacher_id).push(l);
      }

      const teachersWithStats = data.map((t) => {
        const lesData = lessonsByTeacher.get(t.id) || [];
        const manualCompleted = t.teacher_subjects?.reduce((sum, ts) => sum + getManualSubjectHours(ts), 0) || 0;
        const dynamicHours = lesData
          .filter(l => isLessonDeducted(l.lesson_date, l.start_time))
          .reduce((sum, l) => sum + calculateAcademicHours(l.start_time, l.end_time), 0);

        const totalHours = manualCompleted + dynamicHours;
        const maxLimit = t.max_hours || DEFAULT_TEACHER_MAX_HOURS;
        return {
          ...t,
          max_hours: maxLimit,
          completed_hours: totalHours,
          limit_reached: totalHours >= maxLimit
        };
      });
      setTeachers(teachersWithStats);
    }
  }

  async function fetchTeacherSubjects() {
    const { data } = await supabase.from('teacher_subjects').select('*');
    if (data) setTeacherSubjects(data);
  }

  const handleSave = async (e) => {
    e.preventDefault();
    if (formData.start_time >= formData.end_time) {
      alert("Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak!");
      return;
    }

    setLoading(true);

    try {
      const selectedGroup = groups.find(g => g.id === formData.group_id);
      const groupEduType = selectedGroup?.education_type;

      const teacher = teachers.find(t => t.id === formData.teacher_id);
      if (teacher && !teacherMatchesEducationType(teacher.education_type, groupEduType)) {
        if (!confirm(`Ogohlantirish: O'qituvchi ta'lim turi (${teacher.education_type}) guruh ta'lim turiga (${groupEduType}) mos kelmaydi. Baribir saqlashni xohlaysizmi?`)) {
          setLoading(false);
          return;
        }
      }

      const fallbackSubjectTitle =
        formData.subject_id === 'custom_subject'
          ? formData.custom_subject_name
          : (subjects.find(s => s.id === formData.subject_id)?.name || '');

      const payload = {
        id: formData.id || undefined,
        group_id: formData.group_id,
        lesson_date: formData.lesson_date,
        title: formData.title?.trim() || fallbackSubjectTitle,
        start_time: formData.start_time,
        end_time: formData.end_time,
        subject_id: formData.subject_id === 'custom_subject' ? null : (formData.subject_id || null),
        teacher_id: formData.teacher_id || null,
        custom_subject_name: formData.subject_id === 'custom_subject' ? formData.custom_subject_name : '',
        lesson_type: formData.lesson_type
      };

      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/lessons/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session?.access_token ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify(payload)
      });

      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Darsni saqlashda xatolik yuz berdi');

      await fetchTeachers();
      onSuccess();
      onClose();
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  const assignedSubjectIds = new Set(
    teacherSubjects.filter(ts => ts.teacher_id === formData.teacher_id).map(ts => ts.subject_id)
  );
  const assignedSubs = subjects.filter(s => assignedSubjectIds.has(s.id));
  const extraSubject =
    formData.subject_id &&
    formData.subject_id !== 'custom_subject' &&
    !assignedSubjectIds.has(formData.subject_id)
      ? subjects.find(s => s.id === formData.subject_id)
      : null;
  const dropdownSubs = extraSubject ? [...assignedSubs, extraSubject] : assignedSubs;
  const hasAssignedSubs = dropdownSubs.length > 0;

  // Filter teachers by group education type (supports comma-separated multi-select)
  const activeGroup = groups.find(g => g.id === formData.group_id);
  const displayTeachers = activeGroup?.education_type
    ? teachers.filter(t => teacherMatchesEducationType(t.education_type, activeGroup.education_type))
    : teachers;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={formData.id ? "Darsni tahrirlash" : "Yangi dars qo'shish"}
    >
      <form onSubmit={handleSave}>
        <div className="form-group">
          <label>Guruh</label>
          <select
            className="input"
            value={formData.group_id}
            onChange={(e) => setFormData({ ...formData, group_id: e.target.value, subject_id: '', teacher_id: '' })}
            required
            disabled={!!prefilledGroupId || !!formData.id}
          >
            <option value="">Guruhni tanlang</option>
            {groups.map(g => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
          <div className="form-group">
            <label>Dars boshlanishi</label>
            <input
              type="time"
              className="input"
              value={formData.start_time}
              onChange={(e) => setFormData({ ...formData, start_time: e.target.value })}
              required
            />
          </div>
          <div className="form-group">
            <label>Dars tugashi</label>
            <input
              type="time"
              className="input"
              value={formData.end_time}
              onChange={(e) => setFormData({ ...formData, end_time: e.target.value })}
              required
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
          <div className="form-group">
            <label>Sana</label>
            <input
              type="date"
              className="input"
              value={formData.lesson_date}
              onChange={(e) => setFormData({ ...formData, lesson_date: e.target.value })}
              required
              disabled={!!formData.id}
            />
          </div>
          <div className="form-group">
            <label>Dars turi</label>
            <select
              className="input"
              value={formData.lesson_type}
              onChange={(e) => setFormData({ ...formData, lesson_type: e.target.value })}
              required
            >
              <option value="practice">Amaliy (Practice)</option>
              <option value="theory">Nazariy (Theory)</option>
              <option value="field">Ko'chma dars</option>
            </select>
          </div>
        </div>

        <div className="form-group">
          <label>O'qituvchi</label>
          <select
            className="input"
            value={formData.teacher_id}
            onChange={(e) => {
              const tId = e.target.value;
              const assigned = teacherSubjects
                .filter(ts => ts.teacher_id === tId)
                .map(ts => subjects.find(s => s.id === ts.subject_id))
                .filter(Boolean);

              setFormData({
                ...formData,
                teacher_id: tId,
                subject_id: assigned.length > 0 ? '' : 'custom_subject',
                custom_subject_name: ''
              });
            }}
            required
          >
            <option value="">O'qituvchini tanlang</option>
            {displayTeachers.map(t => (
              <option key={t.id} value={t.id}>
                {t.full_name} {t.limit_reached ? `(Limit to'lgan: ${t.completed_hours}/${t.max_hours || DEFAULT_TEACHER_MAX_HOURS} s)` : `(${t.completed_hours}/${t.max_hours || DEFAULT_TEACHER_MAX_HOURS} s)`}
              </option>
            ))}
          </select>
        </div>

        {formData.teacher_id && (
          <div className="form-group">
            <label>Fan</label>
            {hasAssignedSubs ? (
              <>
                <select
                  className="input"
                  value={formData.subject_id}
                  onChange={(e) => setFormData({
                    ...formData,
                    subject_id: e.target.value,
                    custom_subject_name: e.target.value === 'custom_subject' ? formData.custom_subject_name : ''
                  })}
                  required
                >
                  <option value="">Fanni tanlang</option>
                  {dropdownSubs.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                  <option value="custom_subject">+ Yangi fan yozish</option>
                </select>

                {formData.subject_id === 'custom_subject' && (
                  <input
                    type="text"
                    className="input"
                    style={{ marginTop: '0.5rem' }}
                    placeholder="Fan nomini kiriting..."
                    value={formData.custom_subject_name}
                    onChange={(e) => setFormData({ ...formData, custom_subject_name: e.target.value })}
                    required
                  />
                )}
              </>
            ) : (
              <input
                type="text"
                className="input"
                placeholder="Fan nomini kiriting..."
                value={formData.custom_subject_name}
                onChange={(e) => setFormData({
                  ...formData,
                  subject_id: 'custom_subject',
                  custom_subject_name: e.target.value
                })}
                required
              />
            )}
          </div>
        )}

        <div className="form-group">
          <label>Mavzu (ixtiyoriy)</label>
          <input
            type="text"
            className="input"
            placeholder="Dars mavzusini kiriting..."
            value={formData.title}
            onChange={(e) => setFormData({ ...formData, title: e.target.value })}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={loading}>
            Bekor qilish
          </button>
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Saqlanmoqda...' : 'Saqlash'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
