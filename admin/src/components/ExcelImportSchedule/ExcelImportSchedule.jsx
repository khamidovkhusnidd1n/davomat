'use client';
import { useState, useRef, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import * as XLSX from 'xlsx';
import { Upload, FileSpreadsheet, X, CheckCircle, AlertCircle, Loader, Download } from 'lucide-react';
import styles from './ExcelImportSchedule.module.css';

const REQUIRED_COLS = ['hafta_kuni', 'boshlanish_vaqti', 'tugash_vaqti'];
const COL_LABELS = {
  hafta_kuni: 'Hafta kuni (1-6, Dushanba–Shanba)',
  boshlanish_vaqti: 'Boshlanish vaqti (Masalan: 14:00)',
  tugash_vaqti: 'Tugash vaqti (Masalan: 16:00)',
};

const padTime = (t) => String(t || '').trim().replace(/^(\d):(\d{2})/, '0$1:$2');

export default function ExcelImportSchedule({ isOpen, onClose, groups, organizationId, onSuccess }) {
  const [step, setStep] = useState(1);
  const [parsedData, setParsedData] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [fileName, setFileName] = useState('');
  const fileRef = useRef(null);

  const reset = () => {
    setStep(1);
    setParsedData([]);
    setSelectedGroup('');
    setImporting(false);
    setResult(null);
    setFileName('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const parseFile = useCallback((file) => {
    if (!file) return;
    const allowed = ['xlsx', 'xls', 'csv'];
    const ext = file.name.split('.').pop().toLowerCase();
    if (!allowed.includes(ext)) {
      alert('Faqat .xlsx, .xls, .csv fayl qabul qilinadi');
      return;
    }

    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(e.target.result, { type: 'binary', cellDates: true, dateNF: 'hh:mm' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        
        // 1-usul: Smart Parser (Inson o'qiydigan murakkab jadvallar uchun)
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: null });
        
        const smartResult = [];
        const DAYS = {
          'душанба': 1, 'dushanba': 1, '1': 1,
          'сешанба': 2, 'seshanba': 2, '2': 2,
          'чоршанба': 3, 'chorshanba': 3, '3': 3,
          'пайшанба': 4, 'payshanba': 4, '4': 4,
          'жума': 5, 'juma': 5, '5': 5,
          'шанба': 6, 'shanba': 6, '6': 6,
          'якшанба': 7, 'yakshanba': 7, '7': 7,
        };

        let currentDay = null;
        const timeRegex = /^([01]?\d|2[0-3])[:-]([0-5]\d)\.?$/;

        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (!Array.isArray(row)) continue;

          if (typeof row[0] === 'string' && row[0].trim()) {
            const dayStr = row[0].toLowerCase().trim();
            if (DAYS[dayStr]) currentDay = DAYS[dayStr];
          }

          let startTime = null;
          let endTime = null;

          for (let j = 0; j < row.length; j++) {
            if (typeof row[j] === 'string') {
              const str = row[j].trim();
              const match = str.match(timeRegex);
              if (match) {
                const formatted = `${match[1].padStart(2, '0')}:${match[2]}`;
                if (!startTime) {
                  startTime = formatted;
                } else if (!endTime) {
                  endTime = formatted;
                  break;
                }
              }
            }
          }

          if (currentDay && startTime && endTime) {
            smartResult.push({
              hafta_kuni: currentDay,
              boshlanish_vaqti: startTime,
              tugash_vaqti: endTime
            });
          }
        }

        let normalized = smartResult;

        // Agar Smart Parser topa olmasa, 2-usul: Oddiy shablon parser
        if (normalized.length === 0) {
          const json = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
          normalized = json.map(row => {
            const obj = {};
            for (const [k, v] of Object.entries(row)) {
              const cleanKey = k.toLowerCase().trim().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
              obj[cleanKey] = String(v).trim();
            }
            if (obj.boshlanish_vaqti) obj.boshlanish_vaqti = padTime(obj.boshlanish_vaqti);
            if (obj.tugash_vaqti) obj.tugash_vaqti = padTime(obj.tugash_vaqti);
            return obj;
          }).filter(row => row.hafta_kuni || row.boshlanish_vaqti || row.tugash_vaqti);
        }

        if (normalized.length === 0) {
          alert("Fayl ichidan hech qanday dars vaqti topilmadi.\nIltimos, shablonni ko'chirib, to'ldirib yuklang.");
          reset();
          return;
        }

        setParsedData(normalized);
        setStep(2);
      } catch (err) {
        console.error(err);
        alert("Faylni o'qishda xatolik: " + err.message);
        reset();
      }
    };
    reader.onerror = () => {
      alert("Faylni o'qib bo'lmadi.");
      reset();
    };
    reader.readAsBinaryString(file);
  }, []);

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    parseFile(e.dataTransfer.files[0]);
  };

  const handleImport = async () => {
    if (!selectedGroup) {
      alert('Guruh tanlang');
      return;
    }

    setImporting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/schedules/import', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': session?.access_token ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({
          schedules: parsedData,
          groupId: selectedGroup,
          organizationId,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setResult({
          error: data.error || `Server xatosi (${res.status})`,
          success: [],
          failed: [],
        });
        setStep(3);
        return;
      }

      setResult(data);
      setStep(3);
      if (data.success?.length > 0) onSuccess?.();
    } catch (err) {
      alert('Xatolik: ' + err.message);
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['hafta_kuni', 'boshlanish_vaqti', 'tugash_vaqti'],
      ['1', '09:00', '11:00'],
      ['3', '14:00', '16:00'],
      ['5', '14:00', '16:00'],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Dars Jadvali');
    XLSX.writeFile(wb, 'davomad_jadval_shablon.xlsx');
  };

  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={handleClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.titleRow}>
            <FileSpreadsheet size={22} className={styles.titleIcon} />
            <h2>Excel orqali Jadval Import</h2>
          </div>
          <button type="button" className={styles.closeBtn} onClick={handleClose}><X size={18} /></button>
        </div>

        <div className={styles.steps}>
          {['Fayl yuklash', 'Ko\'rib chiqish', 'Natija'].map((label, i) => (
            <div key={i} className={`${styles.step} ${step === i + 1 ? styles.active : ''} ${step > i + 1 ? styles.done : ''}`}>
              <div className={styles.stepNum}>{step > i + 1 ? '✓' : i + 1}</div>
              <span>{label}</span>
            </div>
          ))}
        </div>

        <div className={styles.body}>
          {step === 1 && (
            <div className={styles.uploadSection}>
              <button type="button" className={styles.templateBtn} onClick={downloadTemplate}>
                <Download size={16} /> Shablon (.xlsx) yuklab olish
              </button>

              <div
                className={`${styles.dropZone} ${dragOver ? styles.dragOver : ''}`}
                onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                onClick={() => fileRef.current?.click()}
              >
                <Upload size={40} className={styles.uploadIcon} />
                <p className={styles.dropText}>Faylni shu yerga tashlang yoki bosing</p>
                <p className={styles.dropHint}>.xlsx, .xls, .csv qabul qilinadi</p>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  style={{ display: 'none' }}
                  onChange={e => parseFile(e.target.files[0])}
                />
              </div>

              <div className={styles.colGuide}>
                <p>Fayl ustunlari:</p>
                <ul>
                  {Object.entries(COL_LABELS).map(([k, v]) => (
                    <li key={k}><code>{k}</code> — {v}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className={styles.previewSection}>
              <div className={styles.previewMeta}>
                <span className={styles.fileChip}><FileSpreadsheet size={14} />{fileName}</span>
                <span className={styles.countChip}>{parsedData.length} ta dars topildi</span>
                <button type="button" className={styles.changeFile} onClick={reset}>Faylni almashtirish</button>
              </div>

              <div className={styles.groupSelect}>
                <label>Guruh tanlang *</label>
                <select
                  className="input"
                  value={selectedGroup}
                  onChange={e => setSelectedGroup(e.target.value)}
                >
                  <option value="">— Guruh tanlang —</option>
                  {groups.map(g => (
                    <option key={g.id} value={g.id}>{g.name} ({g.course_name})</option>
                  ))}
                </select>
              </div>

              <div className={styles.tableWrapper}>
                <table className={styles.previewTable}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Hafta Kuni</th>
                      <th>Boshlanish</th>
                      <th>Tugash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedData.slice(0, 10).map((row, i) => (
                      <tr key={i}>
                        <td>{i + 1}</td>
                        <td>{row.hafta_kuni || <span className={styles.missing}>—</span>}</td>
                        <td>{row.boshlanish_vaqti || <span className={styles.missing}>—</span>}</td>
                        <td>{row.tugash_vaqti || <span className={styles.missing}>—</span>}</td>
                      </tr>
                    ))}
                    {parsedData.length > 10 && (
                      <tr>
                        <td colSpan={4} className={styles.moreRows}>... yana {parsedData.length - 10} ta qator</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 16 }}
                onClick={handleImport}
                disabled={importing || !selectedGroup}
              >
                {importing
                  ? <><Loader size={16} className={styles.spin} /> Import qilinmoqda...</>
                  : `${parsedData.length} ta dars import qilish`
                }
              </button>
            </div>
          )}

          {step === 3 && result && (
            <div className={styles.resultSection}>
              <div className={styles.resultSummary}>
                {result.error ? (
                  <div className={styles.resultCard} data-type="failed" style={{ flex: '1 1 100%' }}>
                    <AlertCircle size={32} />
                    <span style={{ color: 'var(--error)' }}>{result.error}</span>
                  </div>
                ) : (
                  <>
                    <div className={styles.resultCard} data-type="success">
                      <CheckCircle size={32} />
                      <span>{result.success?.length || 0} ta muvaffaqiyatli</span>
                    </div>
                    <div className={styles.resultCard} data-type="failed">
                      <AlertCircle size={32} />
                      <span>{result.failed?.length || 0} ta xatolik</span>
                    </div>
                  </>
                )}
              </div>

              {result.failed?.length > 0 && (
                <div className={styles.failedList}>
                  <h4>Qo'shilmaganlar:</h4>
                  {result.failed.map((f, i) => (
                    <div key={i} className={styles.failedItem}>
                      <span>{f.day_of_week}-kun ({f.start_time})</span>
                      <span className={styles.failReason}>{f.reason}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className={styles.resultActions}>
                <button type="button" className="btn btn-secondary" onClick={reset}>Yana import qilish</button>
                <button type="button" className="btn btn-primary" onClick={handleClose}>Yopish</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
