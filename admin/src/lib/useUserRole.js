import { useState, useEffect } from 'react';
import { supabase } from './supabase';

export function useUserRole() {
  const [role, setRole] = useState(null);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadUserAndRole() {
      try {
        const { data: { user: authUser }, error: authErr } = await supabase.auth.getUser();
        if (!active) return;

        if (authErr || !authUser) {
          setUser(null);
          setRole(null);
          return;
        }

        setUser(authUser);
        const { data: userData } = await supabase
          .from('users')
          .select('role')
          .eq('id', authUser.id)
          .single();

        if (!active) return;
        setRole(userData?.role || null);
      } catch (e) {
        console.error('Error fetching user role:', e);
        if (active) {
          setUser(null);
          setRole(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadUserAndRole();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT' || !session?.user) {
        setUser(null);
        setRole(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      loadUserAndRole();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  return { role, loading, user };
}
