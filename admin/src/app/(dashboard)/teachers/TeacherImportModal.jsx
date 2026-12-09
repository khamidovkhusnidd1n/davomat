'use client';
import { useState, useRef } from 'react';
import Modal from '@/components/Modal/Modal';
import * as XLSX from 'xlsx';
import { supabase } from '@/lib/supabase';
import { UploadCloud, Download, AlertCircle } from 'lucide-react';
import { DEFAULT_TEACHER_MAX_HOURS } from '@/lib/academicHours';
import styles from './TeacherImportModal.module.css';

function toSafeHours(val) {
  const n = parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeEducationType(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/malaka\s+oshirish/g, 'malaka_oshirish')
    .replace(/qayta\s+tayyorlov/g, 'qayta_tayyorlov');

  const parts = cleaned
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  return parts.length > 0 ? parts.join(',') : 'qayta_tayyorlov';
}

function formatEducationBadge(eduType) {
  const parts = String(eduType || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return 'Qayta';
  return parts
    .map(p => {
      if (p === 'malaka_oshirish') return 'Malaka';
      if (p === 'otm') return 'OTM';
      if (p === 'ikkalasi') return 'Malaka & Qayta';
      return 'Qayta';
    })
    .join(', ');
}

export default function TeacherImportModal({ isOpen, onClose, onSuccess, academicYear }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState('upload'); // 'upload' | 'preview' | 'done'
  const [results, setResults] = useState({ success: 0, failed: 0 });
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef(null);

  function parseExcelFile(f) {
    setFile(f);
    setError('');

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const wb = XLSX.read(evt.target.result, { type: 'binary' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

        const parsed = rows.map((row, idx) => {
          const rawLimit = row["Yillik limit"] || row["Yillik limit soati"] || row["max_hours"];
          const parsedLimit = parseInt(rawLimit, 10);
          return {
            rowNum: idx + 2,
            full_name: String(row["To'liq ism"] || row["Ism"] || row["full_name"] || '').trim(),
            phone: String(row["Telefon"] || row["phone"] || '').trim(),
            education_type: normalizeEducationType(row["Ta'lim shakli"] || row["education_type"]),
            max_hours: Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null,
            subject1: String(row["Fan 1"] || row["fan1"] || '').trim(),
            subject1_hours: toSafeHours(row["Fan 1 soat"] || row["soat1"]),
            subject2: String(row["Fan 2"] || row["fan2"] || '').trim(),
            subject2_hours: toSafeHours(row["Fan 2 soat"] || row["soat2"]),
            subject3: String(row["Fan 3"] || row["fan3"] || '').trim(),
            subject3_hours: toSafeHours(row["Fan 3 soat"] || row["soat3"]),
          };
        }).filter(r => r.full_name);

        if (parsed.length === 0) {
          throw new Error("Excel faylda yaroqli o'qituvchi ma'lumotlari topilmadi. Ustun nomlarini tekshiring.");
        }

        setPreview(parsed);
        setStep('preview');
      } catch (e) {
        setError(e.message);
        setFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.onerror = () => {
      setError('Faylni yuklashda xatolik yuz berdi');
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsBinaryString(f);
  }

  function handleFileChange(e) {
    const f = e.target.files[0];
    if (f) parseExcelFile(f);
  }

  function handleDragOver(e) {
    e.preventDefault();
    setIsDragOver(true);
  }

  function handleDragLeave() {
    setIsDragOver(false);
  }

  function handleDrop(e) {
    e.preventDefault();
    setIsDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) parseExcelFile(f);
  }

  async function handleImport() {
    setLoading(true);
    setError('');
    let successCount = 0;
    let failCount = 0;

    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { data: userData } = await supabase.from('users').select('organization_id').eq('id', user.id).single();
      const orgId = userData?.organization_id;
      if (!orgId) throw new Error('Tashkilot topilmadi');

      for (const row of preview) {
        try {
          // 1. Create teacher (only pass max_hours if explicitly provided in Excel; otherwise DB DEFAULT 200 applies on insert and existing individual limits are preserved on update)
          const teacherUpsertPayload = {
            organization_id: orgId,
            full_name: row.full_name,
            phone: row.phone || null,
            education_type: row.education_type,
            ...(row.max_hours ? { max_hours: row.max_hours } : {}),
          };
          const { data: teacher, error: tErr } = await supabase
            .from('teachers')
            .upsert(teacherUpsertPayload, { onConflict: 'organization_id,full_name' })
            .select('id')
            .single();
          
          if (tErr) throw tErr;

          // 2. Process subjects
          const subjects = [
            { name: row.subject1, hours: row.subject1_hours },
            { name: row.subject2, hours: row.subject2_hours },
            { name: row.subject3, hours: row.subject3_hours },
          ].filter(s => s.name);

          for (const subj of subjects) {
            // Create or find subject
            const { data: subject, error: sErr } = await supabase
              .from('subjects')
              .upsert({ organization_id: orgId, name: subj.name }, { onConflict: 'organization_id,name' })
              .select('id')
              .single();
            
            if (sErr) throw sErr;

            // Link teacher to subject with hours
            const { error: tsErr } = await supabase
              .from('teacher_subjects')
              .upsert({
                teacher_id: teacher.id,
                subject_id: subject.id,
                allocated_hours: subj.hours,
                allocated_theory_hours: 0,
                allocated_practice_hours: subj.hours,
                academic_year: academicYear,
              }, { onConflict: 'teacher_id,subject_id,academic_year' });

            if (tsErr) throw tsErr;
          }

          successCount++;
        } catch (rowErr) {
          console.error(`Row ${row.rowNum} error:`, rowErr);
          failCount++;
        }
      }

      setResults({ success: successCount, failed: failCount });
      setStep('done');
      if (successCount > 0) onSuccess?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  function handleBackToUpload() {
    setFile(null);
    setPreview([]);
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    setStep('upload');
  }

  function handleClose() {
    setFile(null);
    setPreview([]);
    setStep('upload');
    setError('');
    setResults({ success: 0, failed: 0 });
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClose();
  }

  function downloadTemplate() {
    const ws = XLSX.utils.aoa_to_sheet([
      ["To'liq ism", "Telefon", "Ta'lim shakli", "Yillik limit", "Fan 1", "Fan 1 soat", "Fan 2", "Fan 2 soat", "Fan 3", "Fan 3 soat"],
      ["Karimov Jasur", "+998901234567", "malaka_oshirish", DEFAULT_TEACHER_MAX_HOURS, "Rangtasvir", 120, "Pedagogika", 80, "", 0],
      ["Umarova Dilnoza", "+998991234567", "qayta_tayyorlov", DEFAULT_TEACHER_MAX_HOURS, "Matematika", 150, "", 0, "", 0],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "O'qituvchilar");
    XLSX.writeFile(wb, "oqituvchilar_shablon.xlsx");
  }

  const footer = step === 'upload' ? (
    <>
      <button type="button" className="btn btn-secondary" onClick={handleClose}>Bekor qilish</button>
    </>
  ) : step === 'preview' ? (
    <>
      <button type="button" className="btn btn-secondary" onClick={handleBackToUpload} disabled={loading}>Orqaga</button>
      <button type="button" className="btn btn-primary" onClick={handleImport} disabled={loading}>
        {loading ? 'Yuklanmoqda...' : `${preview.length} ta o'qituvchi yuklash`}
      </button>
    </>
  ) : (
    <button type="button" className="btn btn-primary" onClick={handleClose}>Yopish</button>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="O'qituvchilarni Excel'dan yuklash"
      footer={footer}
      disableClose={loading}
    >
      {step === 'upload' && (
        <div className={styles.uploadSection}>
          <button type="button" className={styles.templateBtn} onClick={downloadTemplate}>
            <Download size={18} /> Shablon yuklab olish
          </button>
          
          <div 
            className={`${styles.dropZone} ${isDragOver ? styles.dragOver : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <UploadCloud size={48} className={styles.uploadIcon} />
            <span className={styles.dropText}>Excel faylni bu yerga tashlang yoki bosing</span>
            <span className={styles.dropHint}>Faqat .xlsx, .xls fayllar</span>
            <input
              ref={fileInputRef}
              type="file"
              className={styles.fileInput}
              accept=".xlsx,.xls"
              onChange={handleFileChange}
            />
          </div>

          <div className={styles.colGuide}>
            <p>Shablon talab qilinadigan ustunlari:</p>
            <ul>
              <li><code>To'liq ism</code> — o'qituvchi ism-sharifi</li>
              <li><code>Telefon</code> — aloqa raqami</li>
              <li><code>Ta'lim shakli</code> — <code>malaka_oshirish</code>, <code>qayta_tayyorlov</code>, <code>otm</code> yoki <code>ikkalasi</code></li>
              <li><code>Yillik limit</code> — ixtiyoriy (bo'sh qolsa standart {DEFAULT_TEACHER_MAX_HOURS} soat)</li>
              <li><code>Fan 1</code>, <code>Fan 1 soat</code>, <code>Fan 2</code>, <code>Fan 2 soat</code>, <code>Fan 3</code>, <code>Fan 3 soat</code></li>
            </ul>
          </div>
          
          {error && (
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', color: 'var(--error)' }}>
              <AlertCircle size={16} />
              <p className={styles.errorText}>{error}</p>
            </div>
          )}
        </div>
      )}

      {step === 'preview' && (
        <div className={styles.previewSection}>
          <div className={styles.previewMeta}>
            <span className={styles.countChip}>{preview.length} ta o'qituvchi topildi</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>O'quv yili: <strong>{academicYear}</strong></span>
          </div>
          
          <div className={styles.tableWrapper}>
            <table className={styles.previewTable}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Ism</th>
                  <th>Ta'lim turi</th>
                  <th>Fan 1</th>
                  <th>Fan 2</th>
                  <th>Fan 3</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((row, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td style={{ fontWeight: '600', color: 'var(--text-primary)' }}>{row.full_name}</td>
                    <td>
                      <span className={`${styles.badge} ${row.education_type.includes('malaka_oshirish') ? styles.badgeMalaka : styles.badgeQayta}`}>
                        {formatEducationBadge(row.education_type)}
                      </span>
                    </td>
                    <td>{row.subject1 ? `${row.subject1} (${row.subject1_hours}s)` : '—'}</td>
                    <td>{row.subject2 ? `${row.subject2} (${row.subject2_hours}s)` : '—'}</td>
                    <td>{row.subject3 ? `${row.subject3} (${row.subject3_hours}s)` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && <p className={styles.errorText}>{error}</p>}
        </div>
      )}

      {step === 'done' && (
        <div className={styles.doneSection}>
          <div className={styles.successIcon}>✅</div>
          <h4 className={styles.doneTitle}>Muvaffaqiyatli yuklandi!</h4>
          <p className={styles.doneText}>
            Yangi o'qituvchilar va ularning dars soatlari tizimga qo'shildi.
          </p>
          <div style={{ marginTop: '0.5rem', fontSize: '0.9rem' }}>
            Muvaffaqiyatli: <strong style={{ color: '#22c55e' }}>{results.success}</strong> ta
            {results.failed > 0 && <>, Xatolik: <strong style={{ color: '#ef4444' }}>{results.failed}</strong> ta</>}
          </div>
        </div>
      )}
    </Modal>
  );
}
