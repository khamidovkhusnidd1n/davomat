'use client';
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { Download, Search } from 'lucide-react';
import * as XLSX from 'xlsx';
import { DEFAULT_TEACHER_MAX_HOURS, getCurrentAcademicYear } from '@/lib/academicHours';
import { sanitizeExcelText } from '@/lib/exportUtils';
import styles from './page.module.css';

export default function TeacherAnalyticsTab() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [academicYear, setAcademicYear] = useState(() => getCurrentAcademicYear());
  const [search, setSearch] = useState('');
  const [filterSubject, setFilterSubject] = useState('all');
  const [filterGroup, setFilterGroup] = useState('all');
  const [uniqueSubjects, setUniqueSubjects] = useState([]);
  const [uniqueGroups, setUniqueGroups] = useState([]);

  useEffect(() => {
    fetchAnalytics();
  }, [academicYear]);

  async function fetchAnalytics() {
    setLoading(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessiya topilmadi');

      const res = await fetch(
        `/api/teachers/workload?academicYear=${encodeURIComponent(academicYear)}&includeDetails=true`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }
      );

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "O'qituvchilar tahlilini yuklashda xatolik");

      const subSet = new Set();
      const grpSet = new Set();

      const flatData = (json.teachers || [])
        .map((t) => {
          const subjects = {};

          (t.subjectBreakdown || []).forEach((sub) => {
            const subName = sub.subjectName || "Noma'lum fan";
            const groups = {};
            let subHours = 0;

            Object.values(sub.educationTypes || {}).forEach((edObj) => {
              Object.values(edObj.groups || {}).forEach((grp) => {
                if (grp.hours > 0) {
                  subSet.add(subName);
                  grpSet.add(grp.groupName);
                  groups[grp.groupId] = {
                    groupName: grp.groupName,
                    hours: grp.hours,
                  };
                  subHours += grp.hours;
                }
              });
            });

            if (sub.manualBase > 0) {
              subSet.add(subName);
              grpSet.add('Avvalgi kiritilgan soatlar');
              groups['base'] = {
                groupName: 'Avvalgi kiritilgan soatlar',
                hours: sub.manualBase,
              };
              subHours += sub.manualBase;
            }

            if (Object.keys(groups).length > 0) {
              subjects[sub.subjectId] = {
                subjectName: subName,
                groups,
                subjectTotal: subHours,
              };
            }
          });

          const annualLimit = t.annual_limit || DEFAULT_TEACHER_MAX_HOURS;
          const totalHours = t.actual_taught_hours ?? 0;

          return {
            teacherId: t.id,
            teacherName: t.full_name,
            annualLimit,
            manualPriorHours: t.manual_prior_hours ?? 0,
            systemTaughtHours: t.system_taught_hours ?? 0,
            totalHours,
            remainingLimit: t.remaining_limit ?? (annualLimit - totalHours),
            overLimitHours: t.over_limit_hours ?? Math.max(0, totalHours - annualLimit),
            completionPercent: t.completion_percent ?? (
              annualLimit > 0 ? Number(((totalHours / annualLimit) * 100).toFixed(1)) : 0
            ),
            subjects,
          };
        })
        .filter((t) => t.totalHours > 0)
        .sort((a, b) => b.totalHours - a.totalHours);

      setUniqueSubjects(Array.from(subSet).sort());
      setUniqueGroups(Array.from(grpSet).sort());
      setData(flatData);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  }

  const filteredData = useMemo(() => {
    const searchLower = search.toLowerCase();
    return data
      .filter((t) => t.teacherName.toLowerCase().includes(searchLower))
      .map((t) => {
        const filteredSubjects = {};
        let filteredTotal = 0;

        Object.entries(t.subjects).forEach(([subId, sub]) => {
          if (filterSubject !== 'all' && sub.subjectName !== filterSubject) return;

          const filteredGroups = {};
          let subTotal = 0;
          Object.entries(sub.groups).forEach(([grpId, grp]) => {
            if (filterGroup !== 'all' && grp.groupName !== filterGroup) return;
            filteredGroups[grpId] = grp;
            subTotal += grp.hours;
          });

          if (Object.keys(filteredGroups).length > 0) {
            filteredSubjects[subId] = {
              ...sub,
              groups: filteredGroups,
              subjectTotal: subTotal,
            };
            filteredTotal += subTotal;
          }
        });

        return {
          ...t,
          subjects: filteredSubjects,
          filteredHours: filteredTotal,
        };
      })
      .filter((t) => Object.keys(t.subjects).length > 0);
  }, [data, search, filterSubject, filterGroup]);

  const exportToExcel = () => {
    const exportData = [];
    filteredData.forEach((t) => {
      Object.values(t.subjects).forEach((sub) => {
        Object.values(sub.groups).forEach((grp) => {
          exportData.push({
            "O'qituvchi F.I.Sh": sanitizeExcelText(t.teacherName),
            "Fan": sanitizeExcelText(sub.subjectName),
            "Guruh": sanitizeExcelText(grp.groupName),
            "O'tilgan soat": grp.hours,
            "Yillik limit": '',
            "Amalda o'tilgan jami": '',
            "Qolgan yillik limit": '',
            "Limitdan oshgan": '',
            "Bajarilishi (%)": '',
          });
        });
      });
      exportData.push({
        "O'qituvchi F.I.Sh": sanitizeExcelText(t.teacherName + ' (JAMI)'),
        "Fan": `O'quv yili: ${academicYear}`,
        "Guruh": '',
        "O'tilgan soat": t.filteredHours,
        "Yillik limit": t.annualLimit,
        "Amalda o'tilgan jami": t.totalHours,
        "Qolgan yillik limit": t.remainingLimit > 0 ? t.remainingLimit : 0,
        "Limitdan oshgan": t.overLimitHours,
        "Bajarilishi (%)": t.completionPercent,
      });
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "O'qituvchilar Tahlili");

    worksheet['!cols'] = [30, 26, 22, 14, 14, 18, 18, 16, 15].map((w) => ({ wch: w }));
    XLSX.writeFile(workbook, `Oqituvchilar_Jami_Tahlil_${academicYear}.xlsx`);
  };

  if (loading) return <div style={{ padding: '2rem', textAlign: 'center' }}>Yuklanmoqda...</div>;

  return (
    <div style={{ marginTop: '20px' }}>
      <div style={{ display: 'flex', gap: '12px', marginBottom: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div className={styles.searchWrapper}>
          <Search size={18} className={styles.searchIcon} />
          <input
            type="text"
            className="input"
            placeholder="O'qituvchi izlash..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="input"
          style={{ width: 'auto', minWidth: '130px' }}
          value={academicYear}
          onChange={(e) => setAcademicYear(e.target.value)}
        >
          <option value="2024-2025">2024-2025</option>
          <option value="2025-2026">2025-2026</option>
          <option value="2026-2027">2026-2027</option>
          <option value="2027-2028">2027-2028</option>
        </select>
        <select className="input" style={{ width: 'auto', minWidth: '170px' }} value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)}>
          <option value="all">Barcha fanlar</option>
          {uniqueSubjects.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="input" style={{ width: 'auto', minWidth: '170px' }} value={filterGroup} onChange={(e) => setFilterGroup(e.target.value)}>
          <option value="all">Barcha guruhlar</option>
          {uniqueGroups.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <button className="btn btn-primary" onClick={exportToExcel} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Download size={16} /> Excelga yuklash
        </button>
      </div>

      {error && (
        <div style={{ marginBottom: '16px', padding: '12px 16px', borderRadius: '8px', background: 'var(--error-light)', color: 'var(--error)' }}>
          {error}
        </div>
      )}

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>O'qituvchi va yillik yuklama</th>
              <th>Fan nomi</th>
              <th>Guruh nomi</th>
              <th style={{ textAlign: 'center' }}>O'tilgan soat</th>
            </tr>
          </thead>
          <tbody>
            {filteredData.map((t) => {
              const subs = Object.values(t.subjects);
              const rows = [];
              subs.forEach((sub) => {
                Object.values(sub.groups).forEach((grp) => {
                  rows.push({
                    subName: sub.subjectName,
                    grpName: grp.groupName,
                    hours: grp.hours,
                  });
                });
              });

              return (
                <tr key={t.teacherId}>
                  <td style={{ fontWeight: 'bold', verticalAlign: 'top' }}>
                    <div>{t.teacherName}</div>
                    <div style={{ fontSize: '0.8rem', fontWeight: 'normal', color: 'var(--text-secondary)', marginTop: '4px', lineHeight: 1.5 }}>
                      <div>Limit: <strong>{t.annualLimit} soat</strong></div>
                      <div style={{ color: 'var(--primary)' }}>Amalda o'tilgan: <strong>{t.totalHours} soat</strong></div>
                      <div style={{ color: t.overLimitHours > 0 ? '#dc2626' : '#16a34a' }}>
                        {t.overLimitHours > 0
                          ? `Limitdan oshgan: +${t.overLimitHours} soat`
                          : `Qolgan limit: ${t.remainingLimit} soat`} ({t.completionPercent}%)
                      </div>
                    </div>
                  </td>
                  <td colSpan={3} style={{ padding: 0, border: 'none' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', height: '100%' }}>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={i} style={{ borderBottom: i === rows.length - 1 ? 'none' : '1px solid var(--border)' }}>
                            <td style={{ width: '40%', padding: '12px' }}>{r.subName}</td>
                            <td style={{ width: '35%', padding: '12px' }}>{r.grpName}</td>
                            <td style={{ width: '25%', padding: '12px', textAlign: 'center', fontWeight: 'bold' }}>{r.hours} soat</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              );
            })}
            {filteredData.length === 0 && (
              <tr>
                <td colSpan={4} style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                  Ma'lumot topilmadi
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
