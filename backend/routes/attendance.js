const express = require('express');
const crypto = require('crypto');
const { protect, instructorOnly } = require('../middleware/authMiddleware');
const Attendance = require('../models/Attendance');

const router = express.Router();
global.activeSessions = {}; 
let lockedCampusIP = null; 

// Lock Network Route
router.post('/lock-network', protect, instructorOnly, (req, res) => {
  const rawIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  lockedCampusIP = rawIP.split(',')[0].trim();
  res.json({ message: 'Network locked successfully', ip: lockedCampusIP });
});

// Unlock Network Route
router.post('/unlock-network', protect, instructorOnly, (req, res) => {
  lockedCampusIP = null;
  res.json({ message: 'Network unlocked. Attendance can now be marked from any IP.' });
});

// Start Session
router.post('/start', protect, instructorOnly, (req, res) => {
  const { classId, qrDuration } = req.body;
  if (!classId) return res.status(400).json({ message: 'classId is required' });

  const durationMs = (qrDuration || 30) * 1000;
  const token = crypto.randomBytes(16).toString('hex');
  const expiresAt = Date.now() + durationMs; 

  global.activeSessions[classId] = { 
    currentToken: token, 
    expiresAt,
    instructorIP: req.headers['x-forwarded-for'] ? req.headers['x-forwarded-for'].split(',')[0].trim() : req.socket.remoteAddress,
    markedStudents: new Set() 
  };

  res.status(200).json({ message: 'Session started', token, expiresAt });
});

// Securely rotate the QR token
router.post('/rotate', protect, instructorOnly, (req, res) => {
  const { classId, qrDuration } = req.body;
  const session = global.activeSessions[classId];

  if (!session) return res.status(400).json({ message: 'No active session found.' });

  const durationMs = (qrDuration || 30) * 1000;
  
  session.currentToken = crypto.randomBytes(16).toString('hex');
  session.expiresAt = Date.now() + durationMs;

  res.status(200).json({ token: session.currentToken, expiresAt: session.expiresAt });
});

// Mark Attendance
router.post('/mark', protect, async (req, res) => {
  const { classId, scannedToken } = req.body;
  
  if (!classId || !scannedToken) {
    return res.status(400).json({ message: 'Missing classId or token' });
  }

  const session = global.activeSessions[classId];

  if (!session) {
    return res.status(400).json({ message: 'No active attendance session for this class' });
  }

  const studentIdStr = req.user._id.toString();
  if (session.markedStudents.has(studentIdStr)) {
    return res.status(400).json({ message: 'Attendance already marked for this session' });
  }

  if (scannedToken !== session.currentToken || Date.now() > session.expiresAt) {
    return res.status(400).json({ message: 'Invalid or expired QR code' });
  }

  if (lockedCampusIP) {
    const studentRawIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const studentIP = studentRawIP.split(',')[0].trim();
    
    if (studentIP !== lockedCampusIP && studentIP !== '::1' && studentIP !== '127.0.0.1') {
      return res.status(403).json({ message: 'Access Denied: You must be connected to the campus Wi-Fi to mark attendance.' });
    }
  }

  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    let record = await Attendance.findOne({
      student: req.user._id,
      createdAt: { $gte: startOfDay, $lte: endOfDay }
    });

    const studentIP = req.headers['x-forwarded-for'] ? req.headers['x-forwarded-for'].split(',')[0].trim() : req.socket.remoteAddress;

    if (record) {
      record.sessionToken = scannedToken;
      record.status = 'present';
      record.ipAddress = studentIP;
      await record.save();
    } else {
      record = await Attendance.create({
        student: req.user._id,
        sessionToken: scannedToken,
        status: 'present',
        ipAddress: studentIP
      });
    }

    session.markedStudents.add(studentIdStr);

    if (global.facultySockets && global.facultySockets[classId]) {
      global.facultySockets[classId].send(JSON.stringify({
        type: 'STUDENT_MARKED',
        student: {
          name: req.user.name, 
          email: req.user.email
        }
      }));
    }

    res.status(200).json({ message: 'Attendance marked successfully', record });
  } catch (error) {
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Get Attendance History (Faculty Only)
router.get('/history', protect, instructorOnly, async (req, res) => {
  try {
    const { date, classId } = req.query;
    let filter = {};

    if (date) {
      const startDate = new Date(date);
      startDate.setHours(0, 0, 0, 0);
      
      const endDate = new Date(date);
      endDate.setHours(23, 59, 59, 999);
      
      filter.createdAt = { $gte: startDate, $lte: endDate };
    }
    
    const records = await Attendance.find(filter)
      .populate('student', 'name email deviceId')
      .sort({ createdAt: -1 });

    res.status(200).json({ 
      count: records.length, 
      records 
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching history', error: error.message });
  }
});

// Export Section / Filtered Attendance Data for a Month or Full Year (Faculty Only)
router.get('/export', protect, instructorOnly, async (req, res) => {
  try {
    const { stream, admissionYear, section, calYear, calMonth } = req.query;

    const year = Number(calYear) || new Date().getFullYear();
    const isWholeYear = calMonth === 'all';
    const month = !isWholeYear && calMonth !== undefined ? Number(calMonth) : new Date().getMonth(); // 0-indexed

    const studentQuery = { role: 'student' };
    if (stream && stream !== 'All Streams') studentQuery.stream = stream;
    if (admissionYear && admissionYear !== 'All') studentQuery.admissionYear = Number(admissionYear);
    if (section && section !== 'All') studentQuery.section = section;

    const User = require('../models/User');
    const students = await User.find(studentQuery)
      .select('name email stream section admissionYear')
      .sort({ name: 1 });

    const studentIds = students.map(s => s._id);

    const startDate = isWholeYear
      ? new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0))
      : new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));

    const endDate = isWholeYear
      ? new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999))
      : new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999));

    const records = await Attendance.find({
      student: { $in: studentIds },
      createdAt: { $gte: startDate, $lte: endDate }
    });

    // Build lookup: { [studentId]: { "YYYY-MM-DD": "present" | "absent" } }
    const attendanceMap = {};
    for (const rec of records) {
      const sid = String(rec.student);
      if (!attendanceMap[sid]) attendanceMap[sid] = {};

      const dateObj = rec.createdAt || rec.date;
      if (dateObj) {
        const dateKey = new Date(dateObj).toISOString().slice(0, 10);
        attendanceMap[sid][dateKey] = rec.status;
      }
    }

    res.status(200).json({ students, attendanceMap });
  } catch (error) {
    res.status(500).json({ message: 'Failed to export attendance', error: error.message });
  }
});

// Get specific student's attendance for the calendar (Faculty Only)
router.get('/student/:id', protect, instructorOnly, async (req, res) => {
  try {
    const records = await Attendance.find({ student: req.params.id }).sort({ createdAt: 1 });
    res.status(200).json(records);
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching student attendance', error: error.message });
  }
});

// NEW: Get logged-in student's OWN attendance (Student Panel)
router.get('/my-records', protect, async (req, res) => {
  try {
    const records = await Attendance.find({ student: req.user._id }).sort({ createdAt: 1 });
    res.status(200).json(records);
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching your attendance', error: error.message });
  }
});

// Stop Session and Mark Absentees 
router.post('/stop', protect, instructorOnly, async (req, res) => {
  const { classId } = req.body;
  const session = global.activeSessions[classId];

  if (!session) return res.status(400).json({ message: 'No active session found.' });

  try {
    const User = require('../models/User');
    const allStudents = await User.find({ role: 'student' });

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const todayRecords = await Attendance.find({
      createdAt: { $gte: startOfDay, $lte: endOfDay }
    });
    const todayStudentIds = new Set(todayRecords.map(r => r.student.toString()));

    const absentRecords = [];
    
    allStudents.forEach(student => {
      if (!session.markedStudents.has(student._id.toString()) && !todayStudentIds.has(student._id.toString())) {
        absentRecords.push({
          student: student._id,
          sessionToken: 'MISSED',
          status: 'absent'
        });
      }
    });

    if (absentRecords.length > 0) {
      await Attendance.insertMany(absentRecords);
    }

    delete global.activeSessions[classId];
    res.status(200).json({ message: 'Session stopped and absences recorded.' });
  } catch (error) {
    res.status(500).json({ message: 'Server error stopping session', error: error.message });
  }
});

// Delete ONLY a specific student's attendance records
router.delete('/student/:id/records', protect, instructorOnly, async (req, res) => {
  try {
    await Attendance.deleteMany({ student: req.params.id });
    res.status(200).json({ message: 'Attendance records deleted successfully.' });
  } catch (error) {
    res.status(500).json({ message: 'Server error deleting attendance', error: error.message });
  }
});

// Manual override for a specific day's attendance
router.post('/student/:id/manual', protect, instructorOnly, async (req, res) => {
  try {
    const { date, status } = req.body;
    if (!date || !status) return res.status(400).json({ message: 'Date and status required' });

    const targetDate = new Date(date);
    const startOfDay = new Date(targetDate.setHours(0, 0, 0, 0));
    const endOfDay = new Date(targetDate.setHours(23, 59, 59, 999));

    let record = await Attendance.findOne({
      student: req.params.id,
      createdAt: { $gte: startOfDay, $lte: endOfDay }
    });

    if (status === 'clear') {
      if (record) {
        await Attendance.deleteOne({ _id: record._id });
      }
      return res.status(200).json({ message: 'Attendance cleared for date' });
    }

    const uniqueSafeToken = `MANUAL_${date}_${Date.now()}`;

    if (record) {
      record.status = status;
      record.sessionToken = uniqueSafeToken;
      await record.save();
    } else {
      const midDay = new Date(date + 'T12:00:00Z');
      record = await Attendance.create({
        student: req.params.id,
        sessionToken: uniqueSafeToken,
        status: status,
        ipAddress: 'MANUAL_OVERRIDE',
        createdAt: midDay,
        date: midDay 
      });
    }
    
    res.status(200).json({ message: 'Attendance updated manually', record });
  } catch (error) {
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

module.exports = router;