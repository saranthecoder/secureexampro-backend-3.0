const AppError = require("../../utils/AppError");
const codingExamRepo = require("../../repositories/coding/codingExamRepository");
const codingAttemptRepo = require("../../repositories/coding/codingAttemptRepository");
const { aggregateAttemptScore } = require("./scoringEngine");

const CLIPBOARD_TYPES = new Set([
  "COPY_ATTEMPT",
  "PASTE_ATTEMPT",
  "CUT_ATTEMPT",
  "COPY_PASTE_ATTEMPT",
]);

const SHORTCUT_TYPES = new Set(["RESTRICTED_SHORTCUT", "DEVTOOLS_ATTEMPT", "OS_KEY_BLOCKED"]);

class ViolationService {
  /**
   * Centralized handler for recording candidate security events, evaluating
   * per-category + overall violation thresholds, and applying configured policy actions.
   */
  async recordCandidateViolation(attempt, dto, authUser) {
    if (!attempt) {
      throw new AppError("Examination attempt not found.", 404);
    }

    if (attempt.isTerminated || attempt.status === "terminated" || attempt.status === "submitted") {
      return { attempt, recorded: false };
    }

    const settings = await codingExamRepo.getSettings(attempt.examId);

    const violation = await codingAttemptRepo.createViolation({
      attemptId: attempt._id,
      examId: attempt.examId,
      candidateId: authUser?.id || attempt.candidateId || null,
      candidateEmail: authUser?.email || attempt.candidateEmail,
      violationType: dto.violationType,
      details: dto.details || "",
      severity: dto.severity || "medium",
      occurredAt: new Date(),
      clientTimestamp: dto.clientTimestamp ? new Date(dto.clientTimestamp) : null,
      environment: dto.environment || {},
      reviewStatus: "pending_review",
    });

    const inc = { violationCount: 1 };
    let nextTabSwitchCount = attempt.tabSwitchCount || 0;
    let nextFullscreenExitCount = attempt.fullscreenExitCount || 0;

    if (dto.violationType === "TAB_SWITCH" || dto.violationType === "WINDOW_BLUR") {
      inc.tabSwitchCount = 1;
      nextTabSwitchCount += 1;
    } else if (dto.violationType === "FULLSCREEN_EXIT") {
      inc.fullscreenExitCount = 1;
      nextFullscreenExitCount += 1;
    } else if (CLIPBOARD_TYPES.has(dto.violationType)) {
      inc.clipboardViolationCount = 1;
    } else if (SHORTCUT_TYPES.has(dto.violationType)) {
      inc.shortcutViolationCount = 1;
    }

    const nextTotalViolations = (attempt.violationCount || 0) + 1;

    const configuredExplicitAction = settings?.thresholdAction;
    const isExplicitNonBlockingPolicy =
      configuredExplicitAction === "warn" ||
      configuredExplicitAction === "flag_review" ||
      configuredExplicitAction === "auto_submit";

    const maxTabSwitches = Number(settings?.maxTabSwitches || 3);
    const maxFullscreenExits = Number(settings?.maxFullscreenExits || 3);
    const maxCombinedStrikes = Math.min(3, Math.max(1, maxTabSwitches), Math.max(1, maxFullscreenExits));
    const combinedStrikes = nextTabSwitchCount + nextFullscreenExitCount;
    const overallThreshold = Number(settings?.violationThreshold || 5);

    // Default policy terminates directly on threshold breach unless exam explicitly opted into another action
    let configuredAction = configuredExplicitAction || "disable_attempts";
    if (!configuredExplicitAction && settings?.autoDisqualifyOnMaxViolations) {
      configuredAction = "disable_attempts";
    }

    let thresholdBreached = false;
    let thresholdReason = "";

    if (dto.violationType === "RETURN_TIMEOUT") {
      thresholdBreached = true;
      configuredAction = "disable_attempts";
      thresholdReason =
        dto.details || "Candidate failed to return to fullscreen / exam tab within 5 seconds.";
    } else if (
      !isExplicitNonBlockingPolicy &&
      ["TAB_SWITCH", "WINDOW_BLUR", "FULLSCREEN_EXIT"].includes(dto.violationType) &&
      combinedStrikes >= maxCombinedStrikes
    ) {
      thresholdBreached = true;
      configuredAction = "disable_attempts";
      thresholdReason = `Fullscreen exit or tab-switch limit reached (${combinedStrikes}/${maxCombinedStrikes}). Direct termination enforced.`;
    } else if (
      (dto.violationType === "TAB_SWITCH" || (!isExplicitNonBlockingPolicy && dto.violationType === "WINDOW_BLUR")) &&
      nextTabSwitchCount >= maxTabSwitches
    ) {
      thresholdBreached = true;
      thresholdReason = `Tab switch events (${nextTabSwitchCount}) reached limit (${maxTabSwitches})`;
    } else if (dto.violationType === "FULLSCREEN_EXIT" && nextFullscreenExitCount >= maxFullscreenExits) {
      thresholdBreached = true;
      thresholdReason = `Fullscreen exit events (${nextFullscreenExitCount}) reached limit (${maxFullscreenExits})`;
    } else if (nextTotalViolations >= overallThreshold) {
      thresholdBreached = true;
      thresholdReason = `Total security events (${nextTotalViolations}) reached threshold (${overallThreshold})`;
    }

    const set = {};
    if (dto.environment && Object.keys(dto.environment).length > 0) {
      set.environmentInfo = {
        isKioskBrowser: Boolean(dto.environment.isKioskBrowser),
        kioskType: String(dto.environment.kioskType || ""),
        userAgent: String(dto.environment.userAgent || ""),
      };
    }

    let actionTaken = "none";
    let autoSubmitted = false;

    if (thresholdBreached) {
      actionTaken = configuredAction;
      set.thresholdActionTaken = configuredAction;

      if (configuredAction === "flag_review") {
        set.flaggedForReview = true;
        set.flagReason = thresholdReason;
      } else if (configuredAction === "disable_attempts") {
        set.flaggedForReview = true;
        set.flagReason = thresholdReason;
        set.attemptsDisabled = true;
        set.isTerminated = true;
        set.status = "terminated";
        set.terminationReason = thresholdReason;
        set.submittedAt = new Date();
      } else if (configuredAction === "auto_submit") {
        const subs = await codingAttemptRepo.findSubmissionsByAttempt(attempt._id);
        const totalScore = aggregateAttemptScore(subs, settings?.submissionAggregation || "best");
        set.flaggedForReview = true;
        set.flagReason = `Auto-submitted: ${thresholdReason}`;
        set.status = "submitted";
        set.submittedAt = new Date();
        set.totalScore = totalScore;
        autoSubmitted = true;
      } else {
        // "warn" — continue exam without terminating, increment counter & notify candidate
        set.thresholdActionTaken = "warn";
      }
    }

    const updatedAttempt = await codingAttemptRepo.applyViolationUpdate(attempt._id, { inc, set });

    const remainingOverall = Math.max(0, overallThreshold - nextTotalViolations);

    return {
      recorded: true,
      violation: violation.toObject(),
      violationCount: updatedAttempt.violationCount,
      tabSwitchCount: updatedAttempt.tabSwitchCount || 0,
      fullscreenExitCount: updatedAttempt.fullscreenExitCount || 0,
      thresholdBreached,
      actionTaken,
      thresholdReason,
      flaggedForReview: Boolean(updatedAttempt.flaggedForReview),
      attemptsDisabled: Boolean(updatedAttempt.attemptsDisabled),
      isTerminated: Boolean(updatedAttempt.isTerminated),
      autoSubmitted,
      status: updatedAttempt.status,
      remainingBeforeThreshold: remainingOverall,
    };
  }

  /**
   * Build neutral administrator Security Dashboard data (evidence timeline + candidate breakdown).
   */
  async getExamSecurityDashboard(examId) {
    const [exam, settings, attempts, violations] = await Promise.all([
      codingExamRepo.findById(examId),
      codingExamRepo.getSettings(examId),
      codingAttemptRepo.findAttemptsByExam(examId),
      codingAttemptRepo.findViolationsByExam(examId),
    ]);

    const breakdownByType = {};
    for (const v of violations) {
      breakdownByType[v.violationType] = (breakdownByType[v.violationType] || 0) + 1;
    }

    return {
      exam,
      settings,
      summary: {
        totalAttempts: attempts.length,
        flaggedCount: attempts.filter((a) => a.flaggedForReview).length,
        terminatedCount: attempts.filter((a) => a.isTerminated || a.attemptsDisabled).length,
        kioskCount: attempts.filter((a) => a.environmentInfo?.isKioskBrowser).length,
        totalEvents: violations.length,
        pendingReviewEvents: violations.filter((v) => v.reviewStatus === "pending_review").length,
        breakdownByType,
      },
      candidates: attempts,
      events: violations,
    };
  }

  async reviewViolation(violationId, { reviewStatus, reviewNotes }, adminUser, assertExamAccessFn) {
    const existing = await codingAttemptRepo.findViolationById(violationId);
    if (!existing) throw new AppError("Security event not found.", 404);

    await assertExamAccessFn(existing.examId, adminUser);

    const updated = await codingAttemptRepo.updateViolationById(violationId, {
      reviewStatus,
      reviewNotes: reviewNotes || "",
      reviewedBy: adminUser.id || null,
      reviewedAt: new Date(),
    });

    // If admin cleared all remaining violations on this attempt, clear flaggedForReview smoothly
    if (reviewStatus === "cleared") {
      const attemptViolations = await codingAttemptRepo.findViolationsByAttempt(existing.attemptId);
      const anyConfirmedOrPending = attemptViolations.some(
        (v) => v.reviewStatus === "confirmed_violation" || v.reviewStatus === "pending_review"
      );
      if (!anyConfirmedOrPending) {
        await codingAttemptRepo.updateAttemptById(existing.attemptId, {
          flaggedForReview: false,
          flagReason: "Reviewed and cleared by administrator",
        });
      }
    }

    return updated;
  }
}

module.exports = new ViolationService();
