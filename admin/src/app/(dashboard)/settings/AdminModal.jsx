import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Modal from '@/components/Modal/Modal';
import styles from '../students/StudentModal.module.css';

export default function AdminModal({ isOpen, onClose, admin, organizationId, onSuccess }) {
  const isEdit = !!admin;
  
  const [formData, setFormData] = useState({
    full_name: '',
    phone: '',
    email: '',
    password: '',
    role: 'admin'
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (isEdit) {
        setFormData({
          id: admin.id,
          full_name: admin.full_name || '',
          phone: admin.phone || '',
          email: admin.email || '',
          password: '',
          role: admin.role || 'admin'
        });
      } else {
        setFormData({ full_name: '', phone: '', email: '', password: '', role: 'admin' });
      }
    }
  }, [isOpen, admin]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = (formData.full_name || '').trim();
    const trimmedEmail = (formData.email || '').trim();
    if (!trimmedName) return alert('F.I.Sh kiritilishi shart');
    if (!trimmedEmail) return alert('Login (yoki email) kiritilishi shart');
    if (formData.password && formData.password.length < 6) {
      return alert("Parol kamida 6 ta belgidan iborat bo'lishi kerak");
    }
    setLoading(true);

    try {
      const payload = {
        ...formData,
        full_name: trimmedName,
        phone: (formData.phone || '').trim(),
        email: trimmedEmail,
        organization_id: organizationId,
      };

      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/users', {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': session?.access_token ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (!isEdit && data.password) {
        alert(`Admin muvaffaqiyatli qo'shildi!\nVaqtinchalik parol: ${data.password}`);
      }
      
      onSuccess?.();
      onClose();
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  const footer = (
    <>
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={loading}>Bekor qilish</button>
      <button type="submit" form="admin-modal-form" className="btn btn-primary" disabled={loading}>
        {loading ? 'Saqlanmoqda...' : 'Saqlash'}
      </button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? "Adminni tahrirlash" : "Yangi admin qo'shish"}
      footer={footer}
      disableClose={loading}
    >
      <form id="admin-modal-form" className={styles.form} onSubmit={handleSubmit}>
        <div className="form-group">
          <label>F.I.Sh *</label>
          <input 
            className="input" 
            value={formData.full_name}
            onChange={e => setFormData({...formData, full_name: e.target.value})}
            required
            autoFocus
          />
        </div>
        
        <div className="form-group">
          <label>Roli *</label>
          <select 
            className="input" 
            value={formData.role}
            onChange={e => setFormData({...formData, role: e.target.value})}
            required
          >
            <option value="sysadmin">SYSADMIN</option>
            <option value="admin">Admin</option>
            <option value="director">Direktor</option>
            <option value="academic">O'quv Admini</option>
          </select>
        </div>
        
        <div className={styles.row}>
          <div className="form-group">
            <label>Telefon</label>
            <input 
              className="input" 
              value={formData.phone}
              onChange={e => setFormData({...formData, phone: e.target.value})}
            />
          </div>
          <div className="form-group">
            <label>Login (yoki email) *</label>
            <input 
              className="input" 
              value={formData.email}
              onChange={e => setFormData({...formData, email: e.target.value})}
              placeholder="Masalan: admin2"
              required
            />
          </div>
        </div>

        <div className="form-group">
          <label>{isEdit ? 'Yangi parol (bo\'sh qoldirsa o\'zgarmaydi)' : 'Parol (ixtiyoriy)'}</label>
          <input 
            type="password"
            className="input" 
            value={formData.password}
            onChange={e => setFormData({...formData, password: e.target.value})}
            placeholder={isEdit ? '••••••••' : "Bo'sh qoldirsa xavfsiz parol avtomatik yaratiladi"}
            required={false}
            minLength={6}
          />
        </div>
      </form>
    </Modal>
  );
}
