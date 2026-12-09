'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { User, Lock, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { ADMIN_PANEL_ROLES } from '@/lib/roles';
import styles from './page.module.css';
import ThemeToggle from '@/components/ThemeToggle';

export default function Login() {
  const router = useRouter();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const cleanLogin = login.trim().toLowerCase();
    const email = cleanLogin.includes('@') ? cleanLogin : `${cleanLogin}@app.local`;

    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (signInError) {
        fetch('/api/soc/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_type: 'login_failed',
            username: cleanLogin,
            details: { message: signInError.message }
          })
        }).catch(err => console.error('Log error', err));

        throw signInError;
      }

      const { data: userData, error: roleError } = await supabase
        .from('users')
        .select('role')
        .eq('id', data.user.id)
        .single();

      if (roleError) {
        console.error('Role fetch error:', roleError);
        await supabase.auth.signOut();
        setError("Profil ma'lumotlarini o'qishda xatolik yuz berdi: " + roleError.message);
        return;
      }

      if (!userData || !ADMIN_PANEL_ROLES.includes(userData.role)) {
        if (data.session?.access_token) {
          await fetch('/api/soc/log', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${data.session.access_token}`
            },
            body: JSON.stringify({
              event_type: 'suspicious_activity',
              details: {
                action: 'unauthorized_access',
                message: `Admin panel login denied for role: ${userData?.role || 'unknown'}`
              }
            })
          }).catch(err => console.error('Log error', err));
        }
        await supabase.auth.signOut();
        setError("Sizda admin panelga kirish huquqi yo'q. Telegram botdan foydalaning.");
        return;
      }

      if (data.session?.access_token) {
        fetch('/api/soc/log', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${data.session.access_token}`
          },
          body: JSON.stringify({
            event_type: 'login_success',
            details: { message: 'Successful login' }
          })
        }).catch(err => console.error('Log error', err));
      }

      router.replace('/dashboard');
    } catch (err) {
      setError("Login yoki parol noto'g'ri");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.background}>
        <div className={styles.blob1}></div>
        <div className={styles.blob2}></div>
      </div>

      <div className={styles.themeToggle}>
        <ThemeToggle />
      </div>

      <div className={styles.loginCardWrapper}>
        <div className={`card ${styles.loginCard}`}>
          <div className={styles.logo}>
            <div className={styles.logoIcon}>D</div>
            <h1 className={styles.logoText}>DAVOMAT</h1>
          </div>

          <h2 className={styles.title}>Tizimga kirish</h2>
          <p className={styles.subtitle}>Admin paneliga kirish uchun ma'lumotlaringizni kiriting</p>

          {error && (
            <div className={styles.errorAlert}>
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className={styles.form}>
            <div className="form-group">
              <label htmlFor="login">Login</label>
              <div className={styles.inputWrapper}>
                <User className={styles.inputIcon} size={18} />
                <input
                  id="login"
                  type="text"
                  className="input"
                  style={{ paddingLeft: '40px' }}
                  placeholder="admin"
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="password">Parol</label>
              <div className={styles.inputWrapper}>
                <Lock className={styles.inputIcon} size={18} />
                <input
                  id="password"
                  type="password"
                  className="input"
                  style={{ paddingLeft: '40px' }}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              className={`btn btn-primary ${styles.submitBtn}`}
              disabled={loading}
            >
              {loading ? (
                <><Loader2 size={18} className="animate-spin" /> Kirilmoqda...</>
              ) : (
                'Tizimga kirish'
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
