import { useState, useEffect } from 'react';
import Modal from '@/components/Modal/Modal';
import { supabase } from '@/lib/supabase';
import styles from '../students/StudentModal.module.css'; // Reusing CSS

export default function GroupModal({ isOpen, onClose, group, nazoratchis, monitors, organizationId, onSuccess }) {
  const isEdit = !!group;
  const [formData, setFormData] = useState({
    name: '',
    course_name: '',
    education_type: 'qayta_tayyorlov',
    nazoratchi_id: '',
    monitor_id: '',
    telegram_chat_id: '',
    videochat_enabled: false,
    videochat_min_pct: 70,
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (isEdit) {
        setFormData({
          id: group.id,
          name: group.name || '',
          course_name: group.course_name || '',
          education_type: group.education_type || 'qayta_tayyorlov',
          nazoratchi_id: group.nazoratchi_id || '',
          monitor_id: group.monitor_id || '',
          telegram_chat_id: group.telegram_chat_id ? String(group.telegram_chat_id) : '',
          videochat_enabled: Boolean(group.videochat_enabled),
          videochat_min_pct: group.videochat_min_pct ?? 70,
        });
      } else {
        setFormData({
          name: '',
          course_name: '',
          education_type: 'qayta_tayyorlov',
          nazoratchi_id: '',
          monitor_id: '',
          telegram_chat_id: '',
          videochat_enabled: false,
          videochat_min_pct: 70,
        });
      }
    }
  }, [isOpen, group]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = (formData.name || '').trim();
    const trimmedCourse = (formData.course_name || '').trim();
    if (!trimmedName) return alert('Guruh nomi kiritilishi shart');
    if (!trimmedCourse) return alert('Kurs nomi kiritilishi shart');

    const rawChatId = String(formData.telegram_chat_id || '').trim();
    if (rawChatId && !/^-?\d+$/.test(rawChatId)) {
      return alert("Telegram Guruh ID faqat raqamlardan iborat bo'lishi kerak (masalan: -1001234567890)");
    }
    const minPct = Math.max(1, Math.min(100, parseInt(formData.videochat_min_pct, 10) || 70));

    setLoading(true);

    try {
      if (!isEdit && !organizationId) {
        throw new Error('Tashkilot aniqlanmadi');
      }

      const basePayload = {
        name: trimmedName,
        course_name: trimmedCourse,
        education_type: formData.education_type,
        nazoratchi_id: formData.nazoratchi_id || null,
        monitor_id: formData.monitor_id || null,
      };
      if (organizationId) {
        basePayload.organization_id = organizationId;
      }

      const fullPayload = {
        ...basePayload,
        telegram_chat_id: rawChatId ? Number(rawChatId) : null,
        videochat_enabled: Boolean(formData.videochat_enabled),
        videochat_min_pct: minPct,
      };

      const runSave = async (payload) => {
        if (isEdit) {
          return await supabase.from('groups').update(payload).eq('id', formData.id);
        }
        return await supabase.from('groups').insert(payload);
      };

      let { error } = await runSave(fullPayload);
      if (error && (error.code === '42703' || String(error.message || '').includes('telegram_chat_id'))) {
        const fb = await runSave(basePayload);
        error = fb.error;
      }

      if (error) throw error;
      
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
      <button type="submit" form="group-modal-form" className="btn btn-primary" disabled={loading}>
        {loading ? 'Saqlanmoqda...' : 'Saqlash'}
      </button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? "Guruhni tahrirlash" : "Yangi guruh qo'shish"}
      footer={footer}
      disableClose={loading}
    >
      <form id="group-modal-form" className={styles.form} onSubmit={handleSubmit}>
        <div className="form-group">
          <label>Ta'lim turi *</label>
          <select
            className="input"
            value={formData.education_type}
            onChange={e => setFormData({...formData, education_type: e.target.value})}
            required
          >
            <option value="qayta_tayyorlov">Qayta tayyorlov</option>
            <option value="malaka_oshirish">Malaka oshirish</option>
            <option value="otm">OTM</option>
          </select>
        </div>

        <div className="form-group">
          <label>Guruh nomi *</label>
          <input 
            className="input" 
            value={formData.name}
            onChange={e => setFormData({...formData, name: e.target.value})}
            required
            autoFocus
          />
        </div>
        
        <div className="form-group">
          <label>Kurs nomi *</label>
          <input 
            className="input" 
            value={formData.course_name}
            onChange={e => setFormData({...formData, course_name: e.target.value})}
            required
          />
        </div>

        <div className="form-group">
          <label>Nazoratchi (Guruh rahbari)</label>
          <select 
            className="input" 
            value={formData.nazoratchi_id || ''}
            onChange={e => setFormData({...formData, nazoratchi_id: e.target.value})}
          >
            <option value="">— Biriktirilmagan —</option>
            {nazoratchis?.map(t => (
              <option key={t.id} value={t.id}>{t.full_name}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label>Sinf sardori (Monitor)</label>
          <select 
            className="input" 
            value={formData.monitor_id || ''}
            onChange={e => setFormData({...formData, monitor_id: e.target.value})}
          >
            <option value="">— Biriktirilmagan —</option>
            {monitors?.map(m => (
              <option key={m.id} value={m.id}>{m.full_name}</option>
            ))}
          </select>
        </div>

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: '12px', marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="form-group">
            <label>Telegram Guruh ID (Videochat uchun)</label>
            <input
              type="text"
              className="input"
              placeholder="-1001234567890"
              value={formData.telegram_chat_id}
              onChange={e => setFormData({ ...formData, telegram_chat_id: e.target.value })}
            />
          </div>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.9rem' }}>
              <input
                type="checkbox"
                checked={formData.videochat_enabled}
                onChange={e => setFormData({ ...formData, videochat_enabled: e.target.checked })}
              />
              Videochat kuzatuvini yoqish
            </label>
            {formData.videochat_enabled && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto' }}>
                <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Min %:</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  className="input"
                  style={{ width: '74px', padding: '6px 8px' }}
                  value={formData.videochat_min_pct}
                  onChange={e => setFormData({ ...formData, videochat_min_pct: e.target.value })}
                />
              </div>
            )}
          </div>
        </div>
      </form>
    </Modal>
  );
}
