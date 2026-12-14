'use client';
import Sidebar from '@/components/Sidebar';
import ThemeToggle from '@/components/ThemeToggle';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { ADMIN_PANEL_ROLES, canAccessRoute } from '@/lib/roles';
import { Menu, X } from 'lucide-react';
import styles from './layout.module.css';

export default function DashboardLayout({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [showNotification, setShowNotification] = useState(false);

  useEffect(() => {
    let active = true;

    const checkAuth = async () => {
      try {
        const { data: { user: authUser }, error: authErr } = await supabase.auth.getUser();
        if (!active) return;

        if (authErr || !authUser) {
          setCurrentUser(null);
          router.replace('/login');
          return;
        }

        const { data: userData } = await supabase
          .from('users')
          .select('id, full_name, role')
          .eq('id', authUser.id)
          .single();

        if (!active) return;

        if (!userData || !ADMIN_PANEL_ROLES.includes(userData.role)) {
          await supabase.auth.signOut();
          setCurrentUser(null);
          router.replace('/login');
          return;
        }

        setCurrentUser(userData);
        setShowNotification(userData.role === 'nazoratchi');
        setLoading(false);
      } catch (err) {
        console.error('Layout auth check error:', err);
        if (active) {
          setCurrentUser(null);
          router.replace('/login');
        }
      }
    };

    checkAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT' || !session) {
        setCurrentUser(null);
        setShowNotification(false);
        setLoading(true);
        router.replace('/login');
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [router]);

  // Sahifa o'zgarganda sidebar yopilsin
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const getPageTitle = () => {
    const parts = pathname.split('/').filter(Boolean);
    const path = parts[0];
    if (path === 'teachers' && parts[1]) return "O'qituvchi kartochkasi";
    switch (path) {
      case 'dashboard': return 'Bosh sahifa';
      case 'students': return 'Tinglovchilar';
      case 'tutors': return 'Nazoratchilar';
      case 'teachers': return "O'qituvchilar";
      case 'groups': return 'Guruhlar';
      case 'schedules': return 'Jadval';
      case 'lessons': return 'Darslar';
      case 'online-lessons': return 'Onlayn darslar';
      case 'attendance': return 'Davomat';
      case 'reports': return 'Hisobotlar';
      case 'settings': return 'Sozlamalar';
      case 'profile': return 'Profil';
      case 'soc': return 'SOC Desk';
      case 'courses': return 'Kurs Monitoring';
      default: return 'DAVOMAT';
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center' }}>
        Yuklanmoqda...
      </div>
    );
  }

  const routeAllowed = canAccessRoute(currentUser?.role, pathname);

  return (
    <div className={styles.layout}>
      {/* Sidebar orqasidagi overlay — bossang yopiladi */}
      <div
        className={`${styles.overlay} ${sidebarOpen ? styles.overlayVisible : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <main className={styles.main}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            {/* Hamburger tugmasi — faqat mobilda ko'rinadi */}
            <button
              className={styles.hamburger}
              onClick={() => setSidebarOpen(prev => !prev)}
              aria-label="Menyuni ochish"
            >
              {sidebarOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
            <h2 className={styles.pageTitle}>{getPageTitle()}</h2>
          </div>
          <div className={styles.headerRight}>
            <ThemeToggle />
          </div>
        </header>
        {showNotification && (
          <div style={{ backgroundColor: 'var(--warning-light)', color: 'var(--text-primary)', padding: '12px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 20px 20px', borderRadius: '8px', borderLeft: '4px solid var(--warning)' }}>
            <span><strong>Eslatma:</strong> O'zingizga tegishli guruh uchun bugungi davomatni web paneldan kiritishingiz mumkin!</span>
            <button onClick={() => setShowNotification(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}><X size={18} /></button>
          </div>
        )}
        <div className={styles.content}>
          {routeAllowed ? (
            children
          ) : (
            <div style={{ padding: '3rem', textAlign: 'center' }}>
              <h3>Kirish cheklangan</h3>
              <p style={{ marginTop: '8px', color: 'var(--text-secondary)' }}>
                Sizda ushbu sahifaga kirish huquqi yo'q.
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
