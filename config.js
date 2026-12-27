// ============================================================================
// config.js — single home for every business constant.
//
// WHY: The hackathon rules say all business logic (GST math, cancellation
// window, RTO date rules) must live on the BACKEND, never in frontend JS.
// Putting the numbers here means there is exactly one place to change them,
// and both the seed script and the future API routes import the same values.
// ============================================================================
module.exports = {
  // --- Money ---
  // All money is stored in the database as INTEGER PAISE (₹1 = 100 paise).
  // Example: ₹3,500 is stored as 350000. This avoids floating-point rounding
  // bugs in billing. The frontend divides by 100 only when displaying.
  GST_RATE: 0.18,               // 18% GST on the school's own fee
  EXTRA_LESSON_FEE_PAISE: 45000, // ₹450 per extra lesson

  // --- Cancellation rule ---
  MIN_CANCEL_HOURS: 3,          // cancel >= 3h before = free; < 3h = 1 lesson deducted

  // --- RTO / licence rules (PDF scene 4) ---
  RTO_LL_WAIT_DAYS: 30,         // learner's licence must be >= 30 days old before test
  LL_VALID_MONTHS: 6,           // learner's licence expires 6 months after issue

  // --- Operating hours ---
  LESSON_DAY_START: '06:00',    // lessons run 6 AM ...
  LESSON_DAY_END: '22:00',      // ... to 8 PM

  // --- School-local time for Phase 3 cancellation calculations ---
  // Pune/India does not observe daylight saving time: fixed UTC+05:30.
  SCHOOL_UTC_OFFSET_MINUTES: 5 * 60 + 30,

  // --- Login (change these with environment variables) ---
  ADMIN_USER: process.env.ADMIN_USER || 'admin',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'firstgear123',

  // --- Mock test ---
  MOCK_PASS_PERCENT: 70,

  // --- Server ---
  PORT: process.env.PORT || 3000,
};
