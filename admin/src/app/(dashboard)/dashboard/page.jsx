'use client';
import { useState, useEffect } from 'react';
import { Users, GraduationCap, BookOpen, CalendarClock, TrendingUp, UserMinus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getTashkentTodayStr, getIsoDayOfWeek } from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';
import Link from 'next/link';
import styles from './page.module.css';

const ISO_DAYS = {
  1: 'Dush',
  2: 'Sesh',
  3: 'Chor',
  4: 'Pay',
  5: 'Jum',
  6: 'Shan',
  7: 'Yak',
};

export default function Dashboard() {
  const [stats, setStats] = useState({
    students: 0,
    teachers: 0,
    groups: 0,
    lessonsToday: 0,
    attendanceRate: 0,
    absentToday: 0
  });
  const [weekData, setWeekData] = useState([]);
  const [activities, setActivities] = useState([]);
  const [recentLessons, setRecentLessons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');

  // Tashkent bo'yicha bugungi sana (render da ham kelgusi darslar "Bugun" belgisi uchun)
  const today = getTashkentTodayStr();

  useEffect(() => {
    async function fetchStats() {
      setFetchError('');
      try {
        const currentToday = getTashkentTodayStr();
        const [ty, tm, td] = currentToday.split('-').map(Number);
        const firstDayOfMonth = `${currentToday.slice(0, 7)}-01`;
        const lastDayOfMonth = `${currentToday.slice(0, 7)}-${String(new Date(ty, tm, 0).getDate()).padStart(2, '0')}`;
        const thirtyDaysAgoUtc = new Date(Date.UTC(ty, tm - 1, td - 29));
        const startDateStr = thirtyDaysAgoUtc.toISOString().slice(0, 10);

        const [
          { count: studentCount, error: stErr },
          { count: teacherCount, error: tErr },
          { count: groupCount, error: gErr },
          { count: lessonsCount, error: lErr },
        ] = await Promise.all([
          supabase.from('students').select('*', { count: 'exact', head: true }).eq('status', 'active'),
          supabase.from('teachers').select('*', { count: 'exact', head: true }),
          supabase.from('groups').select('*', { count: 'exact', head: true }).neq('status', 'archived'),
          supabase
            .from('lessons')
            .select('*', { count: 'exact', head: true })
            .gte('lesson_date', firstDayOfMonth)
            .lte('lesson_date', lastDayOfMonth),
        ]);

        if (stErr || tErr || gErr || lErr) {
          throw stErr || tErr || gErr || lErr;
        }

        // Fetch attendance for this month with full pagination
        const attendanceData = await fetchAllRows(() =>
          supabase
            .from('attendance')
            .select('status, lessons!inner(lesson_date)')
            .gte('lessons.lesson_date', firstDayOfMonth)
            .lte('lessons.lesson_date', lastDayOfMonth)
            .order('id', { ascending: true })
        );

        let absent = 0;
        let present = 0;
        let late = 0;
        if (attendanceData) {
          attendanceData.forEach(record => {
            if (record.status === 'absent' || record.status === 'excused' || record.status === 'unexcused') absent++;
            else if (record.status === 'present') present++;
            else if (record.status === 'late') late++;
          });
        }
        
        const totalAttendance = present + absent + late;
        const rate = totalAttendance > 0 ? ((present + late) / totalAttendance * 100).toFixed(1) : 0;

        setStats({
          students: studentCount || 0,
          teachers: teacherCount || 0,
          groups: groupCount || 0,
          lessonsToday: lessonsCount || 0,
          attendanceRate: rate,
          absentToday: absent
        });

        // 1. Top 5 faol tinglovchilar (TG rasm va davomat bilan)
        const { data: topStudentsData, error: topErr } = await supabase
          .from('users')
          .select('id, full_name, telegram_id, students!inner(id, status)')
          .eq('role', 'student')
          .eq('students.status', 'active')
          .limit(5);
        if (topErr) throw topErr;

        let topStudents = [];
        if (topStudentsData && topStudentsData.length > 0) {
          const results = await Promise.all(
            topStudentsData.map(async (s) => {
              const studentRecordId = s.students?.[0]?.id;
              if (!studentRecordId) return null;

              const [
                { count: presentCount, error: pErr },
                { count: totalCount, error: totErr },
              ] = await Promise.all([
                supabase
                  .from('attendance')
                  .select('*', { count: 'exact', head: true })
                  .eq('student_id', studentRecordId)
                  .in('status', ['present', 'late']),
                supabase
                  .from('attendance')
                  .select('*', { count: 'exact', head: true })
                  .eq('student_id', studentRecordId),
              ]);
              if (pErr || totErr) throw pErr || totErr;

              const progress = totalCount > 0 ? Math.round((presentCount / totalCount) * 100) : 0;
              return {
                id: s.id,
                name: s.full_name,
                tg_id: s.telegram_id,
                progress,
                status: progress >= 80 ? 'Yaxshi' : progress >= 60 ? "O'rtacha" : 'Xavfli',
                statusColor: progress >= 80 ? 'var(--success)' : progress >= 60 ? 'var(--warning)' : 'var(--error)'
              };
            })
          );
          topStudents = results.filter(Boolean);
        }
        setActivities(topStudents.sort((a, b) => b.progress - a.progress));

        // 2. Upcoming lessons - kelgusi darslar (bugun va undan keyin)
        const { data: upcomingLessonsData, error: upErr } = await supabase
          .from('lessons')
          .select('id, title, lesson_date, start_time, end_time, lesson_type, groups(name)')
          .gte('lesson_date', currentToday)
          .order('lesson_date', { ascending: true })
          .order('start_time', { ascending: true })
          .limit(5);
        if (upErr) throw upErr;
          
        setRecentLessons(upcomingLessonsData || []);

        // CHARTS DATA CALCULATION (last 30 days in Tashkent timezone)
        const chartData = await fetchAllRows(() =>
          supabase
            .from('attendance')
            .select('status, lessons!inner(lesson_date)')
            .gte('lessons.lesson_date', startDateStr)
            .lte('lessons.lesson_date', currentToday)
            .order('id', { ascending: true })
        );

        if (chartData && chartData.length > 0) {
          const dateMap = {};
          chartData.forEach(row => {
            const date = row.lessons?.lesson_date;
            if (!date) return;
            if (!dateMap[date]) dateMap[date] = { total: 0, present: 0 };
            dateMap[date].total += 1;
            if (row.status === 'present' || row.status === 'late') {
              dateMap[date].present += 1;
            }
          });

          const sortedDates = Object.keys(dateMap).sort();
          const last7Dates = sortedDates.slice(-7);
          const weekChart = last7Dates.map(date => {
            const isoDay = getIsoDayOfWeek(date);
            const name = ISO_DAYS[isoDay] || '-';
            const stat = dateMap[date];
            const foiz = stat.total > 0 ? Math.round((stat.present / stat.total) * 100) : 0;
            return { name, foiz };
          });
          
          while (weekChart.length < 7) {
            weekChart.unshift({ name: '-', foiz: 0 });
          }
          setWeekData(weekChart);
        } else {
          setWeekData(Array.from({ length: 7 }, () => ({ name: '-', foiz: 0 })));
        }

      } catch (error) {
        console.error('Error fetching stats:', error);
        setFetchError("Statistika ma'lumotlarini yuklashda xatolik yuz berdi.");
      } finally {
        setLoading(false);
      }
    }

    fetchStats();
  }, []);

  return (
    <div className={styles.container}>
      {fetchError && (
        <div style={{ marginBottom: 16, padding: '12px 16px', borderRadius: '8px', background: 'var(--error-light)', color: 'var(--error)', fontWeight: 500 }}>
          {fetchError}
        </div>
      )}

      {/* STATS CARDS */}
      <div className={styles.statsGrid}>
        <div className={`card ${styles.statCard}`}>
          <div className={styles.statIconWrapper} style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
            <GraduationCap size={24} />
          </div>
          <div className={styles.statInfo}>
            <p className={styles.statTitle}>Jami Tinglovchilar</p>
            <h3 className={styles.statValue}>{loading ? '...' : stats.students}</h3>
            <span className={styles.statTrend} data-trend="neutral">Faol tinglovchilar</span>
          </div>
        </div>

        <div className={`card ${styles.statCard}`}>
          <div className={styles.statIconWrapper} style={{ background: 'var(--secondary-light)', color: 'var(--secondary)' }}>
            <Users size={24} />
          </div>
          <div className={styles.statInfo}>
            <p className={styles.statTitle}>Jami O'qituvchilar</p>
            <h3 className={styles.statValue}>{loading ? '...' : stats.teachers}</h3>
            <span className={styles.statTrend} data-trend="neutral">Faol o'qituvchilar</span>
          </div>
        </div>

        <div className={`card ${styles.statCard}`}>
          <div className={styles.statIconWrapper} style={{ background: 'var(--warning-light)', color: 'var(--warning)' }}>
            <BookOpen size={24} />
          </div>
          <div className={styles.statInfo}>
            <p className={styles.statTitle}>Jami Guruhlar</p>
            <h3 className={styles.statValue}>{loading ? '...' : stats.groups}</h3>
            <span className={styles.statTrend} data-trend="neutral">Faol guruhlar</span>
          </div>
        </div>

        <div className={`card ${styles.statCard}`}>
          <div className={styles.statIconWrapper} style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
            <CalendarClock size={24} />
          </div>
          <div className={styles.statInfo}>
            <p className={styles.statTitle}>Oylik Darslar</p>
            <h3 className={styles.statValue}>{loading ? '...' : stats.lessonsToday}</h3>
            <span className={styles.statTrend} data-trend="neutral">Shu oyda</span>
          </div>
        </div>

        <div className={`card ${styles.statCard}`}>
          <div className={styles.statIconWrapper} style={{ background: 'var(--success-light)', color: 'var(--success)' }}>
            <TrendingUp size={24} />
          </div>
          <div className={styles.statInfo}>
            <p className={styles.statTitle}>Davomat Foizi</p>
            <h3 className={styles.statValue}>{loading ? '...' : `${stats.attendanceRate}%`}</h3>
            <span className={styles.statTrend} data-trend="neutral">Shu oy ko'rsatkichi</span>
          </div>
        </div>

        <div className={`card ${styles.statCard}`}>
          <div className={styles.statIconWrapper} style={{ background: 'var(--error-light)', color: 'var(--error)' }}>
            <UserMinus size={24} />
          </div>
          <div className={styles.statInfo}>
            <p className={styles.statTitle}>Kelmaganlar</p>
            <h3 className={styles.statValue}>{loading ? '...' : stats.absentToday}</h3>
            <span className={styles.statTrend} data-trend="down">Shu oyda</span>
          </div>
        </div>
      </div>

      <div className={styles.mainGrid}>
        {/* CHARTS */}
        <div className={styles.chartsSection}>
          <div className={`card ${styles.chartCard}`}>
            <h3 className={styles.sectionTitle}>Haftalik Davomat Ko'rsatkichi</h3>
            <div className={styles.chartWrapper}>
              <div className={styles.neumorphicChartContainer}>
                {weekData.map((data, index) => (
                  <div key={index} className={styles.chartColumn}>
                    <div className={styles.neumorphicTrack}>
                      <div 
                        className={styles.neumorphicBar} 
                        style={{ height: `${data.foiz}%` }}
                        data-value={data.foiz}
                      ></div>
                    </div>
                    <span className={styles.chartLabel}>{data.name}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className={`card ${styles.scheduleCard}`}>
            <div className={styles.scheduleHeader}>
              <h3 className={styles.sectionTitle} style={{ margin: 0 }}>📅 Kelgusi Darslar</h3>
              <Link href="/lessons" className="badge badge-primary" style={{ textDecoration: 'none' }}>Hammasi →</Link>
            </div>
            <div className={styles.scheduleList}>
              {recentLessons.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-muted)', fontSize: '13px' }}>
                  📭 Kelgusi darslar mavjud emas
                </div>
              ) : recentLessons.map((lesson) => {
                let timeStr = '';
                const rawTitle = lesson.title || '';
                let subjectName = rawTitle;
                
                const pipeMatch = rawTitle.match(/^(\d{2}:\d{2})-(\d{2}:\d{2})\s*\|\s*(.+)$/);
                const parenMatch = rawTitle.match(/^(.+?)\s*\((\d{2}:\d{2}\s*-\s*\d{2}:\d{2})\)$/);
                
                if (pipeMatch) {
                  timeStr = `${pipeMatch[1]}-${pipeMatch[2]}`;
                  subjectName = pipeMatch[3].trim();
                } else if (parenMatch) {
                  subjectName = parenMatch[1].trim();
                  timeStr = parenMatch[2];
                } else if (lesson.start_time && lesson.end_time) {
                  timeStr = `${String(lesson.start_time).slice(0, 5)}-${String(lesson.end_time).slice(0, 5)}`;
                }
                
                const dateParts = String(lesson.lesson_date || '').split('-');
                const isoDay = getIsoDayOfWeek(lesson.lesson_date);
                const dateLabel = dateParts.length === 3
                  ? `${dateParts[2]}.${dateParts[1]} (${ISO_DAYS[isoDay] || '-'})`
                  : String(lesson.lesson_date || '—');
                const isToday = lesson.lesson_date === today;
                
                return (
                  <div key={lesson.id} className={styles.scheduleItem}>
                    <div className={styles.scheduleTime} style={isToday ? { color: 'var(--primary)', fontWeight: '700' } : {}}>
                      {isToday ? '🟢 Bugun' : dateLabel}
                      {timeStr && <div style={{ fontSize: '11px', opacity: 0.7, marginTop: '2px' }}>{timeStr}</div>}
                    </div>
                    <div className={styles.scheduleInfo}>
                      <span className={styles.scheduleSubject}>{subjectName || 'Mavzusiz'}</span>
                      <span className={styles.scheduleGroup}>📚 {lesson.groups?.name || '—'}</span>
                    </div>
                    <div className={styles.scheduleAction}>
                      <Link href={`/attendance?date=${lesson.lesson_date}`} className={styles.scheduleIconBtn}>›</Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* STUDENT PROGRESS (Neumorphic List) */}
        <div className={`card ${styles.activityCard}`}>
          <h3 className={styles.sectionTitle}>Tinglovchilar Holati</h3>
          <div className={styles.studentList}>
            <div className={styles.studentListHeader}>
              <span>Tinglovchi</span>
              <span>Foiz</span>
              <span>Holat</span>
            </div>
            {activities.map(student => (
              <div key={student.id} className={styles.studentRow}>
                <div className={styles.studentInfo}>
                  <div className={styles.studentAvatar}>
                    {student.tg_id ? (
                      <img src={`/api/tg-photo?tg_id=${student.tg_id}&name=${encodeURIComponent(student.name)}`} alt={student.name} />
                    ) : (
                      <img src={`https://ui-avatars.com/api/?name=${encodeURIComponent(student.name)}&background=25262B&color=F8F9FA`} alt={student.name} />
                    )}
                  </div>
                  <span className={styles.studentName}>{student.name}</span>
                </div>
                
                <div className={styles.studentProgressWrapper}>
                  <div className={styles.studentProgressBar}>
                    <div 
                      className={styles.studentProgressFill} 
                      style={{ 
                        width: `${student.progress}%`,
                        background: student.statusColor,
                        boxShadow: `0 0 10px ${student.statusColor}` // Neon glow
                      }}
                    ></div>
                  </div>
                  <span className={styles.studentProgressText}>{student.progress}%</span>
                </div>

                <div className={styles.studentStatus} style={{ color: student.statusColor }}>
                  {student.status}
                </div>
              </div>
            ))}
          </div>
          <Link href="/students" className={`btn btn-secondary ${styles.viewAllBtn}`} style={{ textDecoration: 'none', textAlign: 'center' }}>
            Barchasini ko'rish
          </Link>
        </div>
      </div>
    </div>
  );
}

