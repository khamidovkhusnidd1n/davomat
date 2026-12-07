'use client';
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { Download, Search } from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  calculateAcademicHours,
  isLessonDeducted,
  getManualSubjectHours,
} from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';
import { sanitizeExcelText } from '@/lib/exportUtils';
import styles from './page.module.css';

export default function TeacherAnalyticsTab() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterSubject, setFilterSubject] = useState('all');
  const [filterGroup, setFilterGroup] = useState('all');
  const [uniqueSubjects, setUniqueSubjects] = useState([]);
  const [uniqueGroups, setUniqueGroups] = useState([]);

  useEffect(() => {
    fetchAnalytics();
  }, []);

  async function fetchAnalytics() {
    setLoading(true);
    try {
      const [teachers, lessons] = await Promise.all([
        fetchAllRows(() =>
          supabase.from('teachers').select(`
            id, full_name,
            teacher_subjects (
              subject_id,
              completed_hours,
              completed_theory_hours,
              completed_practice_hours,
              subjects ( name )
            )
          `)
        ),
        fetchAllRows(() =>
          supabase.from('lessons').select(`
            id, teacher_id, subject_id, group_id, lesson_date, start_time, end_time,
            subjects ( name ),
            groups ( name )
          `)
        ),
      ]);

      const passedLessons = lessons.filter(l => isLessonDeducted(l.lesson_date, l.start_time));

      // Build the hierarchical data: Teacher -> Subject -> Group -> Hours
      const analyticsMap = {};
      const subSet = new Set();
      const grpSet = new Set();

      teachers.forEach(t => {
        analyticsMap[t.id] = {
          teacherId: t.id,
          teacherName: t.full_name,
          subjects: {},
          totalHours: 0
        };

        // Add manual base hours across academic years without overwriting
        t.teacher_subjects?.forEach(ts => {
          if (!ts.subject_id) return;
          const subName = ts.subjects?.name || "Noma'lum fan";
          subSet.add(subName);

          const baseHours = getManualSubjectHours(ts);
          if (baseHours > 0) {
            if (!analyticsMap[t.id].subjects[ts.subject_id]) {
              analyticsMap[t.id].subjects[ts.subject_id] = {
                subjectName: subName,
                groups: {},
                subjectTotal: 0
              };
            }
            grpSet.add('Guruhsiz (Eski qoldiq)');
            if (analyticsMap[t.id].subjects[ts.subject_id].groups['base']) {
              analyticsMap[t.id].subjects[ts.subject_id].groups['base'].hours += baseHours;
            } else {
              analyticsMap[t.id].subjects[ts.subject_id].groups['base'] = {
                groupName: 'Guruhsiz (Eski qoldiq)',
                hours: baseHours
              };
            }
            analyticsMap[t.id].subjects[ts.subject_id].subjectTotal += baseHours;
            analyticsMap[t.id].totalHours += baseHours;
          }
        });
      });

      // Process real lessons
      passedLessons.forEach(l => {
        if (!l.teacher_id || !l.subject_id) return;

        const tId = l.teacher_id;
        const sId = l.subject_id;
        const gId = l.group_id || 'unknown';
        const subName = l.subjects?.name || "Noma'lum fan";
        const grpName = l.groups?.name || "Noma'lum guruh";

        subSet.add(subName);
        grpSet.add(grpName);

        if (!analyticsMap[tId]) return;

        if (!analyticsMap[tId].subjects[sId]) {
          analyticsMap[tId].subjects[sId] = {
            subjectName: subName,
            groups: {},
            subjectTotal: 0
          };
        }

        if (!analyticsMap[tId].subjects[sId].groups[gId]) {
          analyticsMap[tId].subjects[sId].groups[gId] = {
            groupName: grpName,
            hours: 0
          };
        }

        const lessonHours = calculateAcademicHours(l.start_time, l.end_time);

        analyticsMap[tId].subjects[sId].groups[gId].hours += lessonHours;
        analyticsMap[tId].subjects[sId].subjectTotal += lessonHours;
        analyticsMap[tId].totalHours += lessonHours;
      });

      const flatData = Object.values(analyticsMap)
        .filter(t => t.totalHours > 0)
        .sort((a, b) => b.totalHours - a.totalHours);

      setUniqueSubjects(Array.from(subSet).sort());
      setUniqueGroups(Array.from(grpSet).sort());
      setData(flatData);
    } catch (err) {
      console.error(err);
      alert('Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  }

  const filteredData = useMemo(() => {
    const searchLower = search.toLowerCase();
    return data
      .filter(t => t.teacherName.toLowerCase().includes(searchLower))
      .map(t => {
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
              subjectTotal: subTotal
            };
            filteredTotal += subTotal;
          }
        });

        return {
          ...t,
          subjects: filteredSubjects,
          totalHours: filteredTotal
        };
      })
      .filter(t => Object.keys(t.subjects).length > 0);
  }, [data, search, filterSubject, filterGroup]);

  const exportToExcel = () => {
    const exportData = [];
    filteredData.forEach(t => {
      Object.values(t.subjects).forEach(sub => {
        Object.values(sub.groups).forEach(grp => {
          exportData.push({
            "O'qituvchi F.I.Sh": sanitizeExcelText(t.teacherName),
            "Fan": sanitizeExcelText(sub.subjectName),
            "Guruh": sanitizeExcelText(grp.groupName),
            "O'tilgan soat": grp.hours
          });
        });
      });
      exportData.push({
        "O'qituvchi F.I.Sh": sanitizeExcelText(t.teacherName + ' (JAMI)'),
        "Fan": '',
        "Guruh": '',
        "O'tilgan soat": t.totalHours
      });
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "O'qituvchilar Tahlili");

    const max_len = [30, 25, 20, 15];
    worksheet['!cols'] = max_len.map(w => ({ wch: w }));

    XLSX.writeFile(workbook, "Oqituvchilar_Jami_Tahlil.xlsx");
  };

  if (loading) return <div style={{ padding: '2rem', textAlign: 'center' }}>Yuklanmoqda...</div>;

  return (
    <div style={{ marginTop: '20px' }}>
      <div style={{ display: 'flex', gap: '15px', marginBottom: '20px', flexWrap: 'wrap' }}>
        <div className={styles.searchWrapper}>
          <Search size={18} className={styles.searchIcon} />
          <input
            type="text"
            className="input"
            placeholder="O'qituvchi izlash..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select className="input" value={filterSubject} onChange={e => setFilterSubject(e.target.value)}>
          <option value="all">Barcha fanlar</option>
          {uniqueSubjects.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="input" value={filterGroup} onChange={e => setFilterGroup(e.target.value)}>
          <option value="all">Barcha guruhlar</option>
          {uniqueGroups.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
        <button className="btn btn-primary" onClick={exportToExcel} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Download size={16} /> Excelga yuklash
        </button>
      </div>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>O'qituvchi F.I.Sh</th>
              <th>Fan nomi</th>
              <th>Guruh nomi</th>
              <th style={{ textAlign: 'center' }}>O'tilgan soat</th>
            </tr>
          </thead>
          <tbody>
            {filteredData.map(t => {
              const subs = Object.values(t.subjects);
              const rows = [];
              subs.forEach(sub => {
                const grps = Object.values(sub.groups);
                grps.forEach(grp => {
                  rows.push({
                    subName: sub.subjectName,
                    grpName: grp.groupName,
                    hours: grp.hours
                  });
                });
              });

              return (
                <tr key={t.teacherId}>
                  <td style={{ fontWeight: 'bold' }}>
                    {t.teacherName}
                    <br />
                    <span style={{ fontSize: '0.8rem', color: 'var(--primary)' }}>Jami soat: {t.totalHours}</span>
                  </td>
                  <td colSpan={3} style={{ padding: 0, border: 'none' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', height: '100%' }}>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={i} style={{ borderBottom: i === rows.length - 1 ? 'none' : '1px solid #eee' }}>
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
                <td colSpan={4} style={{ textAlign: 'center', padding: '2rem', color: '#888' }}>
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
