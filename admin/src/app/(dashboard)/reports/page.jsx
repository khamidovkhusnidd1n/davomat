'use client';
import { useState, useEffect, useMemo } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { BarChart3, AlertTriangle, FileSpreadsheet, FileText } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  calculateAcademicHours,
  getLessonPlannedHours,
  getTashkentTodayStr,
  formatDateUz,
} from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';
import { sanitizeExcelText, buildUniqueSheetName, toPdfSafeText } from '@/lib/exportUtils';
import TeacherAnalyticsTab from './TeacherAnalyticsTab';
import styles from './page.module.css';

function getGroupDisplayName(g) {
  if (!g) return "Noma'lum";
  return g.status === 'archived' ? `${g.name} (Arxivlangan)` : g.name;
}

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'teachers'
  const [data, setData] = useState({ groups: [], students: [], lessons: [], attendance: [] });
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [currentUserFullName, setCurrentUserFullName] = useState('');
  
  const [filterType, setFilterType] = useState('month'); // 'month' or 'date' or 'all'
  
  const [selectedMonth, setSelectedMonth] = useState(() => getTashkentTodayStr().slice(0, 7));

  const [selectedDate, setSelectedDate] = useState(() => getTashkentTodayStr());

  const [selectedExportGroup, setSelectedExportGroup] = useState('all');

  useEffect(() => {
    fetchData();
  }, [filterType, selectedMonth, selectedDate]);

  async function fetchData() {
    setLoading(true);
    setFetchError('');
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: uData } = await supabase.from('users').select('full_name').eq('id', user.id).single();
        if (uData) setCurrentUserFullName(uData.full_name || '');
      }

      let startDate = null;
      let endDate = null;
      if (filterType === 'month' && selectedMonth) {
        const [y, m] = selectedMonth.split('-').map(Number);
        const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, '0');
        startDate = `${selectedMonth}-01`;
        endDate = `${selectedMonth}-${lastDay}`;
      }

      const [groups, students, lessons, attendance] = await Promise.all([
        fetchAllRows(() =>
          supabase
            .from('groups')
            .select('id, name, course_name, education_type, status')
            .order('id', { ascending: true })
        ),
        fetchAllRows(() =>
          supabase
            .from('students')
            .select(`
              id,
              group_id,
              status,
              users ( full_name, phone )
            `)
            .order('id', { ascending: true })
        ),
        (async () => {
          const buildLessonQuery = (withExtendedCols) => {
            const cols = withExtendedCols
              ? 'id, group_id, lesson_date, start_time, end_time, title, status, para_count, cancelled_paras'
              : 'id, group_id, lesson_date, start_time, end_time, title';
            let q = supabase
              .from('lessons')
              .select(cols)
              .order('lesson_date', { ascending: true })
              .order('start_time', { ascending: true })
              .order('id', { ascending: true });
            if (filterType === 'month' && startDate && endDate) {
              q = q.gte('lesson_date', startDate).lte('lesson_date', endDate);
            } else if (filterType === 'date' && selectedDate) {
              q = q.eq('lesson_date', selectedDate);
            }
            return q;
          };
          try {
            return await fetchAllRows(() => buildLessonQuery(true));
          } catch (lErr) {
            if (lErr?.code === '42703') {
              return await fetchAllRows(() => buildLessonQuery(false));
            }
            throw lErr;
          }
        })(),
        fetchAllRows(() => {
          if (filterType === 'month' && startDate && endDate) {
            return supabase
              .from('attendance')
              .select('id, lesson_id, student_id, status, late_hours, lessons!inner(lesson_date)')
              .gte('lessons.lesson_date', startDate)
              .lte('lessons.lesson_date', endDate)
              .order('id', { ascending: true });
          }
          if (filterType === 'date' && selectedDate) {
            return supabase
              .from('attendance')
              .select('id, lesson_id, student_id, status, late_hours, lessons!inner(lesson_date)')
              .eq('lessons.lesson_date', selectedDate)
              .order('id', { ascending: true });
          }
          return supabase
            .from('attendance')
            .select('id, lesson_id, student_id, status, late_hours')
            .order('id', { ascending: true });
        }),
      ]);

      setData({
        groups: groups || [],
        students: students || [],
        lessons: lessons || [],
        attendance: attendance || [],
      });
    } catch (err) {
      console.error(err);
      setFetchError("Ma'lumotlarni yuklashda xatolik yuz berdi: " + (err.message || "Noma'lum xato"));
    } finally {
      setLoading(false);
    }
  }

  // --- LOOKUP MAPS ---
  const { attendanceMap, groupById } = useMemo(() => {
    const aMap = new Map();
    data.attendance.forEach(a => {
      aMap.set(`${a.lesson_id}:${a.student_id}`, a);
    });
    const gMap = new Map();
    data.groups.forEach(g => {
      gMap.set(g.id, g);
    });
    return { attendanceMap: aMap, groupById: gMap };
  }, [data.attendance, data.groups]);

  // --- HISOBLASHLAR (CALCULATIONS) ---

  // 1. Guruhlar reytingi
  const groupStats = useMemo(() => {
    return data.groups.map(g => {
      const groupLessons = data.lessons.filter(
        l => l.group_id === g.id && l.status !== 'cancelled' && l.status !== 'not_held'
      );
      const lessonIds = new Set(groupLessons.map(l => l.id));
      const gAtt = data.attendance.filter(a => lessonIds.has(a.lesson_id));
      
      const total = gAtt.length;
      const present = gAtt.filter(a => a.status === 'present' || a.status === 'late').length;

      return {
        ...g,
        displayName: getGroupDisplayName(g),
        percentage: total > 0 ? Math.round((present / total) * 100) : 0,
        totalLessons: groupLessons.length
      };
    })
    .sort((a, b) => b.percentage - a.percentage);
  }, [data]);

  // 2. Qizil zona (Qayta tayyorlov >= 36 soat, Malaka oshirish >= 18 soat)
  const redZoneStudents = useMemo(() => {
    const alerts = [];
    
    const lessonsByGroup = {};
    data.lessons.forEach(l => {
      if (l.status === 'cancelled' || l.status === 'not_held') return;
      if (!lessonsByGroup[l.group_id]) lessonsByGroup[l.group_id] = [];
      lessonsByGroup[l.group_id].push(l);
    });
    
    for (const gid in lessonsByGroup) {
      lessonsByGroup[gid].sort((a, b) =>
        String(b.lesson_date || '').localeCompare(String(a.lesson_date || ''))
      );
    }

    data.students.forEach(st => {
      if (st.status && st.status !== 'active') return;
      const group = groupById.get(st.group_id);
      if (!group || group.status === 'archived') return;

      const groupLessons = lessonsByGroup[st.group_id] || [];
      let totalUnexcusedHours = 0;

      for (const les of groupLessons) {
        const att = attendanceMap.get(`${les.id}:${st.id}`);
        if (att) {
          if (att.status === 'absent' || att.status === 'unexcused') {
            const lesHours = (les.para_count != null || (les.start_time && les.end_time))
              ? getLessonPlannedHours(les)
              : 6;
            totalUnexcusedHours += lesHours > 0 ? lesHours : calculateAcademicHours(les.start_time, les.end_time, 6);
          } else if (att.status === 'late') {
            totalUnexcusedHours += Math.max(0, Number(att.late_hours) || 0);
          }
        }
      }

      const limit = group.education_type === 'malaka_oshirish' ? 18 : 36;
      if (totalUnexcusedHours >= limit) {
        alerts.push({
          student: st,
          groupName: group.name || "Noma'lum",
          absentCount: totalUnexcusedHours,
          limit,
        });
      }
    });

    return alerts.sort((a, b) => b.absentCount - a.absentCount);
  }, [data.lessons, data.students, attendanceMap, groupById]);

  // --- EXPORT FUNKSIYALARI ---
  
  const generateExportData = () => {
    const sheetsList = [];

    let groupsToExport = data.groups;
    if (selectedExportGroup !== 'all') {
      groupsToExport = data.groups.filter(g => g.id === selectedExportGroup);
    }

    groupsToExport.forEach(g => {
      const gLessons = data.lessons
        .filter(l => l.group_id === g.id && l.status !== 'cancelled' && l.status !== 'not_held')
        .sort((a, b) =>
          String(a.lesson_date || '').localeCompare(String(b.lesson_date || '')) ||
          String(a.start_time || '').localeCompare(String(b.start_time || '')) ||
          String(a.id).localeCompare(String(b.id))
        );
      const gStudents = data.students.filter(s => s.group_id === g.id);
      
      if (gStudents.length === 0 || gLessons.length === 0) return;

      const multiYear = new Set(
        gLessons.map(l => String(l.lesson_date || '').slice(0, 4)).filter(Boolean)
      ).size > 1;

      const getBaseLabel = (les) => {
        const parts = String(les.lesson_date || '').split('-');
        if (parts.length !== 3) return String(les.lesson_date || 'Sana');
        const [yyyy, mm, dd] = parts;
        return multiYear ? `${dd}.${mm}.${yyyy.slice(2)}` : `${dd}.${mm}`;
      };

      const baseCounts = new Map();
      gLessons.forEach(les => {
        const b = getBaseLabel(les);
        baseCounts.set(b, (baseCounts.get(b) || 0) + 1);
      });

      const usedKeys = new Set(["O'quvchi F.I.O", 'Qoldiq (s)']);
      const lessonCols = gLessons.map(les => {
        const base = getBaseLabel(les);
        let candidate = base;
        if ((baseCounts.get(base) || 0) > 1 && les.start_time) {
          candidate = `${base} (${String(les.start_time).slice(0, 5)})`;
        }
        if (usedKeys.has(candidate)) {
          let idx = 2;
          while (usedKeys.has(`${candidate} #${idx}`)) idx += 1;
          candidate = `${candidate} #${idx}`;
        }
        usedKeys.add(candidate);
        return { lesson: les, colKey: candidate };
      });
      
      const rows = gStudents.map(st => {
        const row = { "O'quvchi F.I.O": st.users?.full_name || 'Ismsiz' };
        let missedHours = 0;

        lessonCols.forEach(({ lesson: les, colKey }) => {
          const att = attendanceMap.get(`${les.id}:${st.id}`);
          let mark = '';
          if (att) {
            if (att.status === 'present') {
              mark = '+';
            } else if (att.status === 'absent' || att.status === 'unexcused') {
              mark = '-';
              const lesHours = (les.para_count != null || (les.start_time && les.end_time))
                ? getLessonPlannedHours(les)
                : 6;
              missedHours += lesHours > 0 ? lesHours : calculateAcademicHours(les.start_time, les.end_time, 6);
            } else if (att.status === 'late') {
              mark = 'Kech keldi';
              missedHours += Math.max(0, Number(att.late_hours) || 0);
            } else if (att.status === 'excused') {
              mark = 'Sababli';
            }
          }
          row[colKey] = mark;
        });
          
        row['Qoldiq (s)'] = missedHours > 0 ? `${missedHours}` : '0';
        return row;
      });

      sheetsList.push({
        groupId: g.id,
        groupName: g.name,
        displayName: getGroupDisplayName(g),
        rows,
      });
    });

    return sheetsList;
  };

  const exportExcel = async () => {
    try {
      const sheetsList = generateExportData();
      if (sheetsList.length === 0) {
        alert("Eksport qilish uchun ma'lumot yo'q");
        return;
      }

      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Markaz Davomat Tizimi';
      workbook.created = new Date();

      const exportLabel = filterType === 'month' ? selectedMonth : filterType === 'date' ? selectedDate : 'Umumiy';
      const usedSheetNames = new Set();

      for (const sheetItem of sheetsList) {
        const { displayName, rows } = sheetItem;
        if (rows.length === 0) continue;

        const sheetName = buildUniqueSheetName(displayName, usedSheetNames);
        const sheet = workbook.addWorksheet(sheetName);
        const keys = Object.keys(rows[0]);
        const totalCols = keys.length;

        // Add Title merged dynamically across table width
        sheet.mergeCells(1, 1, 1, Math.max(totalCols, 4));
        const titleCell = sheet.getCell('A1');
        titleCell.value = sanitizeExcelText(`Guruh: ${displayName} - Davomat Hisoboti (${exportLabel})`);
        titleCell.font = { name: 'Arial', size: 16, bold: true };
        titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

        sheet.addRow([]); // empty row

        // Headers
        const headerRow = sheet.addRow(keys.map(k => sanitizeExcelText(k)));
        headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        headerRow.alignment = { horizontal: 'center' };
        headerRow.eachCell((cell) => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF4F46E5' } // Indigo color
          };
        });

        // Data Rows
        rows.forEach(r => {
          const rowData = keys.map(k => (k === "O'quvchi F.I.O" ? sanitizeExcelText(r[k]) : r[k]));
          const excelRow = sheet.addRow(rowData);
          
          // Formatting cells based on attendance marks
          excelRow.eachCell((cell, colNumber) => {
            if (colNumber > 1) { // Skip name column
              cell.alignment = { horizontal: 'center' };
              if (cell.value === '+') {
                cell.font = { color: { argb: 'FF16A34A' }, bold: true }; // Green
              } else if (cell.value === '-') {
                cell.font = { color: { argb: 'FFDC2626' }, bold: true }; // Red
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
              } else if (cell.value === 'Kech keldi' || cell.value === 'Sababli') {
                cell.font = { color: { argb: 'FFD97706' }, bold: true }; // Yellow/Orange
              }
            }
          });
        });

        // Column widths
        sheet.getColumn(1).width = 30; // F.I.Sh
        for (let i = 2; i < totalCols; i++) {
          sheet.getColumn(i).width = 14; // Dates
        }
        sheet.getColumn(totalCols).width = 18; // Qoldirilgan (soat)

        // Freeze panes
        sheet.views = [
          { state: 'frozen', xSplit: 1, ySplit: 3 }
        ];
      }

      const buffer = await workbook.xlsx.writeBuffer();
      saveAs(new Blob([buffer]), `Davomat_Hisoboti_${exportLabel}.xlsx`);
    } catch (err) {
      console.error(err);
      alert('Excel eksport qilishda xatolik: ' + (err.message || "Noma'lum xato"));
    }
  };

  const exportPDF = () => {
    try {
      const sheetsList = generateExportData();
      if (sheetsList.length === 0) {
        alert("Eksport qilish uchun ma'lumot yo'q");
        return;
      }

      const doc = new jsPDF('landscape');
      const exportLabel = filterType === 'month' ? selectedMonth : filterType === 'date' ? selectedDate : 'Umumiy';

      // Add branding header
      doc.setFontSize(22);
      doc.setTextColor(40, 40, 40);
      doc.text('MALAKA OSHIRISH MARKAZI', 14, 20);
      
      doc.setFontSize(14);
      doc.setTextColor(100, 100, 100);
      doc.text(toPdfSafeText(`Davomat Hisoboti: ${exportLabel}`), 14, 28);
      
      doc.setDrawColor(200, 200, 200);
      doc.line(14, 32, 280, 32);

      let yPos = 40;

      for (const { displayName, rows } of sheetsList) {
        if (rows.length === 0) continue;
        
        doc.setFontSize(16);
        doc.setTextColor(79, 70, 229);
        doc.text(toPdfSafeText(`Guruh: ${displayName}`), 14, yPos);
        yPos += 5;

        const keys = Object.keys(rows[0]);
        const columns = keys.map(k => ({ header: toPdfSafeText(k), dataKey: k }));
        const pdfRows = rows.map(r => {
          const safeRow = {};
          keys.forEach(k => {
            safeRow[k] = toPdfSafeText(r[k]);
          });
          return safeRow;
        });
        
        autoTable(doc, {
          startY: yPos,
          columns,
          body: pdfRows,
          theme: 'grid',
          horizontalPageBreak: true,
          horizontalPageBreakRepeat: 0,
          styles: { fontSize: 8, cellPadding: 2 },
          headStyles: { fillColor: [79, 70, 229], textColor: [255, 255, 255], fontStyle: 'bold' },
          alternateRowStyles: { fillColor: [249, 250, 251] },
          columnStyles: {
            "O'quvchi F.I.O": { cellWidth: 40 },
            "Qoldiq (s)": { cellWidth: 15 }
          },
          didParseCell: function(cellData) {
            if (cellData.section === 'body' && cellData.column.index > 0) {
              if (cellData.cell.raw === '+') {
                cellData.cell.styles.textColor = [22, 163, 74];
                cellData.cell.styles.fontStyle = 'bold';
              } else if (cellData.cell.raw === '-') {
                cellData.cell.styles.textColor = [220, 38, 38];
                cellData.cell.styles.fontStyle = 'bold';
                cellData.cell.styles.fillColor = [254, 226, 226];
              } else if (cellData.cell.raw === 'Kech keldi' || cellData.cell.raw === 'Sababli') {
                cellData.cell.styles.textColor = [217, 119, 6];
              }
            }
          }
        });

        yPos = (doc.lastAutoTable?.finalY || yPos) + 15;
        
        if (yPos > 180) {
          doc.addPage();
          yPos = 20;
        }
      }
      
      // Add signature area at the end
      if (yPos > 160) { doc.addPage(); yPos = 30; }
      doc.setFontSize(12);
      doc.setTextColor(0, 0, 0);
      doc.text(toPdfSafeText(`Mas'ul xodim: ${currentUserFullName || '_________________________'}`), 14, yPos + 10);
      doc.text(`Sana: ${formatDateUz(getTashkentTodayStr())}`, 14, yPos + 20);

      doc.save(toPdfSafeText(`Davomat_Hisoboti_${exportLabel}.pdf`));
    } catch (err) {
      console.error(err);
      alert('PDF eksport qilishda xatolik: ' + (err.message || "Noma'lum xato"));
    }
  };

  // --- RENDER ---

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1>Hisobotlar va Analitika</h1>
        <p>O'quv markazi bo'yicha davomat natijalari va statistikalar</p>
      </div>

        <div className={styles.tabs}>
          <button 
            className={`${styles.tabBtn} ${activeTab === 'overview' ? styles.active : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <BarChart3 size={18} /> Guruhlar Reytingi
          </button>
          <button 
            className={`${styles.tabBtn} ${activeTab === 'teachers' ? styles.active : ''}`}
            onClick={() => setActiveTab('teachers')}
          >
            <FileSpreadsheet size={18} /> O'qituvchilar Tahlili
          </button>
          <button 
            className={`${styles.tabBtn} ${activeTab === 'redzone' ? styles.active : ''}`}
            onClick={() => setActiveTab('redzone')}
          >
            <AlertTriangle size={18} /> Qizil Zona
          </button>
          <button 
            className={`${styles.tabBtn} ${activeTab === 'export' ? styles.active : ''}`}
            onClick={() => setActiveTab('export')}
          >
            <FileSpreadsheet size={18} /> Eksport
          </button>
        </div>

        <div className={styles.content}>
          {activeTab !== 'teachers' && (
            <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
              <select 
                className="input" 
                style={{ width: '160px' }}
                value={filterType}
                onChange={e => setFilterType(e.target.value)}
              >
                <option value="month">Oylik hisobot</option>
                <option value="date">Kunlik hisobot</option>
                <option value="all">Umumiy</option>
              </select>

              {filterType === 'month' ? (
                <input 
                  type="month" 
                  className="input"
                  style={{ width: '160px' }}
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                />
              ) : filterType === 'date' ? (
                <input
                  type="date"
                  className="input"
                  style={{ width: '160px' }}
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />
              ) : null}

              {activeTab === 'export' && (
                <select
                  className="input"
                  style={{ width: '220px', marginLeft: 'auto' }}
                  value={selectedExportGroup}
                  onChange={(e) => setSelectedExportGroup(e.target.value)}
                >
                  <option value="all">Barcha guruhlar</option>
                  {data.groups.map(g => (
                    <option key={g.id} value={g.id}>{getGroupDisplayName(g)}</option>
                  ))}
                </select>
              )}
            </div>
          )}

          {fetchError && activeTab !== 'teachers' && (
            <div style={{ marginBottom: 16, padding: '12px 16px', borderRadius: '8px', background: 'var(--error-light)', color: 'var(--error)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span>{fetchError}</span>
              <button type="button" className="btn btn-secondary" onClick={fetchData}>Qayta urinish</button>
            </div>
          )}

          {loading ? (
            <div className={styles.loading}>Hisoblanmoqda...</div>
          ) : (
            <>
              {activeTab === 'teachers' && (
                <TeacherAnalyticsTab />
              )}
              {/* OVERVIEW TAB */}
              {activeTab === 'overview' && (
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>O'rin</th>
                      <th>Guruh Nomi</th>
                      <th>Davomat Foizi</th>
                      <th>O'tilgan Darslar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupStats.length === 0 ? (
                      <tr><td colSpan={4}>Ma'lumot yo'q</td></tr>
                    ) : (
                      groupStats.map((g, index) => (
                        <tr key={g.id}>
                          <td>
                            <span className={`${styles.rankBadge} ${index === 0 ? styles.rank1 : index === 1 ? styles.rank2 : index === 2 ? styles.rank3 : styles.rankOther}`}>
                              {index + 1}
                            </span>
                          </td>
                          <td style={{ fontWeight: '600' }}>{g.displayName}</td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <div style={{ flex: 1, height: 8, background: 'var(--border)', borderRadius: 4, overflow: 'hidden' }}>
                                <div style={{ height: '100%', width: `${g.percentage}%`, background: g.percentage >= 80 ? 'var(--success)' : g.percentage >= 50 ? '#f59e0b' : 'var(--error)' }} />
                              </div>
                              <span style={{ width: 40, fontWeight: '500' }}>{g.percentage}%</span>
                            </div>
                          </td>
                          <td>{g.totalLessons} ta dars</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* RED ZONE TAB */}
            {activeTab === 'redzone' && (
              <div className={styles.tableWrapper}>
                <div style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                  * Quyidagi faol tinglovchilar belgilangan soat limitidan ortiq sababsiz dars qoldirgan (<strong>Qayta tayyorlov: ≥ 36 soat</strong>, <strong>Malaka oshirish: ≥ 18 soat</strong>).
                </div>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Tinglovchi Ismi</th>
                      <th>Guruh</th>
                      <th>Qoldirilgan soat</th>
                      <th>Telefon raqami</th>
                    </tr>
                  </thead>
                  <tbody>
                    {redZoneStudents.length === 0 ? (
                      <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--success)', padding: 32 }}>Tabriklaymiz! Chetlashtirish xavfi ostida bo'lgan tinglovchilar yo'q 🎉</td></tr>
                    ) : (
                      redZoneStudents.map((item, idx) => (
                        <tr key={idx} className={styles.redRow}>
                          <td style={{ fontWeight: '600' }}>{item.student.users?.full_name || 'Ismsiz'}</td>
                          <td>{item.groupName}</td>
                          <td>
                            <div className={styles.alertBadge}>
                              <AlertTriangle size={14} />
                              <span className={styles.alertCount}>{item.absentCount} / {item.limit} soat</span>
                            </div>
                          </td>
                          <td style={{ fontFamily: 'monospace' }}>
                            {item.student.users?.phone || 'Kiritilmagan'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* EXPORT TAB */}
            {activeTab === 'export' && (
              <div className={styles.exportPanel}>
                <h3>{filterType === 'month' ? selectedMonth : filterType === 'date' ? selectedDate : 'Umumiy barcha vaqt'} uchun {selectedExportGroup === 'all' ? 'barcha guruhlar' : 'tanlangan guruh'} hisobotini yuklab olish</h3>
                <p style={{ color: 'var(--text-secondary)' }}>Excel faylida har bir guruh alohida varaq (sheet) bo'lib tushadi.</p>
                <div className={styles.exportButtons}>
                  <button className={`${styles.exportBtn} ${styles.btnExcel}`} onClick={exportExcel}>
                    <FileSpreadsheet size={24} /> Excel Yuklash (.xlsx)
                  </button>
                  
                  <button className={`${styles.exportBtn} ${styles.btnPdf}`} onClick={exportPDF}>
                    <FileText size={24} /> PDF Yuklash (.pdf)
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
