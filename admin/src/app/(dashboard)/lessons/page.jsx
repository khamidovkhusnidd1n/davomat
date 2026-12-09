'use client';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import {
  Search,
  Calendar,
  Eye,
  Plus,
  Edit,
  Trash,
  FileSpreadsheet,
  SlidersHorizontal,
  AlertTriangle,
} from 'lucide-react';
import Link from 'next/link';
import ExcelLessonsImport from '@/components/ExcelLessonsImport/ExcelLessonsImport';
import Modal from '@/components/Modal/Modal';
import {
  DEFAULT_TEACHER_MAX_HOURS,
  formatDateUz,
  getLessonDisplayStatus,
  getLessonEffectiveParas,
  getLessonParaCount,
  getLessonPlannedHours,
  getTashkentTodayStr,
  inferParaCount,
  teacherMatchesEducationType,
} from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';
import styles from './page.module.css';

export default function LessonsPage() {
  const [lessons, setLessons] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('all');

  // Modal states
  const [showModal, setShowModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [activeTab, setActiveTab] = useState('active');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [userRole, setUserRole] = useState(null);
  const [schedules, setSchedules] = useState([]);

  const [subjects, setSubjects] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [teacherSubjects, setTeacherSubjects] = useState([]);
  const [addParaManual, setAddParaManual] = useState(false);
  const [editParaManual, setEditParaManual] = useState(false);

  const [formData, setFormData] = useState({
    group_id: '',
    lesson_date: getTashkentTodayStr(),
    title: '',
    start_time: '09:00',
    end_time: '13:40',
    para_count: 3,
    subject_id: '',
    teacher_id: '',
    custom_subject_name: '',
    lesson_type: 'practice',
  });
  const [editFormData, setEditFormData] = useState({
    id: '',
    group_id: '',
    lesson_date: '',
    title: '',
    start_time: '09:00',
    end_time: '13:40',
    para_count: 3,
    subject_id: '',
    teacher_id: '',
    custom_subject_name: '',
    lesson_type: 'practice',
  });
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusForm, setStatusForm] = useState({
    status: 'scheduled',
    cancelled_paras: 0,
    status_reason: '',
  });

  useEffect(() => {
    fetchLessons();
    fetchGroups();
    fetchSchedules();
    fetchSubjects();
    fetchTeachers();
    fetchTeacherSubjects();
  }, []);

  async function fetchSubjects() {
    const { data } = await supabase.from('subjects').select('id, name').order('name');
    if (data) setSubjects(data);
  }

  async function fetchTeachers(targetDate = getTashkentTodayStr()) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;

      const res = await fetch(
        `/api/teachers/workload?date=${encodeURIComponent(targetDate || getTashkentTodayStr())}`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store',
        }
      );
      if (!res.ok) return;
      const json = await res.json();
      setTeachers(json.teachers || []);
    } catch (err) {
      console.error('Error fetching teachers workload:', err);
    }
  }

  async function fetchTeacherSubjects() {
    const { data } = await supabase.from('teacher_subjects').select('teacher_id, subject_id');
    if (data) setTeacherSubjects(data);
  }

  async function fetchSchedules() {
    const { data } = await supabase
      .from('schedules')
      .select('id, group_id, day_of_week, start_time, end_time')
      .order('day_of_week')
      .order('start_time');
    if (data) setSchedules(data);
  }

  async function fetchGroups() {
    const { data } = await supabase.from('groups').select('id, name, education_type, status').order('name');
    if (data) setGroups(data);
  }

  async function fetchLessons(silent = false) {
    try {
      if (!silent) setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: userData } = await supabase.from('users').select('role').eq('id', user.id).single();
        if (userData) {
          setUserRole(userData.role);
        }
      }

      const loadRows = async (withExtendedCols) => {
        const extCols = withExtendedCols ? 'status, para_count, cancelled_paras, status_reason, ' : '';
        return await fetchAllRows(() =>
          supabase
            .from('lessons')
            .select(`
              id,
              title,
              lesson_date,
              start_time,
              end_time,
              group_id,
              schedule_id,
              teacher_id,
              subject_id,
              lesson_type,
              ${extCols}groups ( name, course_name, education_type, status ),
              users!lessons_created_by_fkey ( full_name ),
              teachers ( full_name ),
              subjects ( name ),
              attendance ( status )
            `)
            .order('lesson_date', { ascending: false })
        );
      };

      let data;
      try {
        data = await loadRows(true);
      } catch (lErr) {
        if (lErr?.code === '42703') {
          data = await loadRows(false);
        } else {
          throw lErr;
        }
      }

      setLessons(data);
    } catch (error) {
      console.error('Error fetching lessons:', error);
    } finally {
      setLoading(false);
    }
  }
  const isWriteEnabled = userRole === 'sysadmin' || userRole === 'admin' || userRole === 'academic';
  const canChangeStatus = ['sysadmin', 'admin', 'academic', 'nazoratchi'].includes(userRole);

  const filteredLessons = lessons.filter(l => {
    const isArchived = l.groups?.status === 'archived';
    const matchesTab = activeTab === 'archived' ? isArchived : !isArchived;

    const matchesSearch = 
      l.title?.toLowerCase().includes(search.toLowerCase()) || 
      l.groups?.name?.toLowerCase().includes(search.toLowerCase()) ||
      l.subjects?.name?.toLowerCase().includes(search.toLowerCase()) ||
      l.teachers?.full_name?.toLowerCase().includes(search.toLowerCase());
    const matchesGroup = selectedGroup === 'all' || l.group_id === selectedGroup;
    return matchesTab && matchesSearch && matchesGroup;
  });
  const parseLessonTitle = (rawTitle, scheduleId, schedulesList) => {
    let startTime = '09:00';
    let endTime = '13:00';
    let cleanTitle = rawTitle || '';

    const timePrefixMatch = cleanTitle.match(/^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})\s*\|\s*(.*)$/);
    if (timePrefixMatch) {
      startTime = timePrefixMatch[1];
      endTime = timePrefixMatch[2];
      cleanTitle = timePrefixMatch[3];
    } else if (scheduleId) {
      const sch = schedulesList.find(s => s.id === scheduleId);
      if (sch) {
        startTime = sch.start_time.substring(0, 5);
        endTime = sch.end_time.substring(0, 5);
      }
    }
    return { startTime, endTime, cleanTitle };
  };

  async function handleSaveLesson(e) {
    e.preventDefault();
    if (!formData.group_id || !formData.lesson_date || !formData.start_time || !formData.end_time) return;

    try {
      setSaving(true);
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;

      const res = await fetch('/api/lessons/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...formData,
          para_count: Number(formData.para_count) || 1,
        }),
      });

      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Saqlashda xatolik yuz berdi');

      setShowModal(false);
      setAddParaManual(false);
      const todayStr = getTashkentTodayStr();
      setFormData({
        group_id: '',
        lesson_date: todayStr,
        title: '',
        start_time: '09:00',
        end_time: '13:40',
        para_count: 3,
        subject_id: '',
        teacher_id: '',
        custom_subject_name: '',
        lesson_type: 'practice',
      });
      fetchLessons(true);
      fetchSchedules();
      fetchTeachers(formData.lesson_date || todayStr);
    } catch (err) {
      console.error(err);
      alert('Xatolik yuz berdi: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  const handleEditClick = (lesson) => {
    const { startTime, endTime, cleanTitle } = parseLessonTitle(lesson.title, lesson.schedule_id, schedules);
    const actualStart = lesson.start_time ? lesson.start_time.substring(0, 5) : startTime;
    const actualEnd = lesson.end_time ? lesson.end_time.substring(0, 5) : endTime;
    const explicitParas = lesson.para_count || Math.max(1, inferParaCount(actualStart, actualEnd, 1));
    const assigned = lesson.teacher_id
      ? teacherSubjects.filter((ts) => ts.teacher_id === lesson.teacher_id).map((ts) => ts.subject_id)
      : [];
    const isAssigned = assigned.includes(lesson.subject_id);

    setEditParaManual(Boolean(lesson.para_count));
    setEditFormData({
      id: lesson.id,
      group_id: lesson.group_id || '',
      lesson_date: lesson.lesson_date || '',
      title: cleanTitle,
      start_time: actualStart,
      end_time: actualEnd,
      para_count: explicitParas,
      subject_id: (lesson.subject_id && isAssigned) ? lesson.subject_id : (lesson.subject_id ? 'custom_subject' : ''),
      teacher_id: lesson.teacher_id || '',
      custom_subject_name: (!isAssigned && lesson.subject_id) ? (subjects.find((s) => s.id === lesson.subject_id)?.name || '') : '',
      lesson_type: lesson.lesson_type || 'practice',
    });
    fetchTeachers(lesson.lesson_date || getTashkentTodayStr());
    setShowEditModal(true);
  };

  const handleUpdateLesson = async (e) => {
    e.preventDefault();
    if (!editFormData.group_id || !editFormData.lesson_date || !editFormData.start_time || !editFormData.end_time) return;

    try {
      setEditing(true);
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;

      const res = await fetch('/api/lessons/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...editFormData,
          para_count: Number(editFormData.para_count) || 1,
        }),
      });

      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Saqlashda xatolik yuz berdi');

      setShowEditModal(false);
      fetchLessons(true);
      fetchSchedules();
      fetchTeachers(editFormData.lesson_date || getTashkentTodayStr());
    } catch (err) {
      console.error(err);
      alert('Xatolik yuz berdi: ' + err.message);
    } finally {
      setEditing(false);
    }
  };

  const handleDeleteLesson = async (id) => {
    if (!confirm("Haqiqatan ham ushbu darsni o'chirmoqchimisiz? Darsga tegishli barcha davomatlar ham butunlay o'chib ketadi!")) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(`/api/lessons/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "O'chirishda xatolik");

      fetchLessons(true);
      fetchTeachers();
    } catch (err) {
      console.error(err);
      alert("O'chirishda xatolik: " + err.message);
    }
  };

  const openStatusModal = (lesson) => {
    const totalParas = Math.max(1, getLessonParaCount(lesson));
    const curCancelled = Math.max(0, Math.min(totalParas, parseInt(lesson.cancelled_paras, 10) || 0));
    setStatusTarget(lesson);
    setStatusForm({
      status: lesson.status || 'scheduled',
      cancelled_paras: curCancelled,
      status_reason: lesson.status_reason || '',
    });
    setShowStatusModal(true);
  };

  const handleSaveStatus = async (e) => {
    e.preventDefault();
    if (!statusTarget) return;
    try {
      setUpdatingStatus(true);
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(`/api/lessons/${statusTarget.id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          status: statusForm.status,
          cancelled_paras: Number(statusForm.cancelled_paras) || 0,
          status_reason: statusForm.status_reason,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Holatni o'zgartirishda xatolik");

      setShowStatusModal(false);
      setStatusTarget(null);
      fetchLessons(true);
      fetchTeachers(statusTarget.lesson_date || getTashkentTodayStr());
    } catch (err) {
      alert(err.message);
    } finally {
      setUpdatingStatus(false);
    }
  };

  const updateAddTime = (field, val) => {
    setFormData((prev) => {
      const next = { ...prev, [field]: val };
      if (!addParaManual && next.start_time && next.end_time && next.start_time < next.end_time) {
        next.para_count = Math.max(1, inferParaCount(next.start_time, next.end_time, 1));
      }
      return next;
    });
  };

  const updateEditTime = (field, val) => {
    setEditFormData((prev) => {
      const next = { ...prev, [field]: val };
      if (!editParaManual && next.start_time && next.end_time && next.start_time < next.end_time) {
        next.para_count = Math.max(1, inferParaCount(next.start_time, next.end_time, 1));
      }
      return next;
    });
  };

  // Filter logic for teachers
  const selectedFormGroup = groups.find(g => g.id === formData.group_id);
  const groupEduType = selectedFormGroup?.education_type;

  const displayTeachers = groupEduType
    ? teachers.filter(t => teacherMatchesEducationType(t.education_type, groupEduType))
    : teachers;

  const selectedEditGroup = groups.find(g => g.id === editFormData.group_id);
  const editGroupEduType = selectedEditGroup?.education_type;

  const displayEditTeachers = editGroupEduType
    ? teachers.filter(t => teacherMatchesEducationType(t.education_type, editGroupEduType))
    : teachers;

  const addAssignedSubs = formData.teacher_id
    ? teacherSubjects
        .filter(ts => ts.teacher_id === formData.teacher_id)
        .map(ts => subjects.find(s => s.id === ts.subject_id))
        .filter(Boolean)
    : [];

  const addHasAssignedSubs = addAssignedSubs.length > 0;

  const editAssignedSubs = editFormData.teacher_id
    ? teacherSubjects
        .filter(ts => ts.teacher_id === editFormData.teacher_id)
        .map(ts => subjects.find(s => s.id === ts.subject_id))
        .filter(Boolean)
    : [];

  const editHasAssignedSubs = editAssignedSubs.length > 0;

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <h1>Darslar jadvali</h1>
          <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
            <button 
              className={`btn ${activeTab === 'active' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveTab('active')}
              style={{ padding: '6px 12px', fontSize: '14px' }}
            >
              Faol guruhlar
            </button>
            <button 
              className={`btn ${activeTab === 'archived' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveTab('archived')}
              style={{ padding: '6px 12px', fontSize: '14px' }}
            >
              Arxivlangan guruhlar
            </button>
          </div>
        </div>

      
        <div className={styles.controls}>
          <div className={styles.searchWrapper}>
            <Search size={18} className={styles.searchIcon} />
            <input
              type="text"
              placeholder="Dars mavzusi yoki guruh..."
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="input"
            style={{ width: 'auto', minWidth: '180px' }}
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value)}
          >
            <option value="all">Barcha guruhlar</option>
            {groups.filter(g => activeTab === 'archived' ? g.status === 'archived' : g.status !== 'archived').map(g => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </div>
        {isWriteEnabled && (
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              className="btn btn-secondary"
              style={{
                backgroundColor: 'var(--primary-light)',
                color: 'var(--primary)',
                borderColor: 'rgba(var(--primary-rgb), 0.3)',
              }}
              onClick={() => setShowImport(true)}
            >
              <FileSpreadsheet size={18} /> Excel Import
            </button>
            <button className="btn btn-primary" onClick={() => setShowModal(true)}>
              <Plus size={20} />
              <span>Dars qo'shish</span>
            </button>
          </div>
        )}
      </div>

      <div className={`card ${styles.tableCard}`}>
        {loading ? (
          <div className={styles.loading}>Yuklanmoqda...</div>
        ) : (
          <div className={styles.tableResponsive}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Sana</th>
                  <th>Guruh</th>
                  <th>Mavzu</th>
                  <th>Yaratuvchi</th>
                  <th>Davomat</th>
                  <th>Amallar</th>
                </tr>
              </thead>
              <tbody>
                {filteredLessons.length === 0 ? (
                  <tr>
                    <td colSpan="7" className={styles.emptyText}>Ma'lumot topilmadi</td>
                  </tr>
                ) : (
                  filteredLessons.map((lesson, index) => {
                    const present = lesson.attendance.filter(a => a.status === 'present').length;
                    const total = lesson.attendance.length;
                    const rate = total > 0 ? Math.round((present / total) * 100) : 0;
                    const displayStatus = getLessonDisplayStatus(lesson);
                    const totalParas = Math.max(1, getLessonParaCount(lesson));
                    const effectiveParas = getLessonEffectiveParas(lesson);
                    const plannedHours = getLessonPlannedHours(lesson);
                    const isInactive = lesson.status === 'cancelled' || lesson.status === 'not_held';

                    return (
                      <tr key={lesson.id} style={isInactive ? { opacity: 0.7 } : undefined}>
                        <td>{index + 1}</td>
                        <td>
                          <div className={styles.dateWrapper}>
                            <Calendar size={14} className={styles.dateIcon} />
                            {formatDateUz(lesson.lesson_date)}
                          </div>
                        </td>
                        <td style={{ fontWeight: 'bold' }}>{lesson.groups?.name || 'Noma\'lum'}</td>
                        <td>
                          <div className={styles.subjectTopicWrapper}>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                              {lesson.subjects?.name && (
                                <span className={styles.subjectBadge}>
                                  {lesson.subjects.name}
                                </span>
                              )}
                              <span style={{
                                fontSize: '0.68rem',
                                padding: '1px 5px',
                                borderRadius: '3px',
                                background: lesson.lesson_type === 'theory' ? 'rgba(59, 130, 246, 0.15)' : lesson.lesson_type === 'field' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                                color: lesson.lesson_type === 'theory' ? '#3b82f6' : lesson.lesson_type === 'field' ? '#d97706' : '#10b981',
                                fontWeight: '600'
                              }}>
                                {lesson.lesson_type === 'theory' ? 'Nazariy' : lesson.lesson_type === 'field' ? "Ko'chma dars" : 'Amaliy'}
                              </span>
                              <span style={{
                                fontSize: '0.7rem',
                                padding: '2px 7px',
                                borderRadius: '999px',
                                background: displayStatus.bg,
                                color: displayStatus.color,
                                fontWeight: '600',
                              }}>
                                {displayStatus.label}
                              </span>
                              <span style={{
                                fontSize: '0.7rem',
                                padding: '2px 7px',
                                borderRadius: '4px',
                                background: 'rgba(148, 163, 184, 0.14)',
                                color: 'var(--text-secondary)',
                                fontWeight: '600',
                              }}>
                                {isInactive
                                  ? `${totalParas} para (0 soat)`
                                  : effectiveParas < totalParas
                                    ? `${effectiveParas}/${totalParas} para (${plannedHours} soat)`
                                    : `${totalParas} para (${totalParas * 2} soat)`}
                              </span>
                            </div>
                            <div className={styles.topicText} style={isInactive ? { textDecoration: 'line-through' } : undefined}>
                              {lesson.title || 'Mavzusiz'}
                            </div>
                            {lesson.teachers?.full_name && (
                              <span className={styles.teacherText}>
                                O'qituvchi: {lesson.teachers.full_name}
                              </span>
                            )}
                            {lesson.status_reason && (
                              <span style={{ fontSize: '0.75rem', color: '#d97706' }}>
                                Sabab: {lesson.status_reason}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>{lesson.users?.full_name || 'Tizim'}</td>
                        <td>
                          {isInactive ? (
                            <span style={{ fontSize: '0.8rem', color: displayStatus.color, fontWeight: '500' }}>
                              {displayStatus.label}
                            </span>
                          ) : total > 0 ? (
                            <div className={styles.progressWrapper}>
                              <div className={styles.progressBar}>
                                <div
                                  className={styles.progressFill}
                                  style={{ width: `${rate}%`, background: rate > 80 ? 'var(--success)' : rate > 50 ? 'var(--warning)' : 'var(--error)' }}
                                ></div>
                              </div>
                              <span className={styles.progressText}>{rate}% ({present}/{total})</span>
                            </div>
                          ) : displayStatus.code === 'completed' ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '0.75rem',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              background: 'rgba(245, 158, 11, 0.14)',
                              color: '#b45309',
                              fontWeight: '600',
                            }}>
                              <AlertTriangle size={12} /> Davomat olinmagan — tekshiring
                            </span>
                          ) : (
                            <span className={styles.textMuted}>Kiritilmagan</span>
                          )}
                        </td>
                        <td>
                          <div className={styles.actionsContainer}>
                            <Link href={`/attendance?group=${encodeURIComponent(lesson.groups?.name || '')}&date=${lesson.lesson_date}`}>
                              <button className={styles.actionBtn} title="Ko'rish">
                                <Eye size={18} />
                              </button>
                            </Link>
                            {canChangeStatus && (
                              <button
                                className={styles.actionBtn}
                                onClick={() => openStatusModal(lesson)}
                                title="Dars holatini o'zgartirish (Bekor / O'tkazilmadi / Qisman)"
                                style={{ color: '#d97706' }}
                              >
                                <SlidersHorizontal size={17} />
                              </button>
                            )}
                            {isWriteEnabled && (
                              <button className={styles.actionBtn} onClick={() => handleEditClick(lesson)} title="Tahrirlash">
                                <Edit size={18} />
                              </button>
                            )}
                            {(userRole === 'sysadmin' || userRole === 'admin') && (
                              <button className={`${styles.actionBtn} ${styles.deleteBtn}`} onClick={() => handleDeleteLesson(lesson.id)} title="O'chirish">
                                <Trash size={18} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title="Yangi dars qo'shish"
      >
        <form onSubmit={handleSaveLesson}>
          <div className="form-group">
            <label>Guruh</label>
            <select 
              className="input" 
              value={formData.group_id}
              onChange={(e) => {
                const newGId = e.target.value;
                const newG = groups.find(g => g.id === newGId);
                const curTeacher = teachers.find(t => t.id === formData.teacher_id);
                const keepTeacher = !newG?.education_type || !curTeacher || teacherMatchesEducationType(curTeacher.education_type, newG.education_type);
                setFormData({
                  ...formData,
                  group_id: newGId,
                  schedule_id: '',
                  ...(keepTeacher ? {} : { teacher_id: '', subject_id: '', custom_subject_name: '' }),
                });
              }}
              required
            >
              <option value="">Guruhni tanlang</option>
              {groups.filter(g => g.status !== 'archived').map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
            <div className="form-group">
              <label>Dars boshlanishi</label>
              <input 
                type="time" 
                className="input" 
                value={formData.start_time}
                onChange={(e) => updateAddTime('start_time', e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label>Dars tugashi</label>
              <input 
                type="time" 
                className="input" 
                value={formData.end_time}
                onChange={(e) => updateAddTime('end_time', e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label>Para soni</label>
              <select
                className="input"
                value={formData.para_count}
                onChange={(e) => {
                  setAddParaManual(true);
                  setFormData({ ...formData, para_count: Number(e.target.value) });
                }}
                required
              >
                {[1, 2, 3, 4, 5, 6].map((p) => (
                  <option key={p} value={p}>{p} para ({p * 2} soat)</option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="form-group">
              <label>Sana</label>
              <input 
                type="date" 
                className="input" 
                value={formData.lesson_date}
                onChange={(e) => {
                  const newDate = e.target.value;
                  setFormData({...formData, lesson_date: newDate});
                  if (newDate) fetchTeachers(newDate);
                }}
                required
              />
            </div>
            <div className="form-group">
              <label>Dars turi</label>
              <select
                className="input"
                value={formData.lesson_type}
                onChange={(e) => setFormData({...formData, lesson_type: e.target.value})}
                required
              >
                <option value="practice">Amaliy</option>
                <option value="theory">Nazariy</option>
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
              {displayTeachers.map(t => {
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

          {formData.teacher_id && (
            <div className="form-group">
              <label>Fan</label>
              {addHasAssignedSubs ? (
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
                    {addAssignedSubs.map(s => (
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
                      onChange={(e) => setFormData({...formData, custom_subject_name: e.target.value})}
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
            <label>Mavzu</label>
            <input 
              type="text" 
              className="input" 
              placeholder="Mavzuni kiriting..."
              value={formData.title}
              onChange={(e) => setFormData({...formData, title: e.target.value})}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>
              Bekor qilish
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        title="Darsni tahrirlash"
      >
        <form onSubmit={handleUpdateLesson}>
          <div className="form-group">
            <label>Guruh</label>
            <select 
              className="input" 
              value={editFormData.group_id}
              onChange={(e) => {
                const newGId = e.target.value;
                const newG = groups.find(g => g.id === newGId);
                const curTeacher = teachers.find(t => t.id === editFormData.teacher_id);
                const keepTeacher = !newG?.education_type || !curTeacher || teacherMatchesEducationType(curTeacher.education_type, newG.education_type);
                setEditFormData({
                  ...editFormData,
                  group_id: newGId,
                  schedule_id: '',
                  ...(keepTeacher ? {} : { teacher_id: '', subject_id: '', custom_subject_name: '' }),
                });
              }}
              required
            >
              <option value="">Guruhni tanlang</option>
              {groups.filter(g => g.status !== 'archived' || g.id === editFormData.group_id).map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
            <div className="form-group">
              <label>Dars boshlanishi</label>
              <input 
                type="time" 
                className="input" 
                value={editFormData.start_time}
                onChange={(e) => updateEditTime('start_time', e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label>Dars tugashi</label>
              <input 
                type="time" 
                className="input" 
                value={editFormData.end_time}
                onChange={(e) => updateEditTime('end_time', e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label>Para soni</label>
              <select
                className="input"
                value={editFormData.para_count}
                onChange={(e) => {
                  setEditParaManual(true);
                  setEditFormData({ ...editFormData, para_count: Number(e.target.value) });
                }}
                required
              >
                {[1, 2, 3, 4, 5, 6].map((p) => (
                  <option key={p} value={p}>{p} para ({p * 2} soat)</option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="form-group">
              <label>Sana</label>
              <input 
                type="date" 
                className="input" 
                value={editFormData.lesson_date}
                onChange={(e) => {
                  const newDate = e.target.value;
                  setEditFormData({...editFormData, lesson_date: newDate});
                  if (newDate) fetchTeachers(newDate);
                }}
                required
              />
            </div>
            <div className="form-group">
              <label>Dars turi</label>
              <select
                className="input"
                value={editFormData.lesson_type}
                onChange={(e) => setEditFormData({...editFormData, lesson_type: e.target.value})}
                required
              >
                <option value="practice">Amaliy</option>
                <option value="theory">Nazariy</option>
                <option value="field">Ko'chma dars</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label>O'qituvchi</label>
            <select 
              className="input" 
              value={editFormData.teacher_id}
              onChange={(e) => {
                const tId = e.target.value;
                const assigned = teacherSubjects
                  .filter(ts => ts.teacher_id === tId)
                  .map(ts => subjects.find(s => s.id === ts.subject_id))
                  .filter(Boolean);
                
                setEditFormData({
                  ...editFormData,
                  teacher_id: tId,
                  subject_id: assigned.length > 0 ? '' : 'custom_subject',
                  custom_subject_name: ''
                });
              }}
              required
            >
              <option value="">O'qituvchini tanlang</option>
              {displayEditTeachers.map(t => {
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

          {editFormData.teacher_id && (
            <div className="form-group">
              <label>Fan</label>
              {editHasAssignedSubs ? (
                <>
                  <select 
                    className="input" 
                    value={editFormData.subject_id}
                    onChange={(e) => setEditFormData({
                      ...editFormData, 
                      subject_id: e.target.value,
                      custom_subject_name: e.target.value === 'custom_subject' ? editFormData.custom_subject_name : ''
                    })}
                    required
                  >
                    <option value="">Fanni tanlang</option>
                    {editAssignedSubs.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                    <option value="custom_subject">+ Yangi fan yozish</option>
                  </select>
                  
                  {editFormData.subject_id === 'custom_subject' && (
                    <input 
                      type="text"
                      className="input"
                      style={{ marginTop: '0.5rem' }}
                      placeholder="Fan nomini kiriting..."
                      value={editFormData.custom_subject_name}
                      onChange={(e) => setEditFormData({...editFormData, custom_subject_name: e.target.value})}
                      required
                    />
                  )}
                </>
              ) : (
                <input 
                  type="text"
                  className="input"
                  placeholder="Fan nomini kiriting..."
                  value={editFormData.custom_subject_name}
                  onChange={(e) => setEditFormData({
                    ...editFormData, 
                    subject_id: 'custom_subject', 
                    custom_subject_name: e.target.value
                  })}
                  required
                />
              )}
            </div>
          )}

          <div className="form-group">
            <label>Mavzu</label>
            <input 
              type="text" 
              className="input" 
              placeholder="Mavzuni kiriting..."
              value={editFormData.title}
              onChange={(e) => setEditFormData({...editFormData, title: e.target.value})}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowEditModal(false)}>
              Bekor qilish
            </button>
            <button type="submit" className="btn btn-primary" disabled={editing}>
              {editing ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={showStatusModal}
        onClose={() => setShowStatusModal(false)}
        title="Dars holatini boshqarish"
      >
        {statusTarget && (() => {
          const totalParas = Math.max(1, getLessonParaCount(statusTarget));
          const isFullInactive = statusForm.status === 'cancelled' || statusForm.status === 'not_held';
          const previewEffective = isFullInactive
            ? 0
            : Math.max(0, totalParas - (Number(statusForm.cancelled_paras) || 0));

          return (
            <form onSubmit={handleSaveStatus}>
              <div style={{ marginBottom: '14px', padding: '10px 12px', borderRadius: '8px', background: 'var(--bg-secondary)', border: '1px solid var(--border)', fontSize: '0.88rem' }}>
                <div><strong>{statusTarget.groups?.name || 'Guruh'}</strong> — {formatDateUz(statusTarget.lesson_date)}</div>
                <div style={{ color: 'var(--text-secondary)', marginTop: '2px' }}>{statusTarget.title || 'Dars'}</div>
              </div>

              <div className="form-group">
                <label>Dars holati</label>
                <select
                  className="input"
                  value={statusForm.status}
                  onChange={(e) => {
                    const nextSt = e.target.value;
                    setStatusForm((prev) => ({
                      ...prev,
                      status: nextSt,
                      cancelled_paras: nextSt === 'cancelled' || nextSt === 'not_held' ? totalParas : 0,
                    }));
                  }}
                >
                  <option value="scheduled">Rejalashtirilgan / Faol (vaqt bo'yicha)</option>
                  <option value="completed">O'tkazildi (qo'lda tasdiqlash)</option>
                  <option value="cancelled">Bekor qilindi (soat hisoblanmaydi)</option>
                  <option value="not_held">O'tkazilmadi (soat hisoblanmaydi)</option>
                </select>
              </div>

              {!isFullInactive && totalParas > 1 && (
                <div className="form-group">
                  <label>Bekor qilingan paralar soni (Jami: {totalParas} para)</label>
                  <select
                    className="input"
                    value={statusForm.cancelled_paras}
                    onChange={(e) => setStatusForm((prev) => ({ ...prev, cancelled_paras: Number(e.target.value) }))}
                  >
                    {Array.from({ length: totalParas }, (_, k) => k).map((c) => (
                      <option key={c} value={c}>
                        {c === 0
                          ? `Barchasi o'tiladi (${totalParas} para = ${totalParas * 2} soat)`
                          : `${c} ta para bekor (${totalParas - c} para = ${(totalParas - c) * 2} soat)`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div style={{ marginBottom: '14px', fontSize: '0.86rem', color: isFullInactive ? '#dc2626' : '#16a34a', fontWeight: '600' }}>
                Yuklama hisobi: {previewEffective} para ({previewEffective * 2} akademik soat)
              </div>

              <div className="form-group">
                <label>Sabab / Izoh (ixtiyoriy)</label>
                <input
                  type="text"
                  className="input"
                  placeholder="Masalan: O'qituvchi xizmat safarida..."
                  value={statusForm.status_reason}
                  onChange={(e) => setStatusForm((prev) => ({ ...prev, status_reason: e.target.value }))}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowStatusModal(false)} disabled={updatingStatus}>
                  Bekor qilish
                </button>
                <button type="submit" className="btn btn-primary" disabled={updatingStatus}>
                  {updatingStatus ? 'Saqlanmoqda...' : 'Saqlash'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

      <ExcelLessonsImport
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        onSuccess={() => {
          fetchLessons(true);
          fetchTeachers();
        }}
      />
    </div>
  );
}
