'use client';
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/supabasePagination';
import { STAFF_WRITE_ROLES } from '@/lib/roles';
import { Search, Plus, Trash2, Edit2, FileSpreadsheet } from 'lucide-react';
import ExcelImport from '@/components/ExcelImport/ExcelImport';
import StudentModal from './StudentModal';
import styles from './page.module.css';

export default function StudentsPage() {
  const [students, setStudents] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [search, setSearch] = useState('');
  const [filterBot, setFilterBot] = useState('all'); // 'all' | 'connected' | 'not_connected'
  const [selectedGroupFilter, setSelectedGroupFilter] = useState('all');
  const [showImport, setShowImport] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [organizationId, setOrganizationId] = useState(null);
  const [userRole, setUserRole] = useState(null);

  const canWrite = STAFF_WRITE_ROLES.includes(userRole);

  useEffect(() => {
    fetchAll();
  }, []);

  async function fetchAll(silent = false) {
    setFetchError('');
    try {
      if (!silent) setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: userData } = await supabase.from('users').select('organization_id, role').eq('id', user.id).single();
        if (userData) {
          setOrganizationId(userData.organization_id);
          setUserRole(userData.role);
        }
      }

      const [studentsList, groupsList] = await Promise.all([
        fetchAllRows(() =>
          supabase
            .from('students')
            .select(`
              id,
              status,
              joined_at,
              user_id,
              users ( id, full_name, phone, email, role, telegram_id ),
              groups ( id, name, course_name, status )
            `)
            .order('id', { ascending: true })
        ),
        fetchAllRows(() =>
          supabase
            .from('groups')
            .select('id, name, course_name, status')
            .order('id', { ascending: true })
        ),
      ]);

      setStudents(studentsList || []);
      setGroups(groupsList || []);
    } catch (error) {
      console.error('Error:', error);
      setFetchError("Tinglovchilar ma'lumotlarini yuklashda xatolik: " + (error.message || "Noma'lum xato"));
    } finally {
      setLoading(false);
    }
  }

  const handleDelete = async (userId) => {
    if (!confirm('Rostdan ham o\'chirasizmi?')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/users', {
        method: 'DELETE',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': session?.access_token ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({ id: userId }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error);
      }
      fetchAll(true);
    } catch (err) {
      alert(err.message);
    }
  };

  const filteredStudents = students.filter(s => {
    const matchesSearch = s.users?.full_name?.toLowerCase().includes(search.toLowerCase()) ||
                          s.groups?.name?.toLowerCase().includes(search.toLowerCase());
    
    let matchesBot = true;
    if (filterBot === 'connected') matchesBot = !!s.users?.telegram_id;
    if (filterBot === 'not_connected') matchesBot = !s.users?.telegram_id;

    let matchesGroup = true;
    if (selectedGroupFilter === 'all') {
      matchesGroup = s.groups?.status !== 'archived';
    } else if (selectedGroupFilter === 'all_archived') {
      matchesGroup = s.groups?.status === 'archived';
    } else {
      matchesGroup = s.groups?.id === selectedGroupFilter;
    }

    return matchesSearch && matchesBot && matchesGroup;
  });

  const nonArchivedGroups = useMemo(
    () => groups.filter(g => g.status !== 'archived'),
    [groups]
  );

  const modalGroups = useMemo(() => {
    const base = [...nonArchivedGroups];
    const currentGroup = editingStudent?.groups;
    if (currentGroup && !base.some(g => g.id === currentGroup.id)) {
      base.push(currentGroup);
    }
    return base;
  }, [nonArchivedGroups, editingStudent]);

  return (
    <div className={styles.container}>
      {fetchError && (
        <div style={{ marginBottom: 16, padding: '12px 16px', borderRadius: '8px', background: 'var(--error-light)', color: 'var(--error)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span>{fetchError}</span>
          <button type="button" className="btn btn-secondary" onClick={() => fetchAll()}>Qayta urinish</button>
        </div>
      )}

      <div className={styles.header}>
        <div className={styles.searchWrapper}>
          <Search size={20} className={styles.searchIcon} />
          <input
            type="text"
            placeholder="Tinglovchi ismi yoki guruh..."
            className="input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <select
            className="input"
            style={{ width: 'auto', minWidth: '185px' }}
            value={filterBot}
            onChange={(e) => setFilterBot(e.target.value)}
          >
            <option value="all">Barcha tinglovchilar</option>
            <option value="connected">Botga ulanganlar</option>
            <option value="not_connected">Botga ulanmaganlar</option>
          </select>

          <select
            className="input"
            style={{ width: 'auto', minWidth: '200px' }}
            value={selectedGroupFilter}
            onChange={(e) => setSelectedGroupFilter(e.target.value)}
          >
            <option value="all">Barcha faol guruhlar</option>
            <option value="all_archived">Barcha arxivdagi guruhlar</option>
            <optgroup label="Faol guruhlar">
              {groups.filter(g => g.status !== 'archived').map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </optgroup>
            <optgroup label="Arxivdagi guruhlar">
              {groups.filter(g => g.status === 'archived').map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </optgroup>
          </select>
        </div>

        {canWrite && (
          <div className={styles.btnGroup}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowImport(true)}>
              <FileSpreadsheet size={18} /> Excel Import
            </button>
            <button type="button" className="btn btn-primary" onClick={() => { setEditingStudent(null); setShowModal(true); }}>
              <Plus size={18} /> Yangi Tinglovchi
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
                  <th>F.I.Sh</th>
                  <th>Login</th>
                  <th>Guruh</th>
                  <th>Telefon</th>
                  <th>Bot</th>
                  <th>Status</th>
                  <th>Qo'shilgan sana</th>
                  {canWrite && <th>Amallar</th>}
                </tr>
              </thead>
              <tbody>
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={canWrite ? 9 : 8} className={styles.emptyText}>Ma'lumot topilmadi</td>
                  </tr>
                ) : (
                  filteredStudents.map((student, index) => (
                    <tr key={student.id}>
                      <td>{index + 1}</td>
                      <td>{student.users?.full_name || 'Noma\'lum'}</td>
                      <td>{student.users?.email || '-'}</td>
                      <td>{student.groups?.name || 'Guruhsiz'}</td>
                      <td>{student.users?.phone || '-'}</td>
                      <td>
                        {student.users?.telegram_id ? (
                          <span className={styles.statusBadge} style={{ background: 'var(--success-light)', color: 'var(--success)', border: '1px solid var(--success)' }}>Ulangan</span>
                        ) : (
                          <span className={styles.statusBadge} style={{ background: 'var(--error-light)', color: 'var(--error)' }}>Yo'q</span>
                        )}
                      </td>
                      <td>
                        <span className={`${styles.statusBadge} ${styles[student.status] || ''}`}>
                          {student.status === 'active' ? 'Faol' : student.status === 'left' ? 'Ketgan' : 'Ko\'chgan'}
                        </span>
                      </td>
                      <td>{student.joined_at ? new Date(student.joined_at).toLocaleDateString('uz-UZ') : '-'}</td>
                      {canWrite && (
                        <td>
                          <div className={styles.actions}>
                            <button type="button" className={styles.actionBtn} onClick={() => { setEditingStudent(student); setShowModal(true); }}>
                              <Edit2 size={16} />
                            </button>
                            <button type="button" className={`${styles.actionBtn} ${styles.danger}`} onClick={() => handleDelete(student.user_id)}>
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
        )}
      </div>

      <ExcelImport
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        groups={nonArchivedGroups}
        organizationId={organizationId}
        onSuccess={() => fetchAll(true)}
      />
      
      <StudentModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        student={editingStudent}
        groups={modalGroups}
        organizationId={organizationId}
        onSuccess={() => fetchAll(true)}
      />
    </div>
  );
}
