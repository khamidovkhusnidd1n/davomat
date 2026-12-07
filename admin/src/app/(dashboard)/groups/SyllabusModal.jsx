'use client';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Modal from '@/components/Modal/Modal';
import { Plus, Trash2 } from 'lucide-react';
import styles from './page.module.css';

export default function SyllabusModal({ isOpen, onClose, group, canWrite = false }) {
  const [topics, setTopics] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [newTopic, setNewTopic] = useState('');

  useEffect(() => {
    if (isOpen && group) {
      fetchSyllabus();
    } else {
      setTopics([]);
      setNewTopic('');
    }
  }, [isOpen, group]);

  const fetchSyllabus = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('syllabuses')
        .select('*')
        .eq('group_id', group.id)
        .order('day_number', { ascending: true });
        
      if (error) {
        if (error.code === '42P01') {
          console.log('Table syllabuses does not exist yet');
        } else {
          throw error;
        }
      } else {
        setTopics(data || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!canWrite || submitting) return;
    const trimmed = newTopic.trim();
    if (!trimmed) return;
    
    setSubmitting(true);
    try {
      const nextDay = topics.length > 0 ? Math.max(...topics.map(t => t.day_number)) + 1 : 1;
      const { error } = await supabase.from('syllabuses').insert([{
        group_id: group.id,
        day_number: nextDay,
        topic_title: trimmed
      }]);
      if (error) throw error;
      
      setNewTopic('');
      await fetchSyllabus();
    } catch (err) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    if (!canWrite || submitting) return;
    if (!confirm("Ushbu mavzuni o'chirasizmi?")) return;
    setSubmitting(true);
    try {
      const { error } = await supabase.from('syllabuses').delete().eq('id', id);
      if (error) throw error;
      await fetchSyllabus();
    } catch (err) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const footer = (
    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
      Yopish
    </button>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${group?.name || ''} — Dars dasturi (Syllabus)`}
      footer={footer}
      large={true}
      disableClose={submitting}
    >
      {canWrite && (
        <form onSubmit={handleAdd} style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
          <input 
            type="text" 
            className="input" 
            style={{ flex: 1 }}
            placeholder="Yangi mavzu nomini kiriting..." 
            value={newTopic}
            onChange={e => setNewTopic(e.target.value)}
            disabled={submitting}
          />
          <button type="submit" className="btn btn-primary" disabled={submitting || !newTopic.trim()}>
            <Plus size={18} /> {submitting ? "Qo'shilmoqda..." : "Qo'shish"}
          </button>
        </form>
      )}

      {loading ? (
        <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>Yuklanmoqda...</div>
      ) : topics.length === 0 ? (
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '20px' }}>
          {canWrite
            ? "Mavzular kiritilmagan. Yuqoridan yangi mavzu qo'shing."
            : "Mavzular kiritilmagan."}
        </div>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {topics.map((topic, index) => (
            <li key={topic.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', gap: '15px', alignItems: 'center' }}>
                <span style={{ fontWeight: 'bold', color: 'var(--primary)' }}>{index + 1}-kun.</span>
                <span>{topic.topic_title}</span>
              </div>
              {canWrite && (
                <button type="button" className={`${styles.actionBtn} ${styles.danger}`} onClick={() => handleDelete(topic.id)} disabled={submitting} title="O'chirish">
                  <Trash2 size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
