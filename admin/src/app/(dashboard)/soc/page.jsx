'use client';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { useUserRole } from '@/lib/useUserRole';
import { Shield, AlertTriangle, CheckCircle, Clock, Info, Search, ShieldAlert, RefreshCw } from 'lucide-react';
import styles from './page.module.css';

export default function SOCDashboard() {
  const { role, loading: roleLoading } = useUserRole();
  const [events, setEvents] = useState([]);
  const [stats, setStats] = useState({ total: 0, failed: 0, alerts: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL'); // ALL, HIGH, CRITICAL, FAILED
  const [search, setSearch] = useState('');

  const fetchEvents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('Autentifikatsiya sessiyasi topilmadi');
      }

      const res = await fetch('/api/soc/events?limit=100', {
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
        },
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Hodisalarni yuklashda xatolik');
      }
      if (json.data) {
        setEvents(json.data);
      }
      if (json.stats) {
        setStats(json.stats);
      }
    } catch (err) {
      console.error(err);
      setError(err.message || 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (roleLoading) return;
    if (role === 'sysadmin') {
      fetchEvents();
    } else {
      setLoading(false);
    }
  }, [roleLoading, role, fetchEvents]);

  if (roleLoading) {
    return (
      <div className="container" style={{ padding: '24px', textAlign: 'center' }}>
        Yuklanmoqda...
      </div>
    );
  }

  if (role !== 'sysadmin') {
    return (
      <div className="container" style={{ padding: '2rem', textAlign: 'center' }}>
        Sizda ushbu sahifaga kirish huquqi yo'q (Faqat SYSADMIN uchun).
      </div>
    );
  }

  const searchQuery = search.trim().toLowerCase();
  const filteredEvents = events.filter(e => {
    if (filter === 'HIGH' && !['HIGH', 'CRITICAL'].includes(e.severity)) return false;
    if (filter === 'CRITICAL' && e.severity !== 'CRITICAL') return false;
    if (filter === 'FAILED' && e.event_type !== 'login_failed') return false;

    if (searchQuery) {
      const u = (e.username || '').toLowerCase();
      const ip = (e.ip_address || '').toLowerCase();
      const type = (e.event_type || '').toLowerCase();
      const action = (e.details?.action || '').toLowerCase();
      return (
        u.includes(searchQuery) ||
        ip.includes(searchQuery) ||
        type.includes(searchQuery) ||
        action.includes(searchQuery)
      );
    }
    return true;
  });

  const getSeverityBadge = (severity) => {
    switch (severity) {
      case 'CRITICAL': return <span className={`${styles.badge} ${styles.badgeCritical}`}><AlertTriangle size={14} /> CRITICAL</span>;
      case 'HIGH': return <span className={`${styles.badge} ${styles.badgeHigh}`}><AlertTriangle size={14} /> HIGH</span>;
      case 'MEDIUM': return <span className={`${styles.badge} ${styles.badgeMedium}`}>MEDIUM</span>;
      case 'LOW': return <span className={`${styles.badge} ${styles.badgeLow}`}>LOW</span>;
      default: return <span className={`${styles.badge} ${styles.badgeInfo}`}>INFO</span>;
    }
  };

  const getEventIcon = (type) => {
    switch (type) {
      case 'login_success': return <CheckCircle className={styles.iconSuccess} size={18} />;
      case 'login_failed': return <ShieldAlert className={styles.iconWarning} size={18} />;
      case 'brute_force_detected': return <AlertTriangle className={styles.iconCritical} size={18} />;
      default: return <Info className={styles.iconInfo} size={18} />;
    }
  };

  return (
    <div className="container" style={{ padding: '24px' }}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}><Shield className={styles.titleIcon} /> SOC Desk (Xavfsizlik)</h1>
          <p className={styles.subtitle}>Tizim xavfsizligi va loglarni monitoring qilish markazi</p>
        </div>
        <button className="btn btn-secondary" onClick={fetchEvents} disabled={loading}>
          <RefreshCw size={18} className={loading ? 'animate-spin' : ''} /> Yangilash
        </button>
      </div>

      {error && (
        <div style={{ padding: '12px 16px', marginBottom: '16px', borderRadius: '8px', background: 'var(--error-light)', color: 'var(--error)' }}>
          {error}
        </div>
      )}

      <div className={styles.statsGrid}>
        <div className={styles.statCard}>
          <h3>Jami Loglar</h3>
          <p className={styles.statValue}>{stats.total}</p>
        </div>
        <div className={styles.statCard}>
          <h3>Xatoliklar</h3>
          <p className={styles.statValue}>{stats.failed}</p>
        </div>
        <div className={styles.statCardDanger}>
          <h3>Xavfli (Alert)</h3>
          <p className={styles.statValue}>{stats.alerts}</p>
        </div>
      </div>

      <div className={styles.filters} style={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <button className={`btn ${filter === 'ALL' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setFilter('ALL')}>Barchasi</button>
        <button className={`btn ${filter === 'HIGH' ? 'btn-danger' : 'btn-outline'}`} onClick={() => setFilter('HIGH')}>Faqat Xavfli</button>
        <button className={`btn ${filter === 'CRITICAL' ? 'btn-danger' : 'btn-outline'}`} onClick={() => setFilter('CRITICAL')}>CRITICAL</button>
        <button className={`btn ${filter === 'FAILED' ? 'btn-warning' : 'btn-outline'}`} onClick={() => setFilter('FAILED')}>Xato kirishlar</button>

        <div style={{ position: 'relative', marginLeft: 'auto', minWidth: '240px' }}>
          <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
          <input
            type="text"
            className="input"
            placeholder="Foydalanuvchi, IP yoki hodisa..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ paddingLeft: '36px' }}
          />
        </div>
      </div>

      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Vaqti</th>
              <th>Status</th>
              <th>Hodisa</th>
              <th>Foydalanuvchi</th>
              <th>IP Manzil</th>
              <th>Batafsil</th>
            </tr>
          </thead>
          <tbody>
            {loading && events.length === 0 ? (
              <tr><td colSpan="6" style={{ textAlign: 'center', padding: '20px' }}>Yuklanmoqda...</td></tr>
            ) : filteredEvents.length === 0 ? (
              <tr><td colSpan="6" style={{ textAlign: 'center', padding: '20px' }}>Hodisalar topilmadi.</td></tr>
            ) : (
              filteredEvents.map(event => (
                <tr key={event.id}>
                  <td>
                    <div className={styles.timeCell}>
                      <Clock size={14} />
                      {new Date(event.created_at).toLocaleString('uz-UZ')}
                    </div>
                  </td>
                  <td>{getSeverityBadge(event.severity)}</td>
                  <td>
                    <div className={styles.eventCell}>
                      {getEventIcon(event.event_type)}
                      <span>
                        {event.details?.action
                          ? `${event.event_type} (${event.details.action})`
                          : event.event_type}
                      </span>
                    </div>
                  </td>
                  <td className={styles.username}>{event.username || '-'}</td>
                  <td className={styles.ip}>{event.ip_address}</td>
                  <td>
                    <pre className={styles.detailsJson}>
                      {JSON.stringify(event.details, null, 2)}
                    </pre>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
