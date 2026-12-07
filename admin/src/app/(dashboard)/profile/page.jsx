'use client';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { useUserRole } from '@/lib/useUserRole';
import { ROLE_LABELS } from '@/lib/roles';
import { User, Phone, Mail, Shield, Key, CheckCircle, AlertCircle, Loader } from 'lucide-react';
import styles from './page.module.css';

export default function ProfilePage() {
  const { role, loading: roleLoading, user } = useUserRole();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const [detailsData, setDetailsData] = useState({ full_name: '', phone: '' });
  const [passwordData, setPasswordData] = useState({ newPassword: '', confirmPassword: '' });

  const [updatingDetails, setUpdatingDetails] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);

  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');

  const fetchProfile = useCallback(async () => {
    if (!user?.id) return;
    try {
      setLoading(true);
      const { data, error: fetchErr } = await supabase
        .from('users')
        .select('*')
        .eq('id', user.id)
        .single();

      if (fetchErr) throw fetchErr;
      setProfile(data);
      setDetailsData({
        full_name: data.full_name || '',
        phone: data.phone || ''
      });
    } catch (e) {
      console.error(e);
      setError("Profil ma'lumotlarini yuklashda xatolik yuz berdi");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (roleLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }
    fetchProfile();
  }, [user, roleLoading, fetchProfile]);

  const handleUpdateDetails = async (e) => {
    e.preventDefault();
    try {
      setUpdatingDetails(true);
      setError('');
      setSuccess('');

      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('Autentifikatsiya sessiyasi topilmadi');
      }

      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          full_name: detailsData.full_name,
          phone: detailsData.phone
        })
      });

      const result = await res.json();
      if (!res.ok) {
        throw new Error(result.error || "Ma'lumotlarni yangilashda xatolik yuz berdi");
      }

      setSuccess("Profil ma'lumotlari muvaffaqiyatli yangilandi!");
      setProfile(prev => ({
        ...(prev || {}),
        full_name: result.profile.full_name,
        phone: result.profile.phone
      }));
      setTimeout(() => setSuccess(''), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setUpdatingDetails(false);
    }
  };

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setError('Yangi parollar mos kelmadi');
      return;
    }
    if (passwordData.newPassword.length < 6) {
      setError("Parol kamida 6 ta belgidan iborat bo'lishi kerak");
      return;
    }

    try {
      setUpdatingPassword(true);
      setError('');
      setSuccess('');

      const { error: passwordError } = await supabase.auth.updateUser({
        password: passwordData.newPassword
      });

      if (passwordError) throw passwordError;

      setSuccess('Parolingiz muvaffaqiyatli yangilandi!');
      setPasswordData({ newPassword: '', confirmPassword: '' });
      setTimeout(() => setSuccess(''), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setUpdatingPassword(false);
    }
  };

  if (roleLoading || loading) {
    return (
      <div className={styles.loadingContainer}>
        <Loader className={styles.spinner} size={40} />
        <span>Yuklanmoqda...</span>
      </div>
    );
  }

  const avatarLetter = profile?.full_name?.charAt(0).toUpperCase() || 'U';
  const createdDateStr = profile?.created_at
    ? new Date(profile.created_at).toLocaleDateString('uz-UZ')
    : '-';

  return (
    <div className={styles.container}>
      {success && (
        <div className={styles.alert + ' ' + styles.alertSuccess}>
          <CheckCircle size={18} />
          <span>{success}</span>
        </div>
      )}
      {error && (
        <div className={styles.alert + ' ' + styles.alertError}>
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      <div className={styles.layout}>
        {/* Left Side: Avatar and Quick Stats */}
        <div className={styles.leftCol}>
          <div className={"card " + styles.profileCard}>
            <div className={styles.avatarWrapper}>
              <div className={styles.avatarBig}>{avatarLetter}</div>
            </div>
            <h2 className={styles.userName}>{profile?.full_name || 'Foydalanuvchi'}</h2>
            <div className={styles.roleBadge}>
              <Shield size={14} />
              <span>{ROLE_LABELS[role] || role || '-'}</span>
            </div>

            <div className={styles.userInfoList}>
              <div className={styles.infoItem}>
                <Mail size={16} />
                <span>{profile?.email || '-'}</span>
              </div>
              <div className={styles.infoItem}>
                <Phone size={16} />
                <span>{profile?.phone || '-'}</span>
              </div>
            </div>

            <div className={styles.metaInfo}>
              <span>Tizimda ro'yxatdan o'tgan:</span>
              <strong>{createdDateStr}</strong>
            </div>
          </div>
        </div>

        {/* Right Side: Forms */}
        <div className={styles.rightCol}>
          {/* Card 1: Details Update */}
          <div className="card">
            <div className={styles.cardHeader}>
              <User size={20} className={styles.cardIcon} />
              <h3>Profil Tafsilotlari</h3>
            </div>
            <form onSubmit={handleUpdateDetails} className={styles.form}>
              <div className="form-group">
                <label>F.I.Sh *</label>
                <input
                  type="text"
                  className="input"
                  value={detailsData.full_name}
                  onChange={e => setDetailsData({ ...detailsData, full_name: e.target.value })}
                  required
                />
              </div>
              <div className="form-group">
                <label>Telefon raqami</label>
                <input
                  type="text"
                  className="input"
                  value={detailsData.phone}
                  onChange={e => setDetailsData({ ...detailsData, phone: e.target.value })}
                  placeholder="+998 90 123 45 67"
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={updatingDetails}>
                {updatingDetails ? 'Saqlanmoqda...' : 'Tafsilotlarni saqlash'}
              </button>
            </form>
          </div>

          {/* Card 2: Password Change */}
          <div className="card" style={{ marginTop: '24px' }}>
            <div className={styles.cardHeader}>
              <Key size={20} className={styles.cardIcon} />
              <h3>Parolni o'zgartirish</h3>
            </div>
            <form onSubmit={handleUpdatePassword} className={styles.form}>
              <div className="form-group">
                <label>Yangi parol *</label>
                <input
                  type="password"
                  className="input"
                  value={passwordData.newPassword}
                  onChange={e => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                  placeholder="Kamida 6 ta belgi"
                  required
                />
              </div>
              <div className="form-group">
                <label>Yangi parolni tasdiqlash *</label>
                <input
                  type="password"
                  className="input"
                  value={passwordData.confirmPassword}
                  onChange={e => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                  placeholder="Yangi parolni qayta yozing"
                  required
                />
              </div>
              <button type="submit" className="btn btn-secondary" style={{ backgroundColor: 'var(--primary-light)', color: 'var(--primary)' }} disabled={updatingPassword}>
                {updatingPassword ? 'Yangilanmoqda...' : 'Parolni yangilash'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
