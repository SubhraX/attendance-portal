import { useState } from 'react';
import { useTheme } from '../ThemeContext';
import { useToast } from '../ToastContext';

export default function BulkUploadModal({ onClose, onSuccess }) {
  const { isDarkMode } = useTheme();
  const { showToast } = useToast();

  const [parsedRows, setParsedRows] = useState([]);
  const [fileName, setFileName] = useState('');
  const [isUploading, setIsUploading] = useState(false);

  const parseCSVLine = (line) => {
    const result = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result;
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        showToast('CSV must contain a header row and at least one student.');
        setParsedRows([]);
        return;
      }

      const headers = parseCSVLine(lines[0]).map((h) =>
        h.toLowerCase().replace(/[^a-z0-9]/g, '')
      );

      const getIdx = (...aliases) => headers.findIndex((h) => aliases.includes(h));

      const nameIdx = getIdx('name', 'fullname', 'studentname');
      const emailIdx = getIdx('email', 'emailaddress', 'mail');
      const passIdx = getIdx('password', 'pass');
      const streamIdx = getIdx('stream', 'branch', 'department', 'dept');
      const sectionIdx = getIdx('section', 'sec', 'batch');
      const yearIdx = getIdx('admissionyear', 'year', 'joiningyear', 'batchyear');

      if (nameIdx === -1 || emailIdx === -1) {
        showToast('CSV must include "name" and "email" columns.');
        setParsedRows([]);
        return;
      }

      const rows = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCSVLine(lines[i]);
        if (!cols[nameIdx] && !cols[emailIdx]) continue;
        rows.push({
          name: cols[nameIdx] || '',
          email: cols[emailIdx] || '',
          password: passIdx !== -1 ? cols[passIdx] || '' : '',
          stream: streamIdx !== -1 ? cols[streamIdx] || '' : '',
          section: sectionIdx !== -1 ? cols[sectionIdx] || '' : '',
          admissionYear: yearIdx !== -1 ? (cols[yearIdx] || '').replace(/\D/g, '') : ''
        });
      }

      setParsedRows(rows);
    };
    reader.readAsText(file);
  };

  const handleDownloadTemplate = () => {
    const template = [
      'name,email,password,stream,section,admissionYear',
      'Sayanik Mandal,btech10531.26@bitmesra.ac.in,Pass@123,CSE(AIML),K,2026',
      'Devashish Meena,btech10532.26@bitmesra.ac.in,,CSE,G,2026'
    ].join('\n');

    const blob = new Blob([template], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'student_bulk_upload_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  const handleUpload = async () => {
    if (parsedRows.length === 0) return;
    setIsUploading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch('https://attendance-portal-p2lp.onrender.com/api/auth/students/bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ students: parsedRows })
      });

      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Students synced successfully!');
        onSuccess();
        onClose();
      } else {
        showToast(data.message || 'Bulk upload failed.');
      }
    } catch (err) {
      console.error('Bulk upload error:', err);
      showToast('Network error during bulk upload.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/50 backdrop-blur-sm p-4">
      <div
        className={`w-full max-w-lg rounded-2xl shadow-2xl border overflow-hidden ${
          isDarkMode ? 'bg-[#1e293b] border-gray-700 text-gray-100' : 'bg-white border-gray-200 text-gray-900'
        }`}
      >
        <div className={`flex justify-between items-center px-6 py-4 border-b ${isDarkMode ? 'border-gray-700' : 'border-gray-100'}`}>
          <h3 className="text-base font-bold">Bulk Register / Update (CSV)</h3>
          <button
            onClick={onClose}
            className={`p-1.5 rounded-md transition-colors ${isDarkMode ? 'text-gray-400 hover:text-white hover:bg-gray-700' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100'}`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <p className={`text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}>
              Existing emails will be updated; new emails will be registered automatically.
            </p>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="shrink-0 text-xs font-bold text-orange-500 hover:text-orange-400 underline cursor-pointer"
            >
              Download Template
            </button>
          </div>

          <label
            className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-6 cursor-pointer transition-colors ${
              isDarkMode
                ? 'border-gray-600 hover:border-orange-500 bg-[#0f172a]/50'
                : 'border-gray-300 hover:border-orange-500 bg-gray-50'
            }`}
          >
            <svg className="w-8 h-8 text-orange-500 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
            </svg>
            <span className="text-sm font-semibold">
              {fileName ? fileName : 'Click to select a .csv file'}
            </span>
            <span className={`text-[11px] mt-1 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
              Columns: name, email, password, stream, section, admissionYear
            </span>
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleFileChange} />
          </label>

          {parsedRows.length > 0 && (
            <div className={`rounded-xl border p-3 text-xs ${isDarkMode ? 'bg-[#0f172a] border-gray-700' : 'bg-gray-50 border-gray-200'}`}>
              <p className="font-bold text-emerald-500 mb-2">
                Ready to sync {parsedRows.length} student{parsedRows.length > 1 ? 's' : ''}:
              </p>
              <div className="max-h-32 overflow-y-auto flex flex-col gap-1">
                {parsedRows.slice(0, 5).map((r, i) => (
                  <div key={i} className="flex justify-between gap-2 truncate">
                    <span className="font-semibold truncate">{r.name}</span>
                    <span className="opacity-70 truncate">
                      {r.stream || '—'} · {r.admissionYear || '—'} · {r.section || '—'}
                    </span>
                  </div>
                ))}
                {parsedRows.length > 5 && (
                  <p className="opacity-60 italic mt-1">...and {parsedRows.length - 5} more</p>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className={`px-4 py-2 text-sm font-medium rounded-lg border transition-colors ${
                isDarkMode ? 'border-gray-600 text-gray-300 hover:bg-gray-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'
              }`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={parsedRows.length === 0 || isUploading}
              onClick={handleUpload}
              className="bg-orange-600 hover:bg-orange-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold px-5 py-2 rounded-lg transition-colors shadow-sm"
            >
              {isUploading ? 'Syncing...' : `Sync ${parsedRows.length || ''} Students`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}