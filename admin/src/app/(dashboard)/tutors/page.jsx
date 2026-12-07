'use client';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { Search, Plus, Trash2, Edit2 } from 'lucide-react';
import TutorModal from './TutorModal';
import styles from './page.module.css';

const TUTORS_ALLOWED_ROLES = ['sysadmin', 'admin', 'director'];

export default function TutorsPage() {
  const [tutors, setTutors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingTutor, setEditingTutor] = useState(null);
  const [organizationId, setOrganizationId] = useState(null);
  const [userRole, setUserRole] = useState(null);

  useEffect(() => {
    fetchTutors();
  }, []);

  async function fetchTutors() {
    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setUserRole(null);
        setTutors([]);
        return;
      }

      const { data: userData } = await supabase
        .from('users')
        .select('organization_id, role')
        .eq('id', user.id)
        .single();

      if (!userData || !TUTORS_ALLOWED_ROLES.includes(userData.role)) {
        setUserRole(userData?.role || null);
        setTutors([]);
        return;
      }

      setOrganizationId(userData.organization_id);
      setUserRole(userData.role);

      // Fetch nazoratchilar and their assigned groups
      const { data, error } = await supabase
        .from('users')
        .select(`
          id,
          full_name,
          phone,
          email,
          created_at,
          groups!groups_nazoratchi_id_fkey ( name, course_name )
        `)
        .eq('role', 'nazoratchi');

      if (error) throw error;
      setTutors(data || []);
    } catch (error) {
      console.error('Error fetching nazoratchilar:', error);
    } finally {
      setLoading(false);
    }
  }

  const handleDelete = async (id) => {
    if (!confirm('Rostdan ham o\'chirasizmi?')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/users', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session?.access_token ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error);
      }
      fetchTutors();
    } catch (err) {
      alert(err.message);
    }
  };

  if (loading) {
    return <div className={styles.loading} style={{ padding: '2rem', textAlign: 'center' }}>Yuklanmoqda...</div>;
  }

  if (!TUTORS_ALLOWED_ROLES.includes(userRole)) {
    return <div style={{ padding: '2rem', textAlign: 'center' }}>Sizda ushbu sahifaga kirish huquqi yo'q.</div>;
  }

  const filteredTutors = tutors.filter(t =>
    t.full_name?.toLowerCase().includes(search.toLowerCase()) ||
    t.phone?.includes(search)
  );

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.searchWrapper}>
          <Search size={20} className={styles.searchIcon} />
          <input
            type="text"
            placeholder="Nazoratchi ismi yoki telefon..."
            className="input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {(userRole === 'sysadmin' || userRole === 'admin') && (
          <button className="btn btn-primary" onClick={() => { setEditingTutor(null); setShowModal(true); }}>
            <Plus size={18} /> Yangi Qo'shish
          </button>
        )}
      </div>

      <div className={`card ${styles.tableCard}`}>
        <div className={styles.tableResponsive}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>#</th>
                <th>F.I.Sh</th>
                <th>Guruhlari</th>
                <th>Telefon</th>
                <th>Login</th>
                <th>Qo'shilgan sana</th>
                {(userRole === 'sysadmin' || userRole === 'admin') && <th>Amallar</th>}
              </tr>
            </thead>
            <tbody>
              {filteredTutors.length === 0 ? (
                <tr>
                  <td colSpan="7" className={styles.emptyText}>Ma'lumot topilmadi</td>
                </tr>
              ) : (
                filteredTutors.map((tutor, index) => (
                  <tr key={tutor.id}>
                    <td>{index + 1}</td>
                    <td>{tutor.full_name || "Noma'lum"}</td>
                    <td>
                      {tutor.groups && tutor.groups.length > 0
                        ? tutor.groups.map(g => g.name).join(', ')
                        : 'Guruhsiz'}
                    </td>
                    <td>{tutor.phone || '-'}</td>
                    <td>{tutor.email || '-'}</td>
                    <td>{new Date(tutor.created_at).toLocaleDateString('uz-UZ')}</td>
                    {(userRole === 'sysadmin' || userRole === 'admin') && (
                      <td>
                        <div className={styles.actions}>
                          <button className={styles.actionBtn} onClick={() => { setEditingTutor(tutor); setShowModal(true); }}>
                            <Edit2 size={16} />
                          </button>
                          <button className={`${styles.actionBtn} ${styles.danger}`} onClick={() => handleDelete(tutor.id)}>
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <TutorModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        tutor={editingTutor}
        organizationId={organizationId}
        onSuccess={fetchTutors}
      />
    </div>
  );
}
