'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useUserRole } from '@/lib/useUserRole';
import { ROLE_LABELS, canAccessRoute } from '@/lib/roles';
import {
  LayoutDashboard,
  GraduationCap,
  Users,
  BookOpen,
  CalendarDays,
  CalendarClock,
  ClipboardCheck,
  BarChart3,
  Settings,
  User,
  LogOut,
  UserCheck,
  Shield,
  TrendingUp,
  Video
} from 'lucide-react';
import styles from './Sidebar.module.css';

const menuItems = [
  { name: 'Bosh sahifa', path: '/dashboard', icon: LayoutDashboard },
  { name: 'Tinglovchilar', path: '/students', icon: GraduationCap },
  { name: 'Nazoratchilar', path: '/tutors', icon: Users },
  { name: "O'qituvchilar", path: '/teachers', icon: UserCheck },
  { name: 'Guruhlar', path: '/groups', icon: BookOpen },
  { name: 'Jadval', path: '/schedules', icon: CalendarDays },
  { name: 'Darslar', path: '/lessons', icon: CalendarClock },
  { name: 'Onlayn darslar', path: '/online-lessons', icon: Video },
  { name: 'Davomat', path: '/attendance', icon: ClipboardCheck },
  { name: 'Hisobotlar', path: '/reports', icon: BarChart3 },
  { name: 'Kurs Monitoring', path: '/courses', icon: TrendingUp },
];

const bottomItems = [
  { name: 'SOC Desk', path: '/soc', icon: Shield },
  { name: 'Sozlamalar', path: '/settings', icon: Settings },
  { name: 'Profil', path: '/profile', icon: User },
];

export default function Sidebar({ isOpen, onClose }) {
  const pathname = usePathname();
  const router = useRouter();
  const { role, loading, user } = useUserRole();
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let active = true;
    if (user) {
      supabase
        .from('users')
        .select('full_name')
        .eq('id', user.id)
        .single()
        .then(({ data }) => {
          if (active && data) setProfile(data);
        });
    } else {
      setProfile(null);
    }
    return () => {
      active = false;
    };
  }, [user]);

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      router.replace('/login');
      router.refresh();
    }
  };

  const filteredMenuItems = menuItems.filter(item => {
    if (loading || !role) return false;
    return canAccessRoute(role, item.path);
  });

  const filteredBottomItems = bottomItems.filter(item => {
    if (loading || !role) return false;
    return canAccessRoute(role, item.path);
  });

  const displayName = profile?.full_name || 'Yuklanmoqda...';
  const displayRole = ROLE_LABELS[role] || 'Foydalanuvchi';
  const avatarLetter = displayName.charAt(0).toUpperCase();

  return (
    <aside className={`${styles.sidebar} ${isOpen ? styles.sidebarOpen : ''}`}>
      <div className={styles.logo}>
        <div className={styles.logoIcon}>
          <GraduationCap size={20} />
        </div>
        <div className={styles.logoDetails}>
          <span className={styles.logoText}>Davomat</span>
          <span className={styles.logoSub}>Malaka oshirish o&apos;quv platformasi</span>
        </div>
      </div>

      <div className={styles.menuWrapper}>
        <nav className={styles.nav}>
          <div className={styles.navGroup}>
            <span className={styles.navLabel}>ASOSIY</span>
            {!loading && filteredMenuItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.path || pathname.startsWith(`${item.path}/`);

              return (
                <Link
                  href={item.path}
                  key={item.path}
                  onClick={() => onClose?.()}
                  className={`${styles.navItem} ${isActive ? styles.active : ''}`}
                >
                  <Icon size={20} className={styles.icon} />
                  <span>{item.name}</span>
                </Link>
              );
            })}
          </div>

          <div className={styles.navGroup}>
            <span className={styles.navLabel}>TIZIM</span>
            {!loading && filteredBottomItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.path;

              return (
                <Link
                  href={item.path}
                  key={item.path}
                  onClick={() => onClose?.()}
                  className={`${styles.navItem} ${isActive ? styles.active : ''}`}
                >
                  <Icon size={20} className={styles.icon} />
                  <span>{item.name}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>

      <div className={styles.footer}>
        <div className={styles.userInfo}>
          <div className={styles.avatar}>{avatarLetter}</div>
          <div className={styles.userDetails}>
            <span className={styles.userName} title={displayName}>{displayName}</span>
            <span className={styles.userRole}>{displayRole}</span>
          </div>
        </div>
        <button className={styles.logoutBtn} title="Tizimdan chiqish" onClick={handleLogout}>
          <LogOut size={18} />
        </button>
      </div>
    </aside>
  );
}
