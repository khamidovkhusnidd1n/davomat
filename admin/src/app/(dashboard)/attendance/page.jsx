'use client';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { Search, Plus, X } from 'lucide-react';
import { getTashkentTodayStr, formatDateUz, TASHKENT_TZ } from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';
import styles from './page.module.css';

export default function AttendancePage() {
  const [attendances, setAttendances] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [search, setSearch] = useState('');
  const [filterGroup, setFilterGroup] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [updatingId, setUpdatingId] = useState(null);
  const [editStatus, setEditStatus] = useState('');
  const [editLateHours, setEditLateHours] = useState('');
  const [userRole, setUserRole] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [allGroups, setAllGroups] = useState([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);

  // Yangi davomat uchun
  const [showNewModal, setShowNewModal] = useState(false);
  const [newAttDate, setNewAttDate] = useState(() => getTashkentTodayStr());
  const [newAttGroupId, setNewAttGroupId] = useState('');
  const [dayLessons, setDayLessons] = useState([]);
  const [selectedLessonId, setSelectedLessonId] = useState('');
  const [groupStudents, setGroupStudents] = useState([]);
  const [newAttData, setNewAttData] = useState({});
  const [loadedExistingCount, setLoadedExistingCount] = useState(0);
  const [isSaving, setIsSaving] = useState(false);

  const canWrite = ['sysadmin', 'admin', 'academic', 'nazoratchi'].includes(userRole);

  useEffect(() => {
    let active = true;

    async function init() {
      let initialDate = getTashkentTodayStr();
      let initialGroup = '';
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        if (params.get('group')) initialGroup = params.get('group');
        if (params.get('date')) initialDate = params.get('date');
      }

      if (active) {
        setFilterDate(initialDate);
        if (initialGroup) setFilterGroup(initialGroup);
      }

      try {
        const { data: { user } } = await supabase.auth.getUser();
        let role = null;
        if (user && active) {
          setCurrentUser(user);
          const { data: userData } = await supabase
            .from('users')
            .select('role, id')
            .eq('id', user.id)
            .single();
          if (userData && active) {
            role = userData.role;
            setUserRole(userData.role);
          }
        }

        let groupsQuery = supabase.from('groups').select('id, name, status').order('name');
        if (role === 'nazoratchi' && user?.id) {
          groupsQuery = groupsQuery.eq('nazoratchi_id', user.id);
        }
        const { data: groupsData, error: gErr } = await groupsQuery;
        if (gErr) throw gErr;
        if (active && groupsData) {
          setAllGroups(groupsData);
        }
      } catch (err) {
        console.error('Attendance init error:', err);
        if (active) setFetchError(err.message || "Ma'lumotlarni yuklashda xatolik");
      } finally {
        if (active) setGroupsLoaded(true);
      }
    }

    init();
    return () => {
      active = false;
    };
  }, []);

  const fetchAttendance = useCallback(async () => {
    try {
      setLoading(true);
      setFetchError('');

      const matchedGroupId = filterGroup
        ? allGroups.find(g => g.name === filterGroup)?.id || null
        : null;

      if (filterGroup && !matchedGroupId) {
        setAttendances([]);
        return;
      }

      const buildQuery = () => {
        let query = supabase
          .from('attendance')
          .select(`
            id,
            status,
            late_hours,
            created_at,
            students ( users ( full_name ) ),
            lessons!inner ( id, lesson_date, title, start_time, end_time, group_id, groups ( id, name ) ),
            users!attendance_marked_by_fkey ( full_name )
          `)
          .order('created_at', { ascending: false });

        if (filterDate) {
          query = query.eq('lessons.lesson_date', filterDate);
        }
        if (matchedGroupId) {
          query = query.eq('lessons.group_id', matchedGroupId);
        }
        return query;
      };

      if (filterDate || matchedGroupId) {
        const rows = await fetchAllRows(buildQuery);
        setAttendances(rows);
      } else {
        const { data, error } = await buildQuery().limit(1000);
        if (error) throw error;
        setAttendances(data || []);
      }
    } catch (error) {
      console.error('Error fetching attendance:', error);
      setFetchError(error.message || 'Davomatni yuklashda xatolik yuz berdi');
      setAttendances([]);
    } finally {
      setLoading(false);
    }
  }, [filterDate, filterGroup, allGroups]);

  useEffect(() => {
    if (!groupsLoaded) return;
    fetchAttendance();
  }, [groupsLoaded, fetchAttendance]);

  const handleUpdateRecord = async (id) => {
    if (!canWrite) return;
    try {
      let hours = 0;
      if (editStatus === 'late') {
        hours = parseInt(editLateHours, 10);
        if (isNaN(hours) || hours <= 0 || hours > 6) {
          alert("Kech qolgan soat 1 dan 6 gacha bo'lishi kerak!");
          return;
        }
      }

      setUpdatingId(id);
      const { error } = await supabase
        .from('attendance')
        .update({
          status: editStatus,
          late_hours: hours,
          marked_by: currentUser?.id || null,
        })
        .eq('id', id);
      if (error) throw error;
      setEditingId(null);
      fetchAttendance();
    } catch (e) {
      alert('Xatolik yuz berdi: ' + e.message);
    } finally {
      setUpdatingId(null);
    }
  };

  // Load active students & all lessons on (group, date) when modal inputs change
  useEffect(() => {
    let active = true;

    async function loadGroupAndLessons() {
      if (!showNewModal || !newAttGroupId || !newAttDate) {
        if (active) {
          setGroupStudents([]);
          setDayLessons([]);
          setSelectedLessonId('');
          setNewAttData({});
          setLoadedExistingCount(0);
        }
        return;
      }

      try {
        const [stds, lessonsRes] = await Promise.all([
          fetchAllRows(() =>
            supabase
              .from('students')
              .select('id, users(full_name)')
              .eq('group_id', newAttGroupId)
              .eq('status', 'active')
          ),
          supabase
            .from('lessons')
            .select('id, title, start_time, end_time')
            .eq('group_id', newAttGroupId)
            .eq('lesson_date', newAttDate)
            .order('start_time', { ascending: true }),
        ]);

        if (lessonsRes.error) throw lessonsRes.error;
        if (!active) return;

        const lesList = lessonsRes.data || [];
        setGroupStudents(stds);
        setDayLessons(lesList);
        setSelectedLessonId(lesList[0]?.id || '');
      } catch (err) {
        console.error('Error loading modal students/lessons:', err);
      }
    }

    loadGroupAndLessons();
    return () => {
      active = false;
    };
  }, [showNewModal, newAttGroupId, newAttDate]);

  // Overlay existing attendance when lesson or students change
  useEffect(() => {
    let active = true;

    async function loadExistingAttendance() {
      if (!showNewModal || groupStudents.length === 0) {
        if (active) {
          setNewAttData({});
          setLoadedExistingCount(0);
        }
        return;
      }

      const initData = {};
      groupStudents.forEach(s => {
        initData[s.id] = { status: 'present', late_hours: 0 };
      });

      if (!selectedLessonId) {
        if (active) {
          setNewAttData(initData);
          setLoadedExistingCount(0);
        }
        return;
      }

      try {
        const { data: existingAtt, error } = await supabase
          .from('attendance')
          .select('student_id, status, late_hours')
          .eq('lesson_id', selectedLessonId);

        if (error) throw error;
        if (!active) return;

        let count = 0;
        (existingAtt || []).forEach(rec => {
          if (initData[rec.student_id]) {
            initData[rec.student_id] = {
              status: rec.status || 'present',
              late_hours: rec.late_hours || 0,
            };
            count++;
          }
        });

        setNewAttData(initData);
        setLoadedExistingCount(count);
      } catch (err) {
        console.error('Error loading existing attendance:', err);
        if (active) {
          setNewAttData(initData);
          setLoadedExistingCount(0);
        }
      }
    }

    loadExistingAttendance();
    return () => {
      active = false;
    };
  }, [showNewModal, selectedLessonId, groupStudents]);

  const handleSaveNewAttendance = async () => {
    if (!canWrite) return;
    if (!newAttGroupId || !newAttDate) {
      return alert('Guruh va sanani tanlang!');
    }
    if (!currentUser?.id) {
      return alert('Foydalanuvchi sessiyasi topilmadi, sahifani yangilang.');
    }

    // Validate late_hours before DB calls
    for (const s of groupStudents) {
      const att = newAttData[s.id];
      if (att?.status === 'late') {
        const hrs = parseInt(att.late_hours, 10);
        if (isNaN(hrs) || hrs < 1 || hrs > 6) {
          return alert(`${s.users?.full_name || 'Tinglovchi'} uchun kech qolgan soat 1 dan 6 gacha bo'lishi kerak!`);
        }
      }
    }

    setIsSaving(true);
    try {
      let lessonId = selectedLessonId;

      if (!lessonId) {
        const { data: newLesson, error: lErr } = await supabase
          .from('lessons')
          .insert({
            group_id: newAttGroupId,
            lesson_date: newAttDate,
            title: 'Webdan kiritildi',
            created_by: currentUser.id,
          })
          .select('id')
          .single();
        if (lErr) throw lErr;
        lessonId = newLesson.id;
      }

      const rows = groupStudents.map(s => {
        const att = newAttData[s.id] || { status: 'present', late_hours: 0 };
        const lateHours = att.status === 'late' ? (parseInt(att.late_hours, 10) || 1) : 0;
        return {
          lesson_id: lessonId,
          student_id: s.id,
          status: att.status,
          late_hours: lateHours,
          marked_by: currentUser.id,
        };
      });

      const { error } = await supabase
        .from('attendance')
        .upsert(rows, { onConflict: 'lesson_id,student_id' });
      if (error) throw error;

      alert('Davomat saqlandi!');
      setShowNewModal(false);
      fetchAttendance();
    } catch (e) {
      alert('Xato: ' + e.message);
    } finally {
      setIsSaving(false);
    }
  };

  const activeGroups = allGroups.filter(g => g.status !== 'archived');

  const filtered = attendances.filter(a => {
    const studentName = a.students?.users?.full_name?.toLowerCase() || '';
    const groupName = a.lessons?.groups?.name?.toLowerCase() || '';
    const query = search.trim().toLowerCase();
    return !query || studentName.includes(query) || groupName.includes(query);
  });

  const colSpan = canWrite ? 9 : 8;

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.searchWrapper}>
          <Search size={20} className={styles.searchIcon} />
          <input
            type="text"
            placeholder="Tinglovchi yoki guruh..."
            className="input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          className="input"
          style={{ maxWidth: '220px' }}
          value={filterGroup}
          onChange={(e) => setFilterGroup(e.target.value)}
        >
          <option value="">Barcha guruhlar</option>
          {allGroups.map(g => (
            <option key={g.id} value={g.name}>
              {g.name}{g.status === 'archived' ? ' (Arxiv)' : ''}
            </option>
          ))}
        </select>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <input
            type="date"
            className="input"
            style={{ maxWidth: '160px' }}
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
          />
          {filterDate && (
            <button
              className="btn btn-secondary"
              style={{ padding: '0.5rem 0.75rem', fontSize: '0.85rem' }}
              onClick={() => setFilterDate('')}
              title="Sanani tozalash"
            >
              Tozalash
            </button>
          )}
        </div>

        {canWrite && (
          <button
            className="btn btn-primary"
            onClick={() => setShowNewModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '5px' }}
          >
            <Plus size={16} /> Web Davomat
          </button>
        )}
      </div>

      {fetchError && (
        <div style={{ padding: '12px 16px', borderRadius: '8px', background: 'var(--error-light)', color: 'var(--error)' }}>
          Xatolik: {fetchError}
        </div>
      )}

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
                  <th>Tinglovchi</th>
                  <th>Guruh</th>
                  <th>Dars Mavzusi</th>
                  <th>Status</th>
                  <th>Kech qolgan soat</th>
                  <th>Belgiladi</th>
                  {canWrite && <th>Harakat</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={colSpan} className={styles.emptyText}>Ma'lumot topilmadi</td>
                  </tr>
                ) : (
                  filtered.map((record, index) => {
                    const lessonDateLabel = formatDateUz(record.lessons?.lesson_date);
                    const timeLabel = record.created_at
                      ? new Date(record.created_at).toLocaleTimeString('uz-UZ', {
                          timeZone: TASHKENT_TZ,
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '-';

                    return (
                      <tr key={record.id}>
                        <td>{index + 1}</td>
                        <td>
                          <div className={styles.dateBlock}>
                            <span className={styles.date}>{lessonDateLabel}</span>
                            <span className={styles.time}>{timeLabel}</span>
                          </div>
                        </td>
                        <td style={{ fontWeight: 'bold' }}>{record.students?.users?.full_name || "Noma'lum"}</td>
                        <td>{record.lessons?.groups?.name || '-'}</td>
                        <td>{record.lessons?.title || 'Mavzusiz'}</td>
                        <td>
                          {editingId === record.id ? (
                            <select
                              className="input"
                              style={{ width: '130px', padding: '4px' }}
                              value={editStatus}
                              disabled={updatingId === record.id}
                              onChange={async (e) => {
                                const val = e.target.value;
                                setEditStatus(val);
                                if (val !== 'late') {
                                  try {
                                    setUpdatingId(record.id);
                                    const { error } = await supabase
                                      .from('attendance')
                                      .update({
                                        status: val,
                                        late_hours: 0,
                                        marked_by: currentUser?.id || null,
                                      })
                                      .eq('id', record.id);
                                    if (error) throw error;
                                    setEditingId(null);
                                    fetchAttendance();
                                  } catch (err) {
                                    alert('Xato: ' + err.message);
                                  } finally {
                                    setUpdatingId(null);
                                  }
                                }
                              }}
                            >
                              <option value="present">Kelgan</option>
                              <option value="absent">Kelmagan (Sababsiz)</option>
                              <option value="excused">Kelmagan (Sababli)</option>
                              <option value="late">Kech qolgan</option>
                            </select>
                          ) : (
                            <span
                              className={`${styles.statusBadge} ${styles[record.status] || ''}`}
                              style={{ cursor: canWrite ? 'pointer' : 'default' }}
                              onClick={() => {
                                if (canWrite) {
                                  setEditingId(record.id);
                                  setEditStatus(record.status);
                                  setEditLateHours(record.late_hours?.toString() || '1');
                                }
                              }}
                              title={canWrite ? "O'zgartirish uchun bosing" : ''}
                            >
                              {record.status === 'present'
                                ? 'Kelgan'
                                : record.status === 'excused'
                                  ? 'Kelmagan (Sababli)'
                                  : record.status === 'absent' || record.status === 'unexcused'
                                    ? 'Kelmagan (Sababsiz)'
                                    : 'Kech qolgan'}
                            </span>
                          )}
                        </td>
                        <td>
                          {editingId === record.id && editStatus === 'late' ? (
                            <input
                              type="number"
                              min="1"
                              max="6"
                              style={{ width: '60px', padding: '4px' }}
                              className="input"
                              value={editLateHours}
                              onChange={(e) => setEditLateHours(e.target.value)}
                            />
                          ) : (
                            record.status === 'late' ? <span>{record.late_hours || 0} soat</span> : '-'
                          )}
                        </td>
                        <td className={styles.textSmall}>{record.users?.full_name || 'Tizim'}</td>
                        {canWrite && (
                          <td>
                            {editingId === record.id && editStatus === 'late' && (
                              <div style={{ display: 'flex', gap: '5px' }}>
                                <button
                                  className="btn btn-primary"
                                  style={{ padding: '4px 8px' }}
                                  disabled={updatingId === record.id}
                                  onClick={() => handleUpdateRecord(record.id)}
                                >
                                  Saqlash
                                </button>
                                <button
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 8px' }}
                                  disabled={updatingId === record.id}
                                  onClick={() => setEditingId(null)}
                                >
                                  X
                                </button>
                              </div>
                            )}
                            {editingId === record.id && editStatus !== 'late' && (
                              <div style={{ display: 'flex', gap: '5px' }}>
                                <button
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 8px' }}
                                  disabled={updatingId === record.id}
                                  onClick={() => setEditingId(null)}
                                >
                                  Bekor qilish
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showNewModal && canWrite && (
        <div className={styles.modalOverlay} onClick={() => setShowNewModal(false)}>
          <div className={styles.modalContent} onClick={e => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2>Davomat kiritish</h2>
              <button className={styles.closeBtn} onClick={() => setShowNewModal(false)}><X size={20} /></button>
            </div>

            <div className={styles.modalFormGroup}>
              <div className={styles.formField}>
                <label>Sana</label>
                <input
                  type="date"
                  className="input"
                  value={newAttDate}
                  onChange={e => setNewAttDate(e.target.value)}
                />
              </div>
              <div className={styles.formField}>
                <label>Guruh</label>
                <select
                  className="input"
                  value={newAttGroupId}
                  onChange={e => setNewAttGroupId(e.target.value)}
                >
                  <option value="">-- Guruhni tanlang --</option>
                  {activeGroups.map(g => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {dayLessons.length > 1 && (
              <div className={styles.formField} style={{ marginBottom: '16px' }}>
                <label>Dars (mashg'ulot)</label>
                <select
                  className="input"
                  value={selectedLessonId}
                  onChange={e => setSelectedLessonId(e.target.value)}
                >
                  {dayLessons.map(l => {
                    const timePrefix = l.start_time && l.end_time
                      ? `${l.start_time.substring(0, 5)}-${l.end_time.substring(0, 5)} `
                      : '';
                    return (
                      <option key={l.id} value={l.id}>
                        {timePrefix}{l.title || 'Dars'}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            {loadedExistingCount > 0 && (
              <div
                style={{
                  padding: '10px 14px',
                  marginBottom: '14px',
                  borderRadius: '8px',
                  background: '#fef3c7',
                  color: '#92400e',
                  fontSize: '0.88rem',
                  border: '1px solid #fde68a',
                }}
              >
                Ushbu dars uchun avval kiritilgan davomat ({loadedExistingCount} ta yozuv) yuklandi. O'zgartirib qayta saqlashingiz mumkin.
              </div>
            )}

            {groupStudents.length > 0 && (
              <div>
                <div style={{ marginBottom: '16px' }}>
                  {groupStudents.map(s => {
                    const att = newAttData[s.id] || { status: 'present', late_hours: 0 };
                    const status = att.status;
                    return (
                      <div key={s.id} className={styles.studentRow}>
                        <div className={styles.studentName}>{s.users?.full_name}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <div className={styles.statusGroup}>
                            <button
                              type="button"
                              className={`${styles.statusBtn} ${status === 'present' ? styles.statusPresent : ''}`}
                              onClick={() => setNewAttData({ ...newAttData, [s.id]: { status: 'present', late_hours: 0 } })}
                            >
                              Kelgan
                            </button>
                            <button
                              type="button"
                              className={`${styles.statusBtn} ${status === 'absent' ? styles.statusAbsent : ''}`}
                              onClick={() => setNewAttData({ ...newAttData, [s.id]: { status: 'absent', late_hours: 0 } })}
                            >
                              Kelmagan
                            </button>
                            <button
                              type="button"
                              className={`${styles.statusBtn} ${status === 'excused' ? styles.statusExcused : ''}`}
                              onClick={() => setNewAttData({ ...newAttData, [s.id]: { status: 'excused', late_hours: 0 } })}
                            >
                              Sababli
                            </button>
                            <button
                              type="button"
                              className={`${styles.statusBtn} ${status === 'late' ? styles.statusLate : ''}`}
                              onClick={() =>
                                setNewAttData({
                                  ...newAttData,
                                  [s.id]: { status: 'late', late_hours: att.late_hours > 0 ? att.late_hours : 1 },
                                })
                              }
                            >
                              Kech qoldi
                            </button>
                          </div>
                          {status === 'late' && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <input
                                type="number"
                                min="1"
                                max="6"
                                className="input"
                                style={{ width: '64px', padding: '4px 8px' }}
                                value={att.late_hours || 1}
                                onChange={(e) =>
                                  setNewAttData({
                                    ...newAttData,
                                    [s.id]: { ...att, status: 'late', late_hours: e.target.value },
                                  })
                                }
                              />
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>soat</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <button
                  className={`btn btn-primary ${styles.saveBtn}`}
                  onClick={handleSaveNewAttendance}
                  disabled={isSaving}
                >
                  {isSaving ? 'Saqlanmoqda...' : 'Davomatni saqlash'}
                </button>
              </div>
            )}
            {newAttGroupId && groupStudents.length === 0 && (
              <p style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '20px 0' }}>
                Ushbu guruhda faol tinglovchilar topilmadi.
              </p>
            )}
            {!newAttGroupId && (
              <p style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '20px 0' }}>
                Guruhni tanlang, shunda o'quvchilar ro'yxati chiqadi.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
