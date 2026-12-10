'use client';
import { useState, useEffect, use } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import {
  ArrowLeft,
  BadgeCheck,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  FlaskConical,
  Hourglass,
  Layers,
  MoreVertical,
  Percent,
  Phone,
  Play,
  Send,
  Target,
  User,
  XCircle,
  Ban,
} from 'lucide-react';
import {
  DEFAULT_TEACHER_MAX_HOURS,
  formatDateUz,
  getCurrentAcademicYear,
  TASHKENT_TZ,
} from '@/lib/academicHours';
import styles from './page.module.css';

const EVENT_TYPE_BADGES = {
  deduct: { label: "O'tkazildi", color: '#16a34a', bg: 'rgba(22, 163, 74, 0.12)' },
  adjust: { label: 'Qayta hisoblandi', color: '#2563eb', bg: 'rgba(37, 99, 235, 0.12)' },
  reverse: { label: 'Qaytarildi', color: '#dc2626', bg: 'rgba(220, 38, 38, 0.12)' },
  manual_base: { label: 'Avvalgi soat', color: '#d97706', bg: 'rgba(217, 119, 6, 0.12)' },
};

const EDU_LABELS = {
  otm: 'OTM',
  malaka_oshirish: 'Malaka oshirish',
  qayta_tayyorlov: 'Qayta tayyorlov',
  ikkalasi: 'Malaka oshirish, Qayta tayyorlov',
};

const UZ_MONTHS = [
  'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun',
  'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr',
];
const UZ_WEEKDAYS = [
  'Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba',
];

function formatTodayUzDisplay() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TASHKENT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  const weekday = UZ_WEEKDAYS[new Date(Date.UTC(y, m, d)).getUTCDay()] || '';
  return `${d}-${UZ_MONTHS[m] || ''}, ${weekday}`;
}

const STATUS_CARDS = [
  { code: 'scheduled', title: 'Rejalashtirilgan', desc: 'Jadvalda bor', color: '#2563eb', bg: 'rgba(37, 99, 235, 0.08)', Icon: Calendar },
  { code: 'in_progress', title: 'Jarayonda', desc: "Hozir o'tilmoqda", color: '#d97706', bg: 'rgba(217, 119, 6, 0.08)', Icon: Play },
  { code: 'completed', title: "O'tkazildi", desc: 'Soat hisobga olindi', color: '#16a34a', bg: 'rgba(22, 163, 74, 0.08)', Icon: CheckCircle2 },
  { code: 'cancelled', title: 'Bekor qilindi', desc: 'Soat hisoblanmaydi', color: '#dc2626', bg: 'rgba(220, 38, 38, 0.08)', Icon: Ban },
  { code: 'not_held', title: "O'tkazilmadi", desc: 'Soat hisoblanmaydi', color: 'var(--text-secondary)', bg: 'var(--bg-secondary)', Icon: XCircle },
];

export default function TeacherKartochkaPage({ params }) {
  const resolvedParams = use(params);
  const teacherId = resolvedParams?.id;

  const [academicYear, setAcademicYear] = useState(() => getCurrentAcademicYear());
  const [activeTab, setActiveTab] = useState('overview'); // overview | subjects | transactions
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [teacher, setTeacher] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [openMenuLessonId, setOpenMenuLessonId] = useState(null);
  const [updatingLessonId, setUpdatingLessonId] = useState(null);
  const [selectedStatusFilter, setSelectedStatusFilter] = useState(null);
  const [userRole, setUserRole] = useState(null);

  useEffect(() => {
    if (teacherId) fetchDetails();
  }, [teacherId, academicYear]);

  async function fetchDetails(silent = false) {
    try {
      if (!silent) setLoading(true);
      setError('');
      const [{ data: { user } }, { data: { session } }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.auth.getSession(),
      ]);

      if (user) {
        const { data: ud } = await supabase.from('users').select('role').eq('id', user.id).single();
        if (ud) setUserRole(ud.role);
      }

      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(
        `/api/teachers/workload?academicYear=${encodeURIComponent(academicYear)}&teacherId=${encodeURIComponent(teacherId)}&includeDetails=true`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }
      );

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "O'qituvchi kartochkasini yuklashda xatolik");

      setTeacher(json.teachers?.[0] || null);
      setTransactions(json.transactions || []);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  }

  async function handleStatusChange(lessonId, status) {
    try {
      setUpdatingLessonId(lessonId);
      setOpenMenuLessonId(null);
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(`/api/lessons/${encodeURIComponent(lessonId)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Holatni o'zgartirishda xatolik");
      await fetchDetails(true);
    } catch (err) {
      alert('Xatolik: ' + err.message);
    } finally {
      setUpdatingLessonId(null);
    }
  }

  if (loading) {
    return <div className={styles.emptyBox}>Yuklanmoqda...</div>;
  }

  if (error || !teacher) {
    return (
      <div className={styles.container}>
        <div className={styles.topBar}>
          <Link href="/teachers" className={styles.backLink}>
            <ArrowLeft size={17} /> O&apos;qituvchilar ro&apos;yxatiga qaytish
          </Link>
        </div>
        <div className={styles.panelCard}>
          <p className={styles.emptyBox}>{error || "O'qituvchi topilmadi"}</p>
        </div>
      </div>
    );
  }

  const annualLimit = teacher.annual_limit || DEFAULT_TEACHER_MAX_HOURS;
  const actualTaught = teacher.actual_taught_hours ?? 0;
  const remainingLimit = teacher.remaining_limit ?? (annualLimit - actualTaught);
  const overLimit = teacher.over_limit_hours ?? Math.max(0, actualTaught - annualLimit);
  const pct = teacher.completion_percent ?? (
    annualLimit > 0 ? Number(((actualTaught / annualLimit) * 100).toFixed(1)) : 0
  );
  const todayLessons = teacher.todayLessons || [];
  const allLessons = teacher.allLessons || [];
  const monthlyHours = teacher.monthlyHours || [];
  const typeBreakdown = teacher.typeBreakdown || { theory: 0, practice: 0, field: 0 };
  const subjectBreakdown = teacher.subjectBreakdown || [];

  const statusCounts = allLessons.reduce((acc, l) => {
    const code = l.display_status?.code || l.status || 'scheduled';
    acc[code] = (acc[code] || 0) + 1;
    return acc;
  }, {});

  const filteredStatusLessons = selectedStatusFilter
    ? allLessons.filter((l) => (l.display_status?.code || l.status || 'scheduled') === selectedStatusFilter)
    : [];

  const todayParas = todayLessons.reduce((sum, l) => sum + (l.para_count || 1), 0);
  const todayPlannedHours = todayParas * 2;
  const maxMonthHours = Math.max(12, ...monthlyHours.map((m) => m.hours || 0));
  const currentMonthStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: TASHKENT_TZ,
    month: '2-digit',
  }).format(new Date());

  const todayDisplayDate = formatTodayUzDisplay();

  const canChangeStatus = ['sysadmin', 'admin', 'academic', 'nazoratchi'].includes(userRole);

  // Donut SVG math
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const clampedPct = Math.min(100, Math.max(0, pct));
  const dashOffset = circumference - (clampedPct / 100) * circumference;

  const eduText = (teacher.education_type || 'qayta_tayyorlov')
    .split(',')
    .map((s) => EDU_LABELS[s.trim()] || s.trim())
    .join(', ');

  return (
    <div className={styles.container}>
      {/* Top Bar */}
      <div className={styles.topBar}>
        <Link href="/teachers" className={styles.backLink}>
          <ArrowLeft size={17} /> O&apos;qituvchilar
        </Link>
        <div className={styles.topControls}>
          <select
            className="input"
            style={{ width: 'auto', minWidth: '140px' }}
            value={academicYear}
            onChange={(e) => setAcademicYear(e.target.value)}
          >
            <option value="2024-2025">2024-2025</option>
            <option value="2025-2026">2025-2026</option>
            <option value="2026-2027">2026-2027</option>
            <option value="2027-2028">2027-2028</option>
          </select>
        </div>
      </div>

      {/* Hero Profile Banner */}
      <div className={styles.heroCard}>
        <div className={styles.heroLeft}>
          <div className={styles.heroAvatarWrap}>
            <div className={styles.heroAvatar}>
              {teacher.full_name?.charAt(0).toUpperCase()}
            </div>
            <span className={styles.onlineDot} title="Faol" />
          </div>
          <div className={styles.heroInfo}>
            <div className={styles.heroNameRow}>
              <h1 className={styles.heroName}>{teacher.full_name}</h1>
              <BadgeCheck size={20} className={styles.verifiedIcon} />
            </div>
            <div className={styles.heroMeta}>
              <span className={styles.heroMetaItem}>
                <User size={15} /> {teacher.degree || "Professor-o'qituvchi"}
              </span>
              <span className={styles.heroMetaItem}>
                <BookOpen size={15} /> {eduText}
              </span>
              {teacher.phone && (
                <span className={styles.heroMetaItem}>
                  <Phone size={15} /> {teacher.phone}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className={styles.heroRightBox}>
          <div className={styles.heroRightRow}>
            <span>O&apos;quv yili:</span>
            <strong>{academicYear}</strong>
          </div>
          <div className={styles.heroRightRow}>
            <span>Yillik limit:</span>
            <strong>{annualLimit} soat</strong>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className={styles.tabsBar}>
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'overview' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          Umumiy
        </button>
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'subjects' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('subjects')}
        >
          Fanlar kesimi ({subjectBreakdown.length})
        </button>
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'transactions' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('transactions')}
        >
          Tranzaksiyalar ({transactions.length})
        </button>
      </div>

      {/* 4 KPI Cards */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb' }}>
            <Target size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>Yillik limit</div>
            <div className={styles.kpiValue}>{annualLimit} soat</div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(22, 163, 74, 0.12)', color: '#16a34a' }}>
            <BookOpen size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>Amalda o&apos;tilgan</div>
            <div className={styles.kpiValue}>{actualTaught} soat</div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(217, 119, 6, 0.12)', color: '#d97706' }}>
            <Hourglass size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>{overLimit > 0 ? 'Limitdan oshgan' : 'Qolgan limit'}</div>
            <div className={styles.kpiValue} style={{ color: overLimit > 0 ? 'var(--error)' : undefined }}>
              {overLimit > 0 ? `+${overLimit} soat` : `${remainingLimit} soat`}
            </div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(124, 58, 237, 0.12)', color: '#7c3aed' }}>
            <Percent size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>Bajarilish darajasi</div>
            <div className={styles.kpiValue}>{pct}%</div>
          </div>
        </div>
      </div>

      {activeTab === 'overview' && (
        <div className={styles.mainGrid}>
          {/* Left Column */}
          <div className={styles.leftCol}>
            {/* Today's Lessons */}
            <div className={styles.panelCard}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>
                  <Calendar size={18} style={{ color: 'var(--primary)' }} />
                  Bugungi darslar — {todayDisplayDate}
                </h2>
                <span className={styles.pillChip}>
                  Jami: {todayParas} para ({todayPlannedHours} soat)
                </span>
              </div>

              {todayLessons.length === 0 ? (
                <div className={styles.emptyBox}>Bugun uchun dars rejalashtirilmagan</div>
              ) : (
                <div className={styles.timeline}>
                  {todayLessons.map((l, idx) => {
                    const ds = l.display_status || { label: 'Rejalashtirilgan', color: '#64748b', bg: 'rgba(100,116,139,0.14)' };
                    const typeLabel = l.lesson_type === 'theory' ? 'Nazariy' : l.lesson_type === 'field' ? "Ko'chma" : 'Amaliy';
                    return (
                      <div key={l.id} className={styles.lessonRow}>
                        <span className={styles.timelineDot} style={{ background: ds.color }} />
                        <span className={styles.lessonTime}>
                          {String(l.start_time || '').slice(0, 5)} – {String(l.end_time || '').slice(0, 5)}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div className={styles.lessonTitle}>
                            {idx + 1}-dars ({typeLabel}) • {l.subject_name}
                          </div>
                          <div className={styles.lessonSub}>
                            {l.group_name} · {l.title}
                          </div>
                        </div>
                        <span className={styles.statusPill} style={{ color: ds.color, background: ds.bg }}>
                          {ds.label}
                        </span>
                        <span className={styles.hoursTag}>
                          {l.deducted_hours > 0 ? `-${l.deducted_hours} soat` : '0 soat'}
                        </span>
                        {canChangeStatus && (
                          <div className={styles.statusMenuWrap}>
                            <button
                              type="button"
                              className={styles.iconActionBtn}
                              disabled={updatingLessonId === l.id}
                              onClick={() => setOpenMenuLessonId(openMenuLessonId === l.id ? null : l.id)}
                              title="Dars holatini o'zgartirish"
                            >
                              <MoreVertical size={15} />
                            </button>
                            {openMenuLessonId === l.id && (
                              <div className={styles.statusDropdown}>
                                <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'completed')}>
                                  ✅ O&apos;tkazildi
                                </button>
                                <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'cancelled')}>
                                  🚫 Bekor qilindi
                                </button>
                                <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'not_held')}>
                                  ❌ O&apos;tkazilmadi
                                </button>
                                <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'scheduled')}>
                                  🔄 Qayta tiklash
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 5 Status Filter Cards */}
            <div className={styles.panelCard}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>
                  <Clock size={18} style={{ color: 'var(--primary)' }} />
                  Dars holatlari
                </h2>
                {selectedStatusFilter && (
                  <button
                    type="button"
                    className={styles.panelLinkBtn}
                    onClick={() => setSelectedStatusFilter(null)}
                  >
                    Filtrni yopish
                  </button>
                )}
              </div>
              <div className={styles.legendGrid}>
                {STATUS_CARDS.map(({ code, title, desc, color, bg, Icon }) => {
                  const isSelected = selectedStatusFilter === code;
                  const count = statusCounts[code] || 0;
                  return (
                    <button
                      key={code}
                      type="button"
                      className={`${styles.legendItem} ${isSelected ? styles.legendItemActive : ''}`}
                      style={{ background: bg }}
                      onClick={() => setSelectedStatusFilter(isSelected ? null : code)}
                    >
                      <Icon size={18} style={{ color }} />
                      <div className={styles.legendTitle} style={{ color }}>{title}</div>
                      <div className={styles.legendDesc}>{desc}</div>
                      <span className={styles.legendCount}>{count} ta</span>
                    </button>
                  );
                })}
              </div>

              {selectedStatusFilter && (
                <div className={styles.filteredLessonsWrap}>
                  <div className={styles.filteredHeader}>
                    <span>
                      {STATUS_CARDS.find((s) => s.code === selectedStatusFilter)?.title} darslar ({filteredStatusLessons.length} ta)
                    </span>
                  </div>
                  {filteredStatusLessons.length === 0 ? (
                    <div className={styles.emptyBox}>Ushbu holatda darslar topilmadi</div>
                  ) : (
                    filteredStatusLessons.slice(0, 20).map((l) => {
                      const ds = l.display_status || { label: 'Rejalashtirilgan', color: '#64748b', bg: 'rgba(100,116,139,0.14)' };
                      const typeLabel = l.lesson_type === 'theory' ? 'Nazariy' : l.lesson_type === 'field' ? "Ko'chma" : 'Amaliy';
                      const menuKey = `filter-${l.id}`;
                      return (
                        <div key={l.id} className={styles.lessonRow}>
                          <span className={styles.timelineDot} style={{ background: ds.color }} />
                          <span className={styles.lessonTime}>
                            {formatDateUz(l.lesson_date)}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div className={styles.lessonTitle}>
                              {String(l.start_time || '').slice(0, 5)}–{String(l.end_time || '').slice(0, 5)} ({typeLabel}) • {l.subject_name}
                            </div>
                            <div className={styles.lessonSub}>
                              {l.group_name} · {l.title}
                            </div>
                          </div>
                          <span className={styles.statusPill} style={{ color: ds.color, background: ds.bg }}>
                            {ds.label}
                          </span>
                          <span className={styles.hoursTag}>
                            {l.deducted_hours > 0 ? `-${l.deducted_hours} soat` : '0 soat'}
                          </span>
                          {canChangeStatus && (
                            <div className={styles.statusMenuWrap}>
                              <button
                                type="button"
                                className={styles.iconActionBtn}
                                disabled={updatingLessonId === l.id}
                                onClick={() => setOpenMenuLessonId(openMenuLessonId === menuKey ? null : menuKey)}
                                title="Dars holatini o'zgartirish"
                              >
                                <MoreVertical size={15} />
                              </button>
                              {openMenuLessonId === menuKey && (
                                <div className={styles.statusDropdown}>
                                  <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'completed')}>
                                    ✅ O&apos;tkazildi
                                  </button>
                                  <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'cancelled')}>
                                    🚫 Bekor qilindi
                                  </button>
                                  <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'not_held')}>
                                    ❌ O&apos;tkazilmadi
                                  </button>
                                  <button type="button" className={styles.dropdownItem} onClick={() => handleStatusChange(l.id, 'scheduled')}>
                                    🔄 Qayta tiklash
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Yuklama Hisoboti */}
            <div className={styles.panelCard}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>
                  <Layers size={18} style={{ color: 'var(--primary)' }} />
                  Yuklama hisoboti
                </h2>
                <button type="button" className={styles.panelLinkBtn} onClick={() => setActiveTab('subjects')}>
                  Batafsil fanlar →
                </button>
              </div>
              <div className={styles.progressWrap}>
                <div className={styles.progressTrack}>
                  <div
                    className={styles.progressBarFill}
                    style={{
                      width: `${clampedPct}%`,
                      background: overLimit > 0 ? 'var(--error)' : 'var(--success)',
                    }}
                  />
                </div>
                <span className={styles.progressFraction}>{actualTaught} / {annualLimit} soat</span>
              </div>
              <div className={styles.miniStatsGrid}>
                <div className={styles.miniStatBox}>
                  <Clock size={18} style={{ color: '#2563eb' }} />
                  <div>
                    <div className={styles.miniStatLabel}>Jami o&apos;tilgan</div>
                    <div className={styles.miniStatVal}>{actualTaught} soat</div>
                  </div>
                </div>
                <div className={styles.miniStatBox}>
                  <BookOpen size={18} style={{ color: '#4f46e5' }} />
                  <div>
                    <div className={styles.miniStatLabel}>Nazariy</div>
                    <div className={styles.miniStatVal}>{typeBreakdown.theory} soat</div>
                  </div>
                </div>
                <div className={styles.miniStatBox}>
                  <FlaskConical size={18} style={{ color: '#16a34a' }} />
                  <div>
                    <div className={styles.miniStatLabel}>Amaliy</div>
                    <div className={styles.miniStatVal}>{typeBreakdown.practice} soat</div>
                  </div>
                </div>
                <div className={styles.miniStatBox}>
                  <Send size={18} style={{ color: '#7c3aed' }} />
                  <div>
                    <div className={styles.miniStatLabel}>Ko&apos;chma</div>
                    <div className={styles.miniStatVal}>{typeBreakdown.field} soat</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column */}
          <div className={styles.rightCol}>
            {/* Donut Chart Card */}
            <div className={styles.panelCard}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Yillik yuklama holati</h2>
                <button type="button" className={styles.panelLinkBtn} onClick={() => setActiveTab('subjects')}>
                  Batafsil tahlil
                </button>
              </div>
              <div className={styles.donutSection}>
                <div className={styles.donutWrap}>
                  <svg width="112" height="112" viewBox="0 0 112 112">
                    <circle
                      cx="56"
                      cy="56"
                      r={radius}
                      fill="none"
                      stroke="var(--bg-secondary)"
                      strokeWidth="12"
                    />
                    <circle
                      cx="56"
                      cy="56"
                      r={radius}
                      fill="none"
                      stroke={overLimit > 0 ? 'var(--error)' : 'var(--success)'}
                      strokeWidth="12"
                      strokeDasharray={circumference}
                      strokeDashoffset={dashOffset}
                      strokeLinecap="round"
                      transform="rotate(-90 56 56)"
                    />
                  </svg>
                  <div className={styles.donutCenter}>
                    <span className={styles.donutPct}>{pct}%</span>
                    <span className={styles.donutSub}>Bajarilgan</span>
                  </div>
                </div>
                <div className={styles.donutLegend}>
                  <div className={styles.donutLegendRow}>
                    <span className={styles.donutLegendLabel}>
                      <span className={styles.dot} style={{ background: 'var(--success)' }} />
                      Amalda o&apos;tilgan
                    </span>
                    <strong>{actualTaught} soat</strong>
                  </div>
                  <div className={styles.donutLegendRow}>
                    <span className={styles.donutLegendLabel}>
                      <span className={styles.dot} style={{ background: 'var(--text-muted)' }} />
                      Qolgan limit
                    </span>
                    <strong>{overLimit > 0 ? 0 : remainingLimit} soat</strong>
                  </div>
                  <div className={styles.donutLegendRow}>
                    <span className={styles.donutLegendLabel}>
                      <span className={styles.dot} style={{ background: 'var(--primary)' }} />
                      Yillik limit
                    </span>
                    <strong>{annualLimit} soat</strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Monthly Bar Chart */}
            <div className={styles.panelCard}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Oylar kesimida yuklama</h2>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>akademik soat</span>
              </div>
              <div className={styles.barsChart}>
                {monthlyHours.map((m) => {
                  const hPct = Math.round(((m.hours || 0) / maxMonthHours) * 100);
                  const isCurrent = m.month === currentMonthStr;
                  return (
                    <div key={m.month} className={styles.barCol}>
                      <span className={styles.barVal}>{m.hours > 0 ? m.hours : '-'}</span>
                      <div className={styles.barTrack}>
                        <div
                          className={styles.barFill}
                          style={{
                            height: m.hours > 0 ? `${Math.max(10, hPct)}%` : '4px',
                            background: m.hours === 0
                              ? 'var(--bg-secondary)'
                              : isCurrent
                                ? 'var(--success)'
                                : '#cbd5e1',
                          }}
                        />
                      </div>
                      <span className={styles.barLabel}>{m.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Recent Transactions */}
            <div className={styles.panelCard}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Yuklama tranzaksiyalari</h2>
                <button type="button" className={styles.panelLinkBtn} onClick={() => setActiveTab('transactions')}>
                  Barchasini ko&apos;rish →
                </button>
              </div>
              {transactions.length === 0 ? (
                <div className={styles.emptyBox}>Tranzaksiyalar hali qayd etilmagan</div>
              ) : (
                <table className={styles.txTable}>
                  <thead>
                    <tr>
                      <th>Sana</th>
                      <th>Tavsif</th>
                      <th>O&apos;zgarish</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.slice(0, 5).map((tx) => {
                      const badge = EVENT_TYPE_BADGES[tx.event_type] || EVENT_TYPE_BADGES.adjust;
                      const dStr = tx.lessons?.lesson_date
                        ? formatDateUz(tx.lessons.lesson_date)
                        : formatDateUz(tx.created_at);
                      return (
                        <tr key={tx.id}>
                          <td style={{ whiteSpace: 'nowrap' }}>{dStr}</td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{tx.subjects?.name || 'Dars'}</div>
                            <span className={styles.statusPill} style={{ color: badge.color, background: badge.bg, padding: '1px 7px', fontSize: '0.7rem' }}>
                              {badge.label}
                            </span>
                          </td>
                          <td style={{ fontWeight: 700, color: tx.hours_delta > 0 ? 'var(--success)' : 'var(--error)', whiteSpace: 'nowrap' }}>
                            {tx.hours_delta > 0 ? `+${tx.hours_delta}` : tx.hours_delta} soat
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'subjects' && (
        <div className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Fanlar va guruhlar kesimida tahlil</h2>
          </div>
          {subjectBreakdown.length === 0 ? (
            <div className={styles.emptyBox}>Ushbu o&apos;quv yili uchun fanlar topilmadi</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {subjectBreakdown.map((sub) => (
                <div key={sub.subjectId} style={{ padding: '14px', borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--bg-secondary)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                    <strong style={{ fontSize: '0.96rem', color: 'var(--text-primary)' }}>{sub.subjectName}</strong>
                    <span className={styles.pillChip}>
                      O&apos;tilgan: {sub.totalTaught} soat {sub.limits?.total > 0 ? `/ Reja: ${sub.limits.total} soat` : ''}
                    </span>
                  </div>
                  {Object.keys(sub.educationTypes || {}).length === 0 ? (
                    <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>Hali dars o&apos;tilmagan</div>
                  ) : (
                    Object.entries(sub.educationTypes).map(([edName, edObj]) => (
                      <div key={edName} style={{ marginTop: '8px', padding: '10px 12px', borderRadius: '8px', background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                        <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px', color: 'var(--text-primary)' }}>
                          {edName} — {edObj.totalHours} soat
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                          {Object.values(edObj.groups || {}).map((g) => (
                            <span key={g.groupId} style={{ fontSize: '0.8rem', padding: '4px 10px', borderRadius: '999px', background: 'var(--bg-secondary)', border: '1px solid var(--border)' }}>
                              {g.groupName}: <strong>{g.hours} soat</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'transactions' && (
        <div className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Barcha yuklama tranzaksiyalari</h2>
          </div>
          {transactions.length === 0 ? (
            <div className={styles.emptyBox}>Tranzaksiyalar hali qayd etilmagan</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className={styles.txTable}>
                <thead>
                  <tr>
                    <th>Sana</th>
                    <th>Fan</th>
                    <th>Status</th>
                    <th>Izoh</th>
                    <th>O&apos;zgarish</th>
                    <th>Dars balansi</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => {
                    const badge = EVENT_TYPE_BADGES[tx.event_type] || EVENT_TYPE_BADGES.adjust;
                    return (
                      <tr key={tx.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {tx.lessons?.lesson_date ? formatDateUz(tx.lessons.lesson_date) : formatDateUz(tx.created_at)}
                        </td>
                        <td style={{ fontWeight: 600 }}>{tx.subjects?.name || '-'}</td>
                        <td>
                          <span className={styles.statusPill} style={{ color: badge.color, background: badge.bg }}>
                            {badge.label}
                          </span>
                        </td>
                        <td style={{ color: 'var(--text-secondary)' }}>{tx.reason || '-'}</td>
                        <td style={{ fontWeight: 700, color: tx.hours_delta > 0 ? 'var(--success)' : 'var(--error)' }}>
                          {tx.hours_delta > 0 ? `+${tx.hours_delta}` : tx.hours_delta} soat
                        </td>
                        <td>{tx.total_hours_after ?? '-'} soat</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
