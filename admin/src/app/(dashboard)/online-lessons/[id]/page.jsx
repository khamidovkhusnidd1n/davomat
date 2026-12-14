'use client';
import { useState, useEffect, use, Fragment } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import { supabase } from '@/lib/supabase';
import { ArrowLeft, ChevronDown, ChevronUp, Download, RefreshCw } from 'lucide-react';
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

const STATUS_BADGE = {
  present: { label: 'Keldi', color: 'var(--success)', bg: 'var(--success-light)' },
  late: { label: 'Kechikdi', color: 'var(--warning)', bg: 'var(--warning-light)' },
  absent: { label: 'Kelmadi', color: 'var(--error)', bg: 'var(--error-light)' },
  excused: { label: 'Sababli', color: 'var(--primary)', bg: 'var(--primary-light)' },
  unlinked: { label: "Bog'lanmagan", color: 'var(--text-secondary)', bg: 'var(--bg-secondary)' },
};

export default function OnlineLessonDetailPage({ params }) {
  const resolved = use(params);
  const sessionId = resolved?.id;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sessionData, setSessionData] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [expandedKey, setExpandedKey] = useState(null);
  const [savingStudentId, setSavingStudentId] = useState(null);

  useEffect(() => {
    if (sessionId) fetchDetail();
  }, [sessionId]);

  async function fetchDetail(silent = false) {
    try {
      if (!silent) setLoading(true);
      setError('');
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(`/api/videochats/${encodeURIComponent(sessionId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Ma'lumotni yuklashda xatolik");

      setSessionData(json.session || null);
      setParticipants(json.participants || []);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  }

  async function handleStatusChange(studentId, nextStatus) {
    try {
      setSavingStudentId(studentId);
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(`/api/videochats/${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ student_id: studentId, status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Saqlashda xatolik');
      await fetchDetail(true);
    } catch (err) {
      alert('Xatolik: ' + err.message);
    } finally {
      setSavingStudentId(null);
    }
  }

  function handleExportExcel() {
    if (!sessionData) return;
    const rows = participants.map((p, idx) => ({
      '№': idx + 1,
      'F.I.Sh.': p.full_name,
      '1-kirish': formatHm(p.first_joined_at),
      'Oxirgi chiqish': p.is_currently_in ? 'Ichida' : formatHm(p.last_left_at),
      'Kirishlar soni': p.join_count,
      'Jami (daqiqa)': p.total_min,
      'Foiz (%)': p.pct,
      'Status': STATUS_BADGE[p.status]?.label || p.status,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Videochat Davomat');
    XLSX.writeFile(wb, `Videochat_${sessionData.group_name}_${String(sessionData.started_at || '').slice(0, 10)}.xlsx`);
  }

  if (loading) return <div className={styles.emptyBox}>Yuklanmoqda...</div>;

  if (error || !sessionData) {
    return (
      <div className={styles.container}>
        <div className={styles.topBar}>
          <Link href="/online-lessons" className={styles.backLink}>
            <ArrowLeft size={16} /> Onlayn darslarga qaytish
          </Link>
        </div>
        <div className={styles.emptyBox}>{error || 'Sessiya topilmadi'}</div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div className={styles.topBar}>
        <Link href="/online-lessons" className={styles.backLink}>
          <ArrowLeft size={16} /> Onlayn darslar
        </Link>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={() => fetchDetail(true)}>
            <RefreshCw size={16} /> Yangilash
          </button>
          <button type="button" className="btn btn-primary" onClick={handleExportExcel}>
            <Download size={16} /> Excel eksport
          </button>
        </div>
      </div>

      <div className={styles.headerCard}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--text-primary)' }}>
            {sessionData.group_name} — Videochat tafsiloti
          </h2>
          <div style={{ marginTop: '4px', fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
            Sana: <strong>{formatDateUz(String(sessionData.started_at || '').slice(0, 10))}</strong> ·
            Vaqt: <strong>{formatHm(sessionData.started_at)} — {sessionData.ended_at ? formatHm(sessionData.ended_at) : 'Davom etmoqda'}</strong> ·
            Davomiyligi: <strong>{sessionData.total_call_min} daqiqa</strong>
          </div>
        </div>
        <span
          className={styles.statusPill}
          style={
            sessionData.status === 'live'
              ? { background: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' }
              : { background: 'var(--success-light)', color: 'var(--success)' }
          }
        >
          {sessionData.status === 'live' ? '● LIVE' : 'Yakunlandi'}
        </span>
      </div>

      <div className={styles.tableCard}>
        <div className={styles.tableResponsive}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>#</th>
                <th>F.I.Sh.</th>
                <th>1-kirish</th>
                <th>Oxirgi chiqish</th>
                <th>Kirish soni</th>
                <th>Jami vaqt</th>
                <th>Status</th>
                <th>Intervallar</th>
              </tr>
            </thead>
            <tbody>
              {participants.length === 0 ? (
                <tr>
                  <td colSpan={8} className={styles.emptyBox}>Ishtirokchilar topilmadi</td>
                </tr>
              ) : (
                participants.map((p, idx) => {
                  const rowKey = p.student_id || p.telegram_id || String(idx);
                  const isExpanded = expandedKey === rowKey;
                  const badge = STATUS_BADGE[p.status] || STATUS_BADGE.absent;

                  return (
                    <Fragment key={rowKey}>
                      <tr>
                        <td>{idx + 1}</td>
                        <td style={{ fontWeight: 600 }}>{p.full_name}</td>
                        <td>{formatHm(p.first_joined_at)}</td>
                        <td>{p.is_currently_in ? 'Ichida' : formatHm(p.last_left_at)}</td>
                        <td>{p.join_count} marta</td>
                        <td>
                          <strong>{p.total_min} daqiqa</strong> ({p.pct}%)
                        </td>
                        <td>
                          {p.student_id ? (
                            <select
                              className="input"
                              style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem', color: badge.color, background: badge.bg }}
                              value={p.status}
                              disabled={savingStudentId === p.student_id}
                              onChange={(e) => handleStatusChange(p.student_id, e.target.value)}
                            >
                              <option value="present">Keldi</option>
                              <option value="late">Kechikdi</option>
                              <option value="absent">Kelmadi</option>
                              <option value="excused">Sababli</option>
                            </select>
                          ) : (
                            <span className={styles.statusPill} style={{ color: badge.color, background: badge.bg }}>
                              {badge.label}
                            </span>
                          )}
                        </td>
                        <td>
                          {p.intervals.length > 0 ? (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                              onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                            >
                              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </button>
                          ) : (
                            '-'
                          )}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr key={`${rowKey}-iv`} className={styles.intervalsRow}>
                          <td colSpan={8}>
                            <div className={styles.intervalsWrap}>
                              {p.intervals.map((iv, i) => (
                                <span key={iv.id || i} className={styles.intervalChip}>
                                  {i + 1}. {formatHm(iv.joined_at)} → {iv.left_at ? formatHm(iv.left_at) : 'Ichida'} ({Math.max(1, Math.round((iv.duration_sec || 0) / 60))} daqiqa)
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
