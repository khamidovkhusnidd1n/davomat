'use client';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Modal from '@/components/Modal/Modal';
import { Loader2, Clock, History } from 'lucide-react';
import { DEFAULT_TEACHER_MAX_HOURS, formatDateUz, TASHKENT_TZ } from '@/lib/academicHours';
import styles from './TeacherModal.module.css';

const EVENT_TYPE_BADGES = {
  deduct: { label: 'Chegirildi', color: 'var(--success)', bg: 'var(--success-light)' },
  adjust: { label: 'Qayta hisoblandi', color: 'var(--primary)', bg: 'var(--primary-light)' },
  reverse: { label: 'Qaytarildi', color: 'var(--error)', bg: 'var(--error-light)' },
  manual_base: { label: 'Avvalgi soat', color: 'var(--warning)', bg: 'var(--warning-light)' },
};

export default function TeacherAnalyticsModal({ isOpen, onClose, teacher, academicYear }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [teacherData, setTeacherData] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [migrationPending, setMigrationPending] = useState(false);

  useEffect(() => {
    if (isOpen && teacher) {
      fetchAnalytics();
    }
  }, [isOpen, teacher, academicYear]);

  async function fetchAnalytics() {
    setLoading(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(
        `/api/teachers/workload?academicYear=${encodeURIComponent(academicYear)}&teacherId=${encodeURIComponent(teacher.id)}&includeDetails=true`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }
      );

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Tahlil ma'lumotlarini yuklashda xatolik");

      setTeacherData(json.teachers?.[0] || null);
      setTransactions(json.transactions || []);
      setMigrationPending(Boolean(json.migrationPending));
    } catch (err) {
      console.error(err);
      setError(err.message || "Tahlil ma'lumotlarini yuklashda xatolik yuz berdi");
    } finally {
      setLoading(false);
    }
  }

  if (!isOpen) return null;

  const analyticsData = teacherData?.subjectBreakdown || [];
  const annualLimit = teacherData?.annual_limit || teacher?.max_hours || DEFAULT_TEACHER_MAX_HOURS;
  const actualTaught = teacherData?.actual_taught_hours ?? 0;
  const manualPrior = teacherData?.manual_prior_hours ?? 0;
  const systemTaught = teacherData?.system_taught_hours ?? 0;
  const remainingLimit = teacherData?.remaining_limit ?? (annualLimit - actualTaught);
  const overLimitHours = teacherData?.over_limit_hours ?? Math.max(0, actualTaught - annualLimit);
  const completionPct = teacherData?.completion_percent ?? (
    annualLimit > 0 ? Number(((actualTaught / annualLimit) * 100).toFixed(1)) : 0
  );
  const isOverLimit = overLimitHours > 0;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`${teacher?.full_name || "O'qituvchi"} — Yuklama tahlili (${academicYear})`} large={true}>
      <div className="modalContent" style={{ maxHeight: '72vh', overflowY: 'auto', paddingRight: '8px' }}>
        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}>
            <Loader2 size={24} />
          </div>
        ) : error ? (
          <p style={{ textAlign: 'center', color: 'var(--error)', padding: '1rem' }}>{error}</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{
              padding: '18px',
              background: isOverLimit ? 'var(--error-light)' : 'var(--primary-light)',
              border: `1px solid ${isOverLimit ? 'var(--error)' : 'var(--primary)'}`,
              borderRadius: '12px',
            }}>
              <h3 style={{ margin: '0 0 14px 0', color: 'var(--text-primary)', textAlign: 'center', fontSize: '1.1rem' }}>
                Yillik yuklama holati — {completionPct}% bajarildi
              </h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '12px', textAlign: 'center' }}>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Yillik limit</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: 'var(--text-primary)' }}>{annualLimit} <span style={{ fontSize: '0.9rem', fontWeight: 'normal' }}>soat</span></div>
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Amalda o'tilgan</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: 'var(--primary)' }}>{actualTaught} <span style={{ fontSize: '0.9rem', fontWeight: 'normal' }}>soat</span></div>
                  {manualPrior > 0 && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      Avvalgi: {manualPrior} + Tizim: {systemTaught}
                    </div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: isOverLimit ? 'var(--error)' : 'var(--success)', textTransform: 'uppercase' }}>
                    {isOverLimit ? 'Limitdan oshgan' : 'Qolgan yillik limit'}
                  </div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: isOverLimit ? 'var(--error)' : 'var(--success)' }}>
                    {isOverLimit ? `+${overLimitHours}` : remainingLimit} <span style={{ fontSize: '0.9rem', fontWeight: 'normal' }}>soat</span>
                  </div>
                </div>
              </div>
            </div>

            {analyticsData.length === 0 ? (
              <p style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '0.5rem' }}>
                Tanlangan o'quv yili uchun darslar yoki biriktirilgan fanlar topilmadi.
              </p>
            ) : (
              analyticsData.map(subject => {
                const manualUnassigned = subject.manualBase || 0;

                return (
                  <div key={subject.subjectId} style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '16px', background: 'var(--bg-secondary)' }}>
                    <h4 style={{ margin: '0 0 12px 0', color: 'var(--text-primary)', fontSize: '1.05rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <span>📚 {subject.subjectName}</span>
                      <span style={{ fontSize: '0.85rem', padding: '4px 10px', borderRadius: '12px', background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
                        O'tilgan: <strong style={{ color: 'var(--text-primary)' }}>{subject.totalTaught} soat</strong> {subject.limits.total > 0 ? `/ Reja: ${subject.limits.total} soat` : ''}
                      </span>
                    </h4>

                    {Object.keys(subject.educationTypes).length === 0 ? (
                      <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>Hali hech qaysi guruhga dars o'tilmagan.</p>
                    ) : (
                      Object.entries(subject.educationTypes).map(([edType, edData]) => (
                        <div key={edType} style={{ marginBottom: '12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px', padding: '12px' }}>
                          <h5 style={{ margin: '0 0 8px 0', color: 'var(--text-primary)', borderBottom: '1px solid var(--border)', paddingBottom: '4px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                            <span>🎓 Ta'lim turi: <strong>{edType}</strong></span>
                            <span style={{ color: 'var(--text-secondary)', fontWeight: 'normal' }}>Jami: <strong style={{ color: 'var(--text-primary)' }}>{edData.totalHours} soat</strong></span>
                          </h5>

                          <ul style={{ margin: 0, paddingLeft: '20px', color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
                            {Object.values(edData.groups).map(g => (
                              <li key={g.groupId} style={{ margin: '8px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-primary)' }}>
                                  {g.groupName}
                                  {['archived', 'arxiv', 'inactive'].includes(g.status) ? (
                                    <span style={{ fontSize: '0.75rem', color: 'var(--error)', background: 'var(--error-light)', padding: '2px 6px', borderRadius: '10px' }}>
                                      Yakunlangan
                                    </span>
                                  ) : (
                                    <span style={{ fontSize: '0.75rem', color: 'var(--success)', background: 'var(--success-light)', padding: '2px 6px', borderRadius: '10px' }}>
                                      Joriy
                                    </span>
                                  )}
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                  <div style={{ width: '100px', height: '6px', background: 'var(--bg-secondary)', borderRadius: '3px', overflow: 'hidden' }}>
                                    <div style={{
                                      height: '100%',
                                      background: subject.limits.total > 0 && g.hours >= subject.limits.total ? 'var(--success)' : 'var(--primary)',
                                      width: `${Math.min(100, (g.hours / (subject.limits.total || g.hours || 1)) * 100)}%`
                                    }} />
                                  </div>
                                  <strong style={{ minWidth: '80px', textAlign: 'right', color: 'var(--text-primary)' }}>
                                    {g.hours} {subject.limits.total > 0 ? `/ ${subject.limits.total}` : ''} soat
                                  </strong>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))
                    )}

                    {manualUnassigned > 0 && (
                      <div style={{
                        marginTop: '10px',
                        padding: '10px 12px',
                        background: 'var(--warning-light)',
                        border: '1px solid var(--warning)',
                        borderRadius: '6px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}>
                        <span style={{ color: 'var(--warning)', fontSize: '0.9rem', fontWeight: '500' }}>
                          Avvalgi qo'lda kiritilgan soatlar:
                        </span>
                        <strong style={{ color: 'var(--warning)', fontSize: '1rem' }}>{manualUnassigned} soat</strong>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Yuklama tranzaksiyalar tarixi */}
            <div style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '16px', background: 'var(--bg-card)' }}>
              <h4 style={{ margin: '0 0 12px 0', color: 'var(--text-primary)', fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <History size={18} /> Soat chegirish va qaytarish tarixi
              </h4>

              {migrationPending ? (
                <p style={{ margin: 0, color: 'var(--warning)', fontSize: '0.88rem' }}>
                  Tarix jadvali (`teacher_workload_transactions`) hali bazada yaratilmagan. SQL migratsiya bajarilgach barcha operatsiyalar yozilib boradi.
                </p>
              ) : transactions.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                  Ushbu o'quv yilida hali yuklama operatsiyalari qayd etilmagan.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {transactions.map((tx) => {
                    const badge = EVENT_TYPE_BADGES[tx.event_type] || EVENT_TYPE_BADGES.adjust;
                    const createdLabel = tx.created_at
                      ? new Date(tx.created_at).toLocaleString('uz-UZ', {
                          timeZone: TASHKENT_TZ,
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '-';
                    const deltaSign = tx.hours_delta > 0 ? `+${tx.hours_delta}` : String(tx.hours_delta);

                    return (
                      <div
                        key={tx.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '12px',
                          padding: '10px 12px',
                          borderRadius: '6px',
                          border: '1px solid var(--border)',
                          background: 'var(--bg-secondary)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: 1, minWidth: '200px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{
                              fontSize: '0.75rem',
                              fontWeight: '600',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              color: badge.color,
                              background: badge.bg,
                            }}>
                              {badge.label}
                            </span>
                            {tx.subjects?.name && (
                              <strong style={{ fontSize: '0.88rem', color: 'var(--text-primary)' }}>{tx.subjects.name}</strong>
                            )}
                            {tx.lessons?.lesson_date && (
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <Clock size={12} /> Dars: {formatDateUz(tx.lessons.lesson_date)}
                                {tx.lessons.start_time ? ` (${String(tx.lessons.start_time).slice(0, 5)}-${String(tx.lessons.end_time || '').slice(0, 5)})` : ''}
                              </span>
                            )}
                          </div>
                          {tx.reason && (
                            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{tx.reason}</div>
                          )}
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            {createdLabel}{tx.users?.full_name ? ` • Mas'ul: ${tx.users.full_name}` : ''}
                          </div>
                        </div>

                        <div style={{ textAlign: 'right', minWidth: '85px' }}>
                          <div style={{
                            fontSize: '1.05rem',
                            fontWeight: '700',
                            color: tx.hours_delta > 0 ? 'var(--success)' : 'var(--error)',
                          }}>
                            {deltaSign} soat
                          </div>
                          {tx.total_hours_after !== null && tx.total_hours_after !== undefined && (
                            <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                              Dars balansi: {tx.total_hours_after} s
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <div className={styles.modalFooter} style={{ marginTop: '20px' }}>
        <button className="btn" onClick={onClose} type="button">
          Yopish
        </button>
      </div>
    </Modal>
  );
}
