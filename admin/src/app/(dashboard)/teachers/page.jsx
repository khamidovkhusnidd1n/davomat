'use client';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { Search, Plus, Upload, ChevronDown, ChevronUp, Edit, LayoutGrid, TableProperties, Download, Trash2, BarChart2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import TeacherImportModal from './TeacherImportModal';
import TeacherModal from './TeacherModal';
import ExcelHistoricalImport from '@/components/ExcelHistoricalImport/ExcelHistoricalImport';
import TeacherAnalyticsModal from './TeacherAnalyticsModal';
import {
  DEFAULT_TEACHER_MAX_HOURS,
  getCurrentAcademicYear,
} from '@/lib/academicHours';
import styles from './page.module.css';

export default function TeachersPage() {
  const [teachers, setTeachers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [showImport, setShowImport] = useState(false);
  const [showHistoricalImport, setShowHistoricalImport] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAnalyticsModal, setShowAnalyticsModal] = useState(false);
  const [analyticsTeacher, setAnalyticsTeacher] = useState(null);
  const [selectedTeacher, setSelectedTeacher] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [userRole, setUserRole] = useState(null);
  const [academicYear, setAcademicYear] = useState(() => getCurrentAcademicYear());
  const [viewMode, setViewMode] = useState('cards'); // 'cards' or 'table'

  useEffect(() => {
    fetchData();
  }, [academicYear]);

  async function fetchData(silent = false) {
    try {
      if (!silent) setLoading(true);
      setFetchError('');
      const [{ data: { user } }, { data: { session } }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.auth.getSession(),
      ]);

      if (user) {
        const { data: ud } = await supabase.from('users').select('role').eq('id', user.id).single();
        if (ud) setUserRole(ud.role);
      }

      const token = session?.access_token;
      if (!token) {
        setTeachers([]);
        return;
      }

      const res = await fetch(
        `/api/teachers/workload?academicYear=${encodeURIComponent(academicYear)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }
      );

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "O'qituvchilar yuklamasini yuklashda xatolik");
      }

      setTeachers(json.teachers || []);
    } catch (err) {
      console.error(err);
      setFetchError(err.message || "Ma'lumotlarni yuklashda xatolik");
    } finally {
      setLoading(false);
    }
  }

  const handleDeleteTeacher = async (id) => {
    if (!confirm("Haqiqatan ham ushbu o'qituvchini o'chirmoqchimisiz? Uning barcha biriktirilgan darslaridagi statistikalar ham o'chadi!")) return;
    try {
      const { error } = await supabase.from('teachers').delete().eq('id', id);
      if (error) throw error;
      fetchData(true);
    } catch (err) {
      alert("Xatolik yuz berdi: " + err.message);
    }
  };

  const handleExportExcel = () => {
    const dataToExport = filtered.map((t, idx) => {
      const annualLimit = t.annual_limit || DEFAULT_TEACHER_MAX_HOURS;
      const actualTaught = t.actual_taught_hours ?? 0;
      const manualPrior = t.manual_prior_hours ?? 0;
      const systemTaught = t.system_taught_hours ?? 0;
      const remainingLimit = t.remaining_limit ?? (annualLimit - actualTaught);
      const overLimit = t.over_limit_hours ?? Math.max(0, actualTaught - annualLimit);
      const pct = t.completion_percent ?? (annualLimit > 0 ? Number(((actualTaught / annualLimit) * 100).toFixed(1)) : 0);

      return {
        "№": idx + 1,
        "O'qituvchi": t.full_name,
        "Ilmiy daraja": t.degree || 'Kiritilmagan',
        "Ta'lim turi": (t.education_type || '').split(',').map(s => s.trim()).flatMap(type => type === 'ikkalasi' ? ['Qayta tayyorlov', 'Malaka oshirish'] : [type === 'otm' ? 'OTM' : type === 'malaka_oshirish' ? 'Malaka oshirish' : 'Qayta tayyorlov']).join(', '),
        "Telefon": t.phone || 'Kiritilmagan',
        "Yillik limit": annualLimit,
        "Avvalgi qo'lda soatlar": manualPrior,
        "Tizimda o'tilgan soatlar": systemTaught,
        "Amalda o'tilgan jami": actualTaught,
        "Qolgan yillik limit": remainingLimit > 0 ? remainingLimit : 0,
        "Limitdan oshgan soat": overLimit,
        "Bajarilishi (%)": pct,
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(dataToExport);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "O'qituvchilar Hisoboti");

    // Auto-fit column widths
    const max_len = dataToExport.reduce((acc, row) => {
      Object.keys(row).forEach((key, col_idx) => {
        const val_len = String(row[key] || '').length;
        acc[col_idx] = Math.max(acc[col_idx] || 10, val_len + 2);
      });
      return acc;
    }, []);
    worksheet['!cols'] = max_len.map(w => ({ wch: w }));

    XLSX.writeFile(workbook, `O'qituvchilar_Hisoboti_${academicYear}.xlsx`);
  };

  const filtered = teachers.filter(t => {
    const matchSearch = t.full_name.toLowerCase().includes(search.toLowerCase());
    const tTypes = (t.education_type || '').split(',').map(s => s.trim());
    if (tTypes.includes('ikkalasi')) tTypes.push('qayta_tayyorlov', 'malaka_oshirish');
    const matchType = filterType === 'all' || 
                      tTypes.includes(filterType) || 
                      (filterType === 'ikkalasi' && tTypes.includes('qayta_tayyorlov') && tTypes.includes('malaka_oshirish'));
    return matchSearch && matchType;
  });

  const canWrite = ['sysadmin', 'admin', 'academic'].includes(userRole);

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <div className={styles.searchWrapper}>
            <Search size={18} className={styles.searchIcon} />
            <input
              type="text"
              placeholder="O'qituvchi ismi..."
              className="input"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <select
            className="input"
            style={{ width: 'auto', minWidth: '180px' }}
            value={filterType}
            onChange={e => setFilterType(e.target.value)}
          >
            <option value="all">Barcha ta'lim turlari</option>
            <option value="otm">OTM</option>
            <option value="malaka_oshirish">Malaka oshirish</option>
            <option value="qayta_tayyorlov">Qayta tayyorlov</option>
            <option value="ikkalasi">Barchasi (Ikkalasi)</option>
          </select>
          <select
            className="input"
            style={{ width: 'auto', minWidth: '140px' }}
            value={academicYear}
            onChange={e => setAcademicYear(e.target.value)}
          >
            <option value="2024-2025">2024-2025</option>
            <option value="2025-2026">2025-2026</option>
            <option value="2026-2027">2026-2027</option>
            <option value="2027-2028">2027-2028</option>
          </select>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <div className={styles.toggleGroup}>
            <button 
              className={`${styles.toggleBtn} ${viewMode === 'cards' ? styles.activeToggle : ''}`} 
              onClick={() => setViewMode('cards')}
              title="Kartalar ko'rinishi"
            >
              <LayoutGrid size={18} />
            </button>
            <button 
              className={`${styles.toggleBtn} ${viewMode === 'table' ? styles.activeToggle : ''}`} 
              onClick={() => setViewMode('table')}
              title="Jadval hisoboti ko'rinishi"
            >
              <TableProperties size={18} />
            </button>
          </div>
          {viewMode === 'table' && (
            <button className="btn btn-secondary" style={{ backgroundColor: '#ecfdf5', color: '#10b981', borderColor: '#a7f3d0' }} onClick={handleExportExcel}>
              <Download size={18} /> Excel hisobot
            </button>
          )}
            {canWrite && (
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <button className="btn btn-secondary" style={{ backgroundColor: '#fef3c7', color: '#d97706', borderColor: '#fde68a' }} onClick={() => setShowHistoricalImport(true)}>
                  <Upload size={18} /> Eski soatlarni yuklash
                </button>
                <button className="btn btn-secondary" style={{ backgroundColor: '#e0e7ff', color: '#4f46e5' }} onClick={() => setShowImport(true)}>
                  <Upload size={18} /> Excel yuklash
                </button>
                <button className="btn btn-primary" onClick={() => { setSelectedTeacher(null); setShowAddModal(true); }}>
                  <Plus size={18} /> O'qituvchi qo'shish
                </button>
              </div>
            )}
        </div>
      </div>

      {/* Stats summary */}
      <div className={styles.statsRow}>
        <div className={styles.statCard}>
          <span className={styles.statNum}>{teachers.length}</span>
          <span className={styles.statLabel}>Jami o'qituvchi</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statNum}>
            {teachers.filter(t => {
              const types = (t.education_type || '').split(',').map(s => s.trim());
              return types.includes('otm') || types.includes('ikkalasi');
            }).length}
          </span>
          <span className={styles.statLabel}>OTM</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statNum}>
            {teachers.filter(t => {
              const types = (t.education_type || '').split(',').map(s => s.trim());
              return types.includes('malaka_oshirish') || types.includes('ikkalasi');
            }).length}
          </span>
          <span className={styles.statLabel}>Malaka oshirish</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statNum}>
            {teachers.filter(t => {
              const types = (t.education_type || '').split(',').map(s => s.trim());
              return types.includes('qayta_tayyorlov') || types.includes('ikkalasi');
            }).length}
          </span>
          <span className={styles.statLabel}>Qayta tayyorlov</span>
        </div>
      </div>

      {fetchError && (
        <div style={{ padding: '12px 16px', borderRadius: '8px', background: 'var(--error-light)', color: 'var(--error)', marginBottom: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{fetchError}</span>
          <button type="button" className="btn btn-secondary" onClick={() => fetchData()}>Qayta yuklash</button>
        </div>
      )}

      {/* Teacher Cards */}
      {loading ? (
        <div className={styles.loading}>Yuklanmoqda...</div>
      ) : filtered.length === 0 ? (
        <div className={styles.empty}>
          <p>O'qituvchilar topilmadi</p>
          {canWrite && (
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button className="btn btn-secondary" style={{ backgroundColor: '#e0e7ff', color: '#4f46e5' }} onClick={() => setShowImport(true)}>
                <Upload size={18} /> Excel orqali qo'shish
              </button>
              <button className="btn btn-primary" onClick={() => { setSelectedTeacher(null); setShowAddModal(true); }}>
                <Plus size={18} /> O'qituvchi qo'shish
              </button>
            </div>
          )}
        </div>
      ) : viewMode === 'cards' ? (
        <div className={styles.cardsGrid}>
          {filtered.map(teacher => {
            const isExpanded = expandedId === teacher.id;
            const annualLimit = teacher.annual_limit || teacher.max_hours || DEFAULT_TEACHER_MAX_HOURS;
            const actualTaught = teacher.actual_taught_hours ?? teacher.completed_hours ?? 0;
            const manualPrior = teacher.manual_prior_hours ?? 0;
            const systemTaught = teacher.system_taught_hours ?? 0;
            const remainingLimit = teacher.remaining_limit ?? (annualLimit - actualTaught);
            const overLimit = teacher.over_limit_hours ?? Math.max(0, actualTaught - annualLimit);
            const pct = teacher.completion_percent ?? (
              annualLimit > 0 ? Number(((actualTaught / annualLimit) * 100).toFixed(1)) : 0
            );
            const extraSubjects = teacher.extra_taught_subjects || [];

            return (
              <div key={teacher.id} className={styles.teacherCard}>
                {/* Card Header */}
                <div className={styles.cardHeader}>
                  <div className={styles.cardAvatar}>
                    {teacher.full_name.charAt(0).toUpperCase()}
                  </div>
                  <div className={styles.cardInfo}>
                    <h3 className={styles.cardName}>{teacher.full_name}</h3>
                    <div style={{ display: 'flex', gap: '6px', marginTop: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {(teacher.education_type || 'qayta_tayyorlov').split(',').map(s => s.trim()).flatMap(t => t === 'ikkalasi' ? ['qayta_tayyorlov', 'malaka_oshirish'] : [t]).filter((v, i, a) => a.indexOf(v) === i).map((type, idx) => (
                        <span key={idx} className={`${styles.typeBadge} ${type === 'malaka_oshirish' ? styles.malaka : type === 'otm' ? styles.ikkalasi : styles.qayta}`}>
                          {type === 'malaka_oshirish' ? 'Malaka oshirish' : type === 'otm' ? 'OTM' : 'Qayta tayyorlov'}
                        </span>
                      ))}
                      {teacher.degree && (
                        <span style={{ fontSize: '0.75rem', padding: '2px 6px', borderRadius: '4px', background: 'rgba(255, 255, 255, 0.1)', color: 'var(--text-secondary)', border: '1px solid var(--border)', fontWeight: '500' }}>
                          {teacher.degree}
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    {canWrite && (
                      <button
                        className={styles.editBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTeacher(teacher);
                          setShowAddModal(true);
                        }}
                        title="O'qituvchini tahrirlash"
                      >
                        <Edit size={16} />
                      </button>
                    )}
                    <button
                      className={styles.editBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        setAnalyticsTeacher(teacher);
                        setShowAnalyticsModal(true);
                      }}
                      title="Tahlil (Guruhlar va tranzaksiyalar)"
                      style={{ color: '#3b82f6', marginLeft: '4px' }}
                    >
                      <BarChart2 size={16} />
                    </button>
                    {canWrite && (
                      <button
                        className={styles.editBtn}
                        style={{ color: '#ef4444', marginLeft: '4px' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteTeacher(teacher.id);
                        }}
                        title="O'qituvchini o'chirish"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                    <button
                      className={styles.expandBtn}
                      onClick={() => setExpandedId(isExpanded ? null : teacher.id)}
                    >
                      {isExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </button>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className={styles.progressSection}>
                  <div className={styles.progressInfo}>
                    <span>Amalda o'tilgan: <strong>{actualTaught} soat</strong></span>
                    <span>Yillik limit: <strong>{annualLimit} soat</strong></span>
                  </div>
                  {manualPrior > 0 && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: '4px' }}>
                      Avvalgi qo'lda: {manualPrior} s + Tizimda o'tilgan: {systemTaught} s
                    </div>
                  )}
                  <div className={styles.progressBar}>
                    <div
                      className={styles.progressFill}
                      style={{
                        width: `${Math.min(100, pct)}%`,
                        background: overLimit > 0 ? '#ef4444' : pct >= 90 ? '#ef4444' : pct >= 60 ? '#f59e0b' : '#22c55e'
                      }}
                    />
                  </div>
                  <div className={styles.progressPct}>
                    {pct}% — {overLimit > 0
                      ? `Limitdan oshgan: +${overLimit} soat`
                      : `Qolgan yillik limit: ${remainingLimit} soat`}
                  </div>
                </div>

                {/* Expanded: Subject breakdown */}
                {isExpanded && (
                  <div className={styles.subjectsTable}>
                    {teacher.teacher_subjects.length === 0 && extraSubjects.length === 0 ? (
                      <p className={styles.noSubjects}>Bu o'quv yili uchun fan biriktirilmagan</p>
                    ) : (
                      <table>
                        <thead>
                          <tr>
                            <th>Fan</th>
                            <th>Nazariy (O'tilgan / Reja)</th>
                            <th>Amaliy (O'tilgan / Reja)</th>
                            <th>Jami (O'tilgan / Reja)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {teacher.teacher_subjects.map(ts => (
                            <tr key={ts.id}>
                              <td>{ts.subjects?.name || '—'}</td>
                              <td>{ts.total_theory_completed || 0} / {ts.allocated_theory_hours || 0} soat</td>
                              <td>{ts.total_practice_completed || 0} / {ts.allocated_practice_hours || 0} soat</td>
                              <td>{ts.total_completed || 0} / {(ts.allocated_theory_hours || 0) + (ts.allocated_practice_hours || 0)} soat</td>
                            </tr>
                          ))}
                          {extraSubjects.map((es, idx) => (
                            <tr key={`extra-${es.subjectId || idx}`}>
                              <td>{es.subjectName} <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>(rejasiz)</span></td>
                              <td>{es.theory || 0} / 0 soat</td>
                              <td>{es.practice || 0} / 0 soat</td>
                              <td>{es.hours || 0} / 0 soat</td>
                            </tr>
                          ))}
                          <tr className={styles.totalRow}>
                            <td><strong>Jami</strong></td>
                            <td>
                              <strong>
                                {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.total_theory_completed || 0), 0) + extraSubjects.reduce((s, e) => s + (e.theory || 0), 0)}
                                {' / '}
                                {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.allocated_theory_hours || 0), 0)} soat
                              </strong>
                            </td>
                            <td>
                              <strong>
                                {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.total_practice_completed || 0), 0) + extraSubjects.reduce((s, e) => s + (e.practice || 0), 0)}
                                {' / '}
                                {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.allocated_practice_hours || 0), 0)} soat
                              </strong>
                            </td>
                            <td><strong>{actualTaught} / {annualLimit} soat</strong></td>
                          </tr>
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`card ${styles.tableCard}`}>
          <div className={styles.tableResponsive}>
            <table className={styles.reportTable}>
              <thead>
                <tr>
                  <th>№</th>
                  <th>O'qituvchi (F.I.Sh.)</th>
                  <th>Ta'lim turi</th>
                  <th>Biriktirilgan fanlar</th>
                  <th>Yillik limit</th>
                  <th>Nazariy (O'tilgan/Reja)</th>
                  <th>Amaliy (O'tilgan/Reja)</th>
                  <th>Amalda o'tilgan</th>
                  <th>Qolgan limit</th>
                  <th>Bajarilishi (%)</th>
                  <th>Amal</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((teacher, idx) => {
                  const annualLimit = teacher.annual_limit || teacher.max_hours || DEFAULT_TEACHER_MAX_HOURS;
                  const actualTaught = teacher.actual_taught_hours ?? teacher.completed_hours ?? 0;
                  const remainingLimit = teacher.remaining_limit ?? (annualLimit - actualTaught);
                  const overLimit = teacher.over_limit_hours ?? Math.max(0, actualTaught - annualLimit);
                  const pct = teacher.completion_percent ?? (
                    annualLimit > 0 ? Number(((actualTaught / annualLimit) * 100).toFixed(1)) : 0
                  );
                  const extraSubjects = teacher.extra_taught_subjects || [];

                  return (
                    <tr key={teacher.id}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: '600' }}>
                        {teacher.full_name}
                        {teacher.degree && (
                          <span style={{ fontSize: '0.75rem', padding: '1px 5px', borderRadius: '3px', background: '#f3f4f6', color: '#4b5563', marginLeft: '6px', fontWeight: 'normal', border: '1px solid #e5e7eb' }}>
                            {teacher.degree}
                          </span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                          {(teacher.education_type || 'qayta_tayyorlov').split(',').map(s => s.trim()).flatMap(t => t === 'ikkalasi' ? ['qayta_tayyorlov', 'malaka_oshirish'] : [t]).filter((v, i, a) => a.indexOf(v) === i).map((type, idx) => (
                            <span key={idx} className={`${styles.typeBadge} ${type === 'malaka_oshirish' ? styles.malaka : type === 'otm' ? styles.ikkalasi : styles.qayta}`} style={{ margin: 0 }}>
                              {type === 'malaka_oshirish' ? 'Malaka oshirish' : type === 'otm' ? 'OTM' : 'Qayta tayyorlov'}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td style={{ maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {teacher.teacher_subjects.map(ts => ts.subjects?.name).filter(Boolean).join(', ') || '—'}
                      </td>
                      <td style={{ fontWeight: '500' }}>{annualLimit} soat</td>
                      <td style={{ fontWeight: '600' }}>
                        {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.total_theory_completed || 0), 0) + extraSubjects.reduce((s, e) => s + (e.theory || 0), 0)}
                        {' / '}
                        {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.allocated_theory_hours || 0), 0)} soat
                      </td>
                      <td style={{ fontWeight: '600' }}>
                        {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.total_practice_completed || 0), 0) + extraSubjects.reduce((s, e) => s + (e.practice || 0), 0)}
                        {' / '}
                        {teacher.teacher_subjects.reduce((sum, ts) => sum + (ts.allocated_practice_hours || 0), 0)} soat
                      </td>
                      <td style={{ color: 'var(--primary)', fontWeight: '600' }}>
                        {actualTaught} soat
                      </td>
                      <td style={{ color: overLimit > 0 ? '#ef4444' : remainingLimit > 0 ? '#16a34a' : 'var(--text-muted)', fontWeight: '600' }}>
                        {overLimit > 0 ? `0 (+${overLimit} oshgan)` : `${remainingLimit} soat`}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div className={styles.tableProgressBar}>
                            <div
                              className={styles.tableProgressFill}
                              style={{
                                width: `${Math.min(100, pct)}%`,
                                background: overLimit > 0 ? '#ef4444' : pct >= 90 ? '#ef4444' : pct >= 60 ? '#f59e0b' : '#22c55e',
                                height: '100%',
                                borderRadius: '4px'
                              }}
                            />
                          </div>
                          <span style={{ fontSize: '0.85rem', fontWeight: '600' }}>{pct}%</span>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '4px' }}>
                          {canWrite && (
                            <button
                              className={styles.actionBtn}
                              onClick={() => {
                                setSelectedTeacher(teacher);
                                setShowAddModal(true);
                              }}
                              title="Tahrirlash"
                            >
                              <Edit size={16} />
                            </button>
                          )}
                          <button
                            className={styles.actionBtn}
                            onClick={() => {
                              setAnalyticsTeacher(teacher);
                              setShowAnalyticsModal(true);
                            }}
                            title="Tahlil (Guruhlar kesimida)"
                            style={{ color: '#3b82f6' }}
                          >
                            <BarChart2 size={16} />
                          </button>
                          {canWrite && (
                            <button
                              className={styles.actionBtn}
                              style={{ color: '#ef4444' }}
                              onClick={() => handleDeleteTeacher(teacher.id)}
                              title="O'chirish"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <TeacherImportModal
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        academicYear={academicYear}
        onSuccess={() => fetchData(true)}
      />

      <ExcelHistoricalImport
        isOpen={showHistoricalImport}
        onClose={() => setShowHistoricalImport(false)}
        academicYear={academicYear}
        onSuccess={() => fetchData(true)}
      />

      <TeacherModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        teacher={selectedTeacher}
        academicYear={academicYear}
        onSuccess={() => fetchData(true)}
      />

      <TeacherAnalyticsModal
        isOpen={showAnalyticsModal}
        onClose={() => setShowAnalyticsModal(false)}
        teacher={analyticsTeacher}
        academicYear={academicYear}
      />
    </div>
  );
}
