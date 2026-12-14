'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { Activity, Clock, RefreshCw, Users, Video, ArrowRight } from 'lucide-react';
import { formatDateUz, TASHKENT_TZ } from '@/lib/academicHours';
import styles from './page.module.css';

function formatHm(isoStr) {
  if (!isoStr) return '-';
  return new Date(isoStr).toLocaleTimeString('uz-UZ', {
    timeZone: TASHKENT_TZ,
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function OnlineLessonsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [migrationPending, setMigrationPending] = useState(false);
  const [kpi, setKpi] = useState({ liveCount: 0, todayCount: 0, totalSessions: 0, avgAttendancePct: 0 });
  const [liveSessions, setLiveSessions] = useState([]);
  const [sessions, setSessions] = useState([]);

  useEffect(() => {
    fetchSessions();
  }, []);

  async function fetchSessions(silent = false) {
    try {
      if (!silent) setLoading(true);
      setError('');
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch('/api/videochats', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Videochatlarni yuklashda xatolik');

      setMigrationPending(Boolean(json.migrationPending));
      setKpi(json.kpi || { liveCount: 0, todayCount: 0, totalSessions: 0, avgAttendancePct: 0 });
      setLiveSessions(json.liveSessions || []);
      setSessions(json.sessions || []);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
          Telegram guruhlardagi onlayn videochatlar va avtomatik davomat nazorati
        </p>
        <button type="button" className="btn btn-secondary" onClick={() => fetchSessions()}>
          <RefreshCw size={16} /> Yangilash
        </button>
      </div>

      {migrationPending && (
        <div className={styles.noticeBanner}>
          <strong>Eslatma:</strong> Videochat jadvallari (`20261214_videochat_attendance.sql`) hali Supabase bazasida ishga tushirilmagan.
        </div>
      )}

      {error && (
        <div style={{ padding: '12px 16px', borderRadius: '10px', background: 'var(--error-light)', color: 'var(--error)' }}>
          {error}
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#ef4444' }}>
            <Activity size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>Jonli efir (LIVE)</div>
            <div className={styles.kpiVal}>{kpi.liveCount} ta</div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb' }}>
            <Video size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>Bugungi onlayn darslar</div>
            <div className={styles.kpiVal}>{kpi.todayCount} ta</div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(22, 163, 74, 0.12)', color: '#16a34a' }}>
            <Users size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>O&apos;rtacha qatnashish</div>
            <div className={styles.kpiVal}>{kpi.avgAttendancePct}%</div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: 'rgba(124, 58, 237, 0.12)', color: '#7c3aed' }}>
            <Clock size={22} />
          </div>
          <div>
            <div className={styles.kpiLabel}>Jami sessiyalar</div>
            <div className={styles.kpiVal}>{kpi.totalSessions} ta</div>
          </div>
        </div>
      </div>

      {/* Live Videochats */}
      {liveSessions.length > 0 && (
        <div className={styles.liveSection}>
          <h2 className={styles.sectionTitle}>
            <span className={styles.liveDot} /> Hozir ketayotgan videochatlar
          </h2>
          <div className={styles.liveGrid}>
            {liveSessions.map((s) => (
              <div key={s.id} className={styles.liveCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '1rem', color: 'var(--text-primary)' }}>{s.group_name}</strong>
                  <span className={styles.liveBadge}>● LIVE</span>
                </div>
                <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  Boshlandi: <strong>{formatHm(s.started_at)}</strong> · Ichida: <strong>{s.active_participants} / {s.total_students}</strong>
                </div>
                <Link href={`/online-lessons/${s.id}`} className="btn btn-primary" style={{ justifyContent: 'center' }}>
                  Jonli kuzatish <ArrowRight size={16} />
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sessions History Table */}
      <div className={styles.tableCard}>
        {loading ? (
          <div className={styles.emptyBox}>Yuklanmoqda...</div>
        ) : sessions.length === 0 ? (
          <div className={styles.emptyBox}>
            Hali videochat sessiyalari qayd etilmagan. Guruh sozlamalaridan Telegram Guruh ID biriktirib kuzatuvni yoqing.
          </div>
        ) : (
          <div className={styles.tableResponsive}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Sana</th>
                  <th>Guruh</th>
                  <th>Vaqt</th>
                  <th>Davomiyligi</th>
                  <th>Qatnashdi</th>
                  <th>Status</th>
                  <th>Tafsilot</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const mins = s.duration_sec > 0 ? Math.max(1, Math.round(s.duration_sec / 60)) : '-';
                  return (
                    <tr key={s.id}>
                      <td>{formatDateUz(String(s.started_at || '').slice(0, 10))}</td>
                      <td style={{ fontWeight: 600 }}>{s.group_name}</td>
                      <td>{formatHm(s.started_at)} — {s.ended_at ? formatHm(s.ended_at) : 'Davom etmoqda'}</td>
                      <td>{mins === '-' ? '-' : `${mins} daqiqa`}</td>
                      <td>
                        <strong>{s.active_participants}</strong> / {s.total_students} ({s.attendance_pct}%)
                      </td>
                      <td>
                        {s.status === 'live' ? (
                          <span className={styles.statusPill} style={{ background: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' }}>
                            ● LIVE
                          </span>
                        ) : (
                          <span className={styles.statusPill} style={{ background: 'var(--success-light)', color: 'var(--success)' }}>
                            Yakunlandi
                          </span>
                        )}
                      </td>
                      <td>
                        <Link href={`/online-lessons/${s.id}`} className="btn btn-secondary" style={{ padding: '5px 12px', fontSize: '0.8rem' }}>
                          Ko&apos;rish
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
