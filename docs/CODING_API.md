# Secure Exam Pro — Coding Assessment Module API Reference

Base URL: `/api/coding`

All `/admin/*` and `/candidate/*` endpoints require `Authorization: Bearer <token>` issued by `POST /api/coding/auth/token`.

---

## 1. Authentication

### `POST /api/coding/auth/token`
Reuses existing `User` accounts (`admin`, `examiner`, `student`) and returns a signed HS256 JWT (12-hour TTL).

* **Admin/Examiner Request:**
  ```json
  { "email": "examiner@college.edu", "password": "secret" }
  ```
* **Student Request:**
  ```json
  { "registerId": "23691A3343", "pin": "123456" }
  ```
* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "token": "<jwt>",
    "user": { "id": "...", "name": "...", "email": "...", "role": "student" }
  }
  ```

---

## 2. Admin & Examiner APIs (`admin` | `examiner`)

Examiners can only inspect/modify examinations they created (`createdBy`); `admin` has full visibility.

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/admin/exams` | Create coding exam (`title`, `examCode`, `durationMinutes`, `startTime`, `endTime`, `status`, optional `settings`). |
| `GET` | `/admin/exams` | List coding exams. |
| `GET` | `/admin/exams/:examId` | Get exam, questions, sample + hidden test cases, and settings. |
| `PUT` | `/admin/exams/:examId` | Update exam metadata, schedule, or status (`draft` \| `published` \| `archived`). |
| `DELETE` | `/admin/exams/:examId` | Delete exam (returns `409 Conflict` if any candidate attempts exist). |
| `POST` | `/admin/questions/import-leetcode` | Import public problem metadata from a `leetcode.com/problems/<slug>/` URL (never accesses hidden cases or auth-gated content). |
| `POST` | `/admin/questions` | Create a standalone reusable Question Bank problem with optional `testCases[]`. |
| `GET` | `/admin/questions` | Search & filter Question Bank (`?search=&difficulty=&topic=&includeArchived=true`). |
| `GET` | `/admin/questions/:questionId` | Get full question details, all test cases, and Java readiness validation. |
| `PATCH` | `/admin/questions/:questionId/archive` | Archive or restore a coding question (`{ isArchived: true \| false }`). |
| `POST` | `/admin/exams/:examId/questions/attach` | Validate and attach/reuse Question Bank questions onto a coding exam. |
| `POST` | `/admin/questions/:questionId/test-cases` | Add `sample`, `visible`, or `hidden` test cases (`{ testCases: [...] }`). |
| `PUT` | `/admin/test-cases/:testCaseId` | Update an existing test case (`input`, `expectedOutput`, `visibility`, `weightage`). |
| `DELETE` | `/admin/test-cases/:testCaseId` | Delete a test case. |
| `POST` | `/admin/exams/:examId/questions` | Add a coding question (`title`, `problemStatement`, `difficulty`, `topicTags`, `timeLimitMs`, `memoryLimitMb`, `allowedLanguages`, `starterTemplates`, `maxMarks`). |
| `PUT` | `/admin/questions/:questionId` | Update an existing coding question and recalculate exam `totalMarks`. |
| `POST` | `/admin/questions/:questionId/test-cases/sample` | Add one or an array (`{ testCases: [...] }`) of sample test cases (`isHidden: false`). |
| `POST` | `/admin/questions/:questionId/test-cases/hidden` | Add one or an array (`{ testCases: [...] }`) of hidden test cases (`isHidden: true`). |
| `GET` | `/admin/questions/:questionId/test-cases` | Retrieve all test cases (sample + hidden). |
| `POST` | `/admin/exams/:examId/assign` | Assign exam to `{ candidateEmails, registerIds, batches }`. |
| `PUT` | `/admin/exams/:examId/settings` | Configure `CodingExamSettings` (languages, proctoring, `scoringMode`, `submissionAggregation`, `maxSubmissionsPerQuestion`, `outputComparison`). |
| `GET` | `/admin/exams/:examId/attempts` | List candidate attempts, scores, and violation counts. |
| `GET` | `/admin/exams/:examId/security` | Security Audit Dashboard: returns candidate violation breakdowns, kiosk/SEB metadata, and full chronological timeline of `ExamViolation` events. |
| `GET` | `/admin/attempts/:attemptId/violations` | Inspect security violations for an attempt. |
| `PATCH` | `/admin/violations/:violationId/review` | Update review status (`pending_review` \| `acknowledged` \| `cleared` \| `confirmed_violation`) and `reviewNotes` for an event. |
| `GET` | `/admin/reports/overview` | Admin Dashboard KPIs, filtered candidate results, question analytics, and security reports (`?examId=&batch=&search=&dateFrom=&dateTo=&resultStatus=&minScore=&maxScore=`). |
| `GET` | `/admin/reports/attempts/:attemptId` | Candidate Detailed Report with final source code, submission history, CE/RE outputs, execution timing/memory, hidden test results, and violations. |
| `GET` | `/admin/reports/export` | Export filtered `candidates`, `questions`, or `security` report as `text/csv` attachment (`?reportType=...`). |
| `GET` | `/admin/students` | List assignable registered student accounts for exam assignment. |
| `GET` | `/admin/exams/:examId/live-monitor` | Real-time attendance snapshot (`online_active`, `idle_or_offline`, `submitted`, `terminated`, `not_started`), current question, live timer, score, and violation counters. |
| `POST` | `/admin/attempts/:attemptId/proctor-action` | Live proctor intervention (`{ action: "force_submit" \| "terminate" \| "clear_flag", reason }`). |
| `POST` | `/admin/run` | Compile & execute code (`{ language, sourceCode, stdin }`) via Judge0 / isolated sandbox. |

---

## 3. Candidate APIs (`student` | `admin`)

All candidate endpoints enforce assignment validation, `published` status, `startTime <= now <= endTime`, attempt ownership, and non-terminated/non-submitted status.

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/candidate/exams` | Retrieve assigned published coding exams with current `attemptStatus`. |
| `POST` | `/candidate/exams/:examId/start` | Start or resume `CandidateCodingAttempt` within the active time window, returning `serverTime`, `remainingSeconds`, and enforcing optional `x-exam-session-id` concurrent session lock (`forceTakeover: true` to reclaim). |
| `GET` | `/candidate/exams/:examId/questions` | Retrieve questions, settings, saved drafts, `lastActiveQuestionId`, `serverTime`, `remainingSeconds`, and **only non-hidden sample test cases**. |
| `GET` | `/candidate/attempts/:attemptId/heartbeat` | Synchronize server clock (`serverTime`, `remainingSeconds`), validate session lock, and automatically evaluate/finalize the attempt if the deadline has expired. |
| `PUT` | `/candidate/attempts/:attemptId/save-code` | Autosave source code draft and current active question (`{ questionId, currentQuestionId, language, sourceCode }`) for an active attempt. |
| `POST` | `/candidate/attempts/:attemptId/run` | Compile & execute code (`{ questionId, language, sourceCode, stdin }`) via Judge0 or isolated JDK 21 sandbox, auto-saving draft & recording run telemetry. |
| `POST` | `/candidate/attempts/:attemptId/submissions` | Execute the 11-step server-side evaluation workflow (`{ questionId, language, sourceCode, submissionType }`) against all visible + hidden test cases and return `{ success, submission, results, summary }`. Client-supplied scores/verdicts are ignored. |
| `GET` | `/candidate/attempts/:attemptId/submissions` | List candidate's previous submissions for the attempt (optional `?questionId=...`). |
| `GET` | `/candidate/submissions/:submissionId/results` | Retrieve submission + results. Hidden test cases redact `actualOutput`, `errorOutput`, `input`, and `expectedOutput` for candidates. |
| `POST` | `/candidate/attempts/:attemptId/violations` | Record a security event (`TAB_SWITCH`, `FULLSCREEN_EXIT`, `COPY_ATTEMPT`, `PASTE_ATTEMPT`, `CUT_ATTEMPT`, `RESTRICTED_SHORTCUT`, `WINDOW_BLUR`, `SUSPICIOUS_ACTIVITY`) via centralized `ViolationService` and apply configured `thresholdAction`. |
| `POST` | `/candidate/attempts/:attemptId/finish` | Idempotently finalize attempt (`{ isAuto }`), evaluate pending drafts when `isAuto` or expired per exam policy, lock further edits, and compute server-side `totalScore` using configured `submissionAggregation`. |

---

## 4. Phase 6 Evaluation Engine & Scoring Configuration

### Supported Verdicts
- `AC` (Accepted), `WA` (Wrong Answer), `CE` (Compilation Error), `RE` (Runtime Error), `TLE` (Time Limit Exceeded), `MLE` (Memory Limit Exceeded), `IE` (Internal Error).

### `PUT /admin/exams/:examId/settings` — Evaluation Fields
```json
{
  "scoringMode": "weighted | partial_equal | all_or_nothing",
  "submissionAggregation": "best | last",
  "maxSubmissionsPerQuestion": 0,
  "outputComparison": {
    "mode": "standard | strict | ignore_whitespace | case_insensitive",
    "ignoreTrailingSpaces": true,
    "ignoreTrailingNewlines": true,
    "normalizeCarriageReturn": true
  }
}
```
* **`scoringMode`**:
  * `weighted`: Each passed test case earns proportional weight up to `question.maxMarks`; failed test cases earn `0`.
  * `partial_equal`: Equal marks per test case (`round(maxMarks * passed / total, 2)`), awarding `0` for failed cases (e.g., 8/10 passed on 10-mark problem = `8`).
  * `all_or_nothing`: Full `maxMarks` only when all test cases pass; `0` otherwise.
* **`submissionAggregation`**: `best` uses each question's highest-scoring submission toward `attempt.totalScore`; `last` uses the latest submission.
* **`maxSubmissionsPerQuestion`**: `0` allows unlimited submissions; positive integers enforce a per-question cap (`403` when exceeded).

### `POST /candidate/attempts/:attemptId/submissions` — Summary Response
```json
{
  "summary": {
    "verdict": "AC",
    "verdictLabel": "Accepted",
    "totalTestCases": 10,
    "passedTestCases": 10,
    "failedTestCases": 0,
    "scoreAwarded": 10,
    "maxMarks": 10,
    "executionTimeMs": 145,
    "memoryKb": 32400
  }
}
```
Hidden test case entries never expose `input`, `expectedOutput`, `actualOutput`, or `errorOutput` to candidates.

---

## 5. Phase 7 Corporate Examination Security Controls

### Supported Security Event Types
- `TAB_SWITCH`, `FULLSCREEN_EXIT`, `COPY_ATTEMPT`, `PASTE_ATTEMPT`, `CUT_ATTEMPT`, `RESTRICTED_SHORTCUT`, `WINDOW_BLUR`, `SUSPICIOUS_ACTIVITY`

### `PUT /admin/exams/:examId/settings` — Security Policy Fields
```json
{
  "enableFullscreen": true,
  "requireFullscreenBeforeStart": true,
  "enableTabSwitchDetection": true,
  "maxTabSwitches": 3,
  "maxFullscreenExits": 3,
  "violationThreshold": 5,
  "thresholdAction": "warn | flag_review | disable_attempts | auto_submit",
  "enableDevToolsMonitoring": true,
  "clipboardRestrictions": {
    "disableCopyQuestion": true,
    "disablePasteExternal": true,
    "disableCutCode": true,
    "logRestrictedAttempts": true
  },
  "keyboardRestrictions": {
    "enabled": true,
    "blockCopyShortcut": true,
    "blockPasteShortcut": true,
    "blockCutShortcut": true,
    "blockSelectAll": false,
    "blockInspectShortcuts": true,
    "blockSavePrint": true
  },
  "kioskMode": {
    "allowSafeExamBrowser": true,
    "requireManagedKiosk": false
  }
}
```
* **`thresholdAction`**:
  * `warn`: Records event and warns candidate without terminating or disqualifying.
  * `flag_review`: Marks candidate `flaggedForReview: true` with timestamps and environment metadata for neutral administrator review.
  * `disable_attempts`: Sets `attemptsDisabled: true` and `status: "terminated"`, preventing further code edits/submissions.
  * `auto_submit`: Automatically computes `totalScore` server-side and finalizes `status: "submitted"`.
