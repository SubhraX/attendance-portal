import { useState, useEffect } from 'react';
import RegisterStudentModal from './RegisterStudentModal';
import StudentDetailsModal from './StudentDetailsModal';
import FacultyFilterBar from './components/FacultyFilterBar';
import StudentCard from './components/StudentCard';
import BulkUploadModal from './components/BulkUploadModal';
import { useTheme } from './ThemeContext';
import { useToast } from './ToastContext';

export const STREAM_SECTIONS = {
  "CSE": ["G", "H", "I", "J"],
  "CSE(AIML)": ["K"],
  "ECE": ["A", "B", "C", "D"],
  "EEE": ["E", "F"],
  "ME": ["R", "S"],
  "CE": ["M"],
  "PIE": ["L"],
  "Chemical": ["N", "O"],
  "BT": ["P"],
  "FET": ["Q"]
};
export const STREAMS = Object.keys(STREAM_SECTIONS);

export default function FacultyRecords() {
  const { isDarkMode } = useTheme();
  const { showToast } = useToast();

  // Data State
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filter & Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState({ stream: 'All Streams', year: 'All', section: 'All' });

  // Modal State
  const [showRegModal, setShowRegModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);

  useEffect(() => {
    fetchStudents();
  }, []);

  const fetchStudents = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch('https://attendance-portal-p2lp.onrender.com/api/auth/students', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) setStudents(data);
    } catch (error) {
      console.error("Error fetching students:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleExportSectionCSV = async (exportYear, exportMonth, filterOverride) => {
    const activeFilter = filterOverride || selectedFilter;
    const isWholeYear = exportMonth === 'all';
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    try {
      const token = localStorage.getItem('token');
      const params = new URLSearchParams({
        stream: activeFilter.stream,
        admissionYear: activeFilter.year,
        section: activeFilter.section,
        calYear: exportYear,
        calMonth: exportMonth
      });

      const res = await fetch(
        `https://attendance-portal-p2lp.onrender.com/api/attendance/export?${params.toString()}`,
        { headers: { 'Authorization': `Bearer ${token}` } }
      );
      const data = await res.json();

      if (!res.ok) {
        showToast(data.message || 'Export failed.');
        return;
      }

      const { students: list, attendanceMap } = data;
      if (!list || list.length === 0) {
        showToast('No students found for the selected filter.');
        return;
      }

      const esc = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
      const rows = [];

      if (isWholeYear) {
        rows.push([
          'Name', 'Email', 'Stream', 'Admission Year', 'Section',
          ...shortMonths,
          'Total Present', 'Total Absent', 'Attendance %'
        ]);

        for (const st of list) {
          const stMap = attendanceMap[st._id] || {};
          const monthlyPresent = Array(12).fill(0);
          const monthlyAbsent = Array(12).fill(0);

          Object.entries(stMap).forEach(([dateKey, status]) => {
            const mIdx = Number(dateKey.slice(5, 7)) - 1;
            if (mIdx >= 0 && mIdx < 12) {
              if (status === 'present') monthlyPresent[mIdx]++;
              else if (status === 'absent') monthlyAbsent[mIdx]++;
            }
          });

          const monthCells = shortMonths.map((_, mIdx) => {
            const p = monthlyPresent[mIdx];
            const total = p + monthlyAbsent[mIdx];
            return total > 0 ? `${p}/${total}` : '-';
          });

          const totalPresent = monthlyPresent.reduce((a, b) => a + b, 0);
          const totalAbsent = monthlyAbsent.reduce((a, b) => a + b, 0);
          const grandTotal = totalPresent + totalAbsent;
          const pct = grandTotal > 0 ? `${Math.round((totalPresent / grandTotal) * 100)}%` : '0%';

          rows.push([
            esc(st.name),
            esc(st.email),
            esc(st.stream || 'Unassigned'),
            esc(st.admissionYear || ''),
            esc(st.section || 'Unassigned'),
            ...monthCells,
            totalPresent,
            totalAbsent,
            pct
          ]);
        }
      } else {
        const daysInMonth = new Date(exportYear, exportMonth + 1, 0).getDate();
        const dayHeaders = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));

        rows.push([
          'Name', 'Email', 'Stream', 'Admission Year', 'Section',
          ...dayHeaders,
          'Present', 'Absent', 'Attendance %'
        ]);

        for (const st of list) {
          const stMap = attendanceMap[st._id] || {};
          let present = 0;
          let absent = 0;
          const dayCells = [];

          for (let d = 1; d <= daysInMonth; d++) {
            const key = `${exportYear}-${String(exportMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            const status = stMap[key];
            if (status === 'present') {
              dayCells.push('P');
              present++;
            } else if (status === 'absent') {
              dayCells.push('A');
              absent++;
            } else {
              dayCells.push('-');
            }
          }

          const total = present + absent;
          const pct = total > 0 ? `${Math.round((present / total) * 100)}%` : '0%';

          rows.push([
            esc(st.name),
            esc(st.email),
            esc(st.stream || 'Unassigned'),
            esc(st.admissionYear || ''),
            esc(st.section || 'Unassigned'),
            ...dayCells,
            present,
            absent,
            pct
          ]);
        }
      }

      const csvContent = rows.map((r) => r.join(',')).join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);

      const filterSlug = [
        activeFilter.stream.replace(/\s+/g, '_'),
        activeFilter.year !== 'All' ? activeFilter.year : null,
        activeFilter.section !== 'All' ? `Sec_${activeFilter.section}` : null
      ]
        .filter(Boolean)
        .join('_');

      const periodSlug = isWholeYear ? `Full_${exportYear}` : `${monthNames[exportMonth]}_${exportYear}`;

      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `${filterSlug}_${periodSlug}_Attendance.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 100);
      showToast(isWholeYear ? `${exportYear} yearly CSV downloaded!` : 'Monthly CSV downloaded!');
    } catch (err) {
      console.error('Export error:', err);
      showToast('Network error during export.');
    }
  };

  const filteredStudents = students.filter(s => {
    const matchesSearch = s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          s.email.toLowerCase().includes(searchQuery.toLowerCase());

    let matchesFilter = false;
    if (selectedFilter.stream === 'All Streams') {
      matchesFilter = true;
    } else {
      const isSameStream = s.stream === selectedFilter.stream;
      const isSameYear = selectedFilter.year === 'All' || Number(s.admissionYear) === Number(selectedFilter.year);
      const isSameSection = selectedFilter.section === 'All' || s.section === selectedFilter.section;
      matchesFilter = isSameStream && isSameYear && isSameSection;
    }

    return matchesSearch && matchesFilter;
  });

  return (
    <div className="w-full flex flex-col h-full relative z-10">

      <FacultyFilterBar
        students={students}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        selectedFilter={selectedFilter}
        setSelectedFilter={setSelectedFilter}
        setShowRegModal={setShowRegModal}
        setShowBulkModal={setShowBulkModal}
        onExportCSV={handleExportSectionCSV}
        isDarkMode={isDarkMode}
      />

      {loading ? (
        <div className={`flex-1 flex items-center justify-center font-bold text-sm ${isDarkMode ? 'text-gray-400' : 'text-orange-900/50'}`}>
          Loading data...
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4 pb-10">
          {filteredStudents.length === 0 ? (
            <div className={`col-span-full text-center py-10 border border-dashed rounded-2xl text-sm ${isDarkMode ? 'text-gray-500 border-white/20' : 'text-orange-900/50 font-medium border-orange-200'}`}>
              No students found.
            </div>
          ) : (
            filteredStudents.map((student, idx) => (
              <StudentCard
                key={student._id}
                student={student}
                index={idx}
                isDarkMode={isDarkMode}
                onClick={() => setSelectedStudent(student)}
              />
            ))
          )}
        </div>
      )}

      {showRegModal && (
        <RegisterStudentModal onClose={() => setShowRegModal(false)} onSuccess={fetchStudents} />
      )}

      {showBulkModal && (
        <BulkUploadModal onClose={() => setShowBulkModal(false)} onSuccess={fetchStudents} />
      )}

      {selectedStudent && (
        <StudentDetailsModal student={selectedStudent} onClose={() => setSelectedStudent(null)} onUpdate={fetchStudents} />
      )}
    </div>
  );
}