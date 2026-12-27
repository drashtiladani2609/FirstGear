// Adds 350 dummy learners, each with 3 completed lessons and ratings.
// Run once with:  npm run seed:bulk
const { initDb } = require('./database');
const { todayStr, addDaysStr, timeAfter } = require('./helpers');

const db = initDb();

const already = db.prepare("SELECT COUNT(*) AS n FROM learners WHERE email LIKE '%@bulk.example.com'").get().n;
if (already > 0) {
  console.log('Dummy data is already there. Nothing added.');
  process.exit(0);
}

const firstNames = ['Aarav', 'Diya', 'Rohan', 'Sneha', 'Kabir', 'Meera', 'Arjun', 'Isha', 'Vivaan', 'Anika',
  'Aditya', 'Priya', 'Karan', 'Neha', 'Yash', 'Pooja', 'Rahul', 'Sara', 'Om', 'Tanvi'];
const lastNames = ['Sharma', 'Patil', 'Kulkarni', 'Joshi', 'Deshmukh', 'Pawar', 'Shinde', 'Jadhav', 'Rao', 'Khan',
  'Mehta', 'Nair', 'Verma', 'Desai', 'Gupta', 'More', 'Chavan', 'Iyer'];

const courses = db.prepare("SELECT * FROM courses WHERE code IN ('TW','CL','C+L') ORDER BY id").all();
const instructors = db.prepare('SELECT * FROM instructors WHERE active = 1 ORDER BY id').all();
const cars = db.prepare("SELECT * FROM vehicles WHERE vehicle_type = 'Car' AND status = 'Active' ORDER BY id").all();
const scooters = db.prepare("SELECT * FROM vehicles WHERE vehicle_type = 'Scooter' AND status = 'Active' ORDER BY id").all();

const addLearner = db.prepare(`
  INSERT INTO learners (full_name, phone, email, address, course_id, join_date, total_lessons,
    lessons_completed, lessons_remaining, assigned_instructor_id, assigned_vehicle_id, status)
  VALUES (?, ?, ?, 'Pune', ?, ?, ?, 3, ?, ?, ?, 'Enrolled')`);
const addLesson = db.prepare(`
  INSERT INTO lessons (learner_id, course_id, instructor_id, vehicle_id, lesson_date,
    start_time, end_time, status)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'Completed')`);
const addRating = db.prepare(`
  INSERT INTO lesson_progress_notes (lesson_id, learner_id, instructor_id,
    steering_rating, reverse_parking_rating, hill_start_rating, notes)
  VALUES (?, ?, ?, ?, ?, ?, 'Dummy practice note')`);

const today = todayStr();
const lessonCount = {};                       // lessons given so far, per instructor
const random = () => 2 + Math.floor(Math.random() * 4);   // rating from 2 to 5

db.transaction(() => {
  for (let i = 0; i < 350; i++) {
    const course = courses[i % courses.length];
    const k = i % instructors.length;
    const instructor = instructors[k];
    // Instructors in the same shift get different vehicles, so nothing clashes.
    const sameShift = instructors.filter((x) => x.shift_start === instructor.shift_start);
    const fleet = course.vehicle_type === 'Car' ? cars : scooters;
    const vehicle = fleet[sameShift.indexOf(instructor) % fleet.length];

    const name = `${firstNames[i % firstNames.length]} ${lastNames[i % lastNames.length]}`;
    const learnerId = addLearner.run(
      name, `90000 ${String(10000 + i)}`, `learner${i}@bulk.example.com`,
      course.id, addDaysStr(today, -30), course.total_lessons, course.total_lessons - 3,
      instructor.id, vehicle.id,
    ).lastInsertRowid;

    for (let j = 0; j < 3; j++) {
      // 8 one-hour slots a day per instructor, going back from 2 days ago.
      const n = lessonCount[instructor.id] || 0;
      lessonCount[instructor.id] = n + 1;
      const date = addDaysStr(today, -2 - Math.floor(n / 8));
      const start = timeAfter(instructor.shift_start, (n % 8) * 60);
      const lessonId = addLesson.run(
        learnerId, course.id, instructor.id, vehicle.id,
        date, start, timeAfter(start, course.lesson_minutes),
      ).lastInsertRowid;
      addRating.run(lessonId, learnerId, instructor.id, random(), random(), random());
    }
  }
})();

console.log('Added 350 learners, 1050 lessons and 1050 ratings.');
