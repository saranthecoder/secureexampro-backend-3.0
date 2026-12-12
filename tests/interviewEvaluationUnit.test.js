const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  computeSemanticRubricEvaluation,
  validateAndSanitizeEvaluationPayload,
} = require("../src/services/interview/interviewEvaluationEngine");

describe("Phase 6 — AI Evaluation Engine Unit Verification", () => {
  const rubric = {
    referenceAnswer:
      "Method overloading in Java allows a class to define multiple methods with the same name but different parameter lists, resolved at compile time.",
    expectedKeywords: ["method overloading", "same name", "different parameters", "compile time", "example"],
    keyConcepts: [
      { concept: "Same Method Name Definition", description: "Multiple methods sharing one name inside a class", weight: 2, required: true },
      { concept: "Parameter Differences", description: "Different parameter count, types, or order", weight: 3, required: true },
      { concept: "Compile-time Resolution", description: "Static polymorphism resolved during compilation", weight: 2, required: false },
      { concept: "Valid Practical Example", description: "Example like add(int, int) vs add(double, double)", weight: 3, required: false },
    ],
    evaluationCriteria: {
      conceptualCorrectness: { weight: 30, guidance: "Definition of overloading." },
      technicalAccuracy: { weight: 30, guidance: "Parameter rules & compile-time resolution." },
      explanationClarity: { weight: 20, guidance: "Coherence." },
      completeness: { weight: 20, guidance: "Covers parameter variance and example." },
    },
    rubricVersion: 2,
  };

  const question = {
    title: "Method Overloading in Java",
    questionDescription: "Explain method overloading in Java with an example.",
  };

  it("scores correct, alternative valid, partial, incorrect, and keyword-spam answers accurately", () => {
    const allowedConcepts = new Set(rubric.keyConcepts.map((c) => c.concept));

    const correct = computeSemanticRubricEvaluation({
      question,
      rubric,
      maxMarks: 10,
      transcript:
        "Method overloading in Java means defining multiple methods with the same name inside a class that have different parameter counts, types, or order. It is resolved at compile time. For example add(int a, int b) and add(double a, double b).",
    });
    assert.ok(correct.awardedMarks >= 7.5 && correct.awardedMarks <= 10);
    assert.equal(correct.incorrectStatements.length, 0);
    assert.equal(correct.rubricVersion, 2);

    const altValid = computeSemanticRubricEvaluation({
      question,
      rubric,
      maxMarks: 10,
      transcript:
        "In Java, a programmer can declare several functions sharing an identical identifier inside one type as long as their input argument signatures vary in number or data type. The compiler binds the matching version statically during compilation, for instance suppose print(int x) and print(String s).",
    });
    assert.ok(altValid.awardedMarks >= 7.5, `Expected high marks for alternative wording, got ${altValid.awardedMarks}`);
    assert.equal(altValid.technicalCorrectnessStatus, "alternative_valid");
    assert.equal(altValid.missingConcepts.length, 0);

    const partial = computeSemanticRubricEvaluation({
      question,
      rubric,
      maxMarks: 10,
      transcript:
        "Method overloading allows writing two functions with the same name inside one class when they accept different parameter lists.",
    });
    assert.ok(partial.awardedMarks > 2 && partial.awardedMarks < 9.5);
    for (const mc of partial.missingConcepts) {
      assert.ok(allowedConcepts.has(mc), `Must not invent concepts: ${mc}`);
    }
    assert.ok(partial.constructiveFeedback.length > 10);

    const incorrect = computeSemanticRubricEvaluation({
      question,
      rubric,
      maxMarks: 10,
      transcript:
        "Method overloading happens at runtime using dynamic binding and works by only changing the return type while keeping the same parameter list.",
    });
    assert.equal(incorrect.technicalCorrectnessStatus, "incorrect");
    assert.ok(incorrect.incorrectStatements.length >= 1);
    assert.ok(incorrect.awardedMarks < 4.5);

    const keywordDump = computeSemanticRubricEvaluation({
      question,
      rubric,
      maxMarks: 10,
      transcript: "method overloading, same name, different parameters, compile time, example",
    });
    assert.equal(keywordDump.technicalCorrectnessStatus, "vague");
    assert.equal(keywordDump.needsHumanReview, true);
    assert.ok(keywordDump.awardedMarks <= 2.5);
  });

  it("clamps scores strictly to [0, maxMarks] and prevents invented concepts in structured payloads", () => {
    const sanitized = validateAndSanitizeEvaluationPayload({
      question,
      rubric,
      maxMarks: 10,
      transcript: "test response",
      rawEval: {
        conceptualUnderstandingScore: 15,
        technicalCorrectnessScore: -4,
        explanationClarityScore: 8,
        completenessScore: 7,
        awardedMarks: 250,
        conceptsCorrectlyExplained: ["Same Method Name Definition", "Invented Concept"],
        missingConcepts: ["Another Invented Concept"],
        constructiveFeedback: "Good explanation of method names.",
      },
    });
    assert.equal(sanitized.awardedMarks, 10);
    assert.equal(sanitized.conceptualCorrectnessScore, 10);
    assert.equal(sanitized.technicalAccuracyScore, 0);
    assert.ok(!sanitized.matchedConcepts.includes("Invented Concept"));
    assert.ok(!sanitized.missingConcepts.includes("Another Invented Concept"));
  });

  it("evaluates Self Introduction and JDK/JRE/JVM Basic Java answers fairly toward 100-mark papers", () => {
    const { QUESTIONS_10 } = require("../src/migrations/seedJava100Interview");
    assert.equal(QUESTIONS_10.length, 10);
    assert.equal(
      QUESTIONS_10.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0),
      100
    );

    const introQ = QUESTIONS_10[0];
    const introEval = computeSemanticRubricEvaluation({
      question: introQ,
      rubric: introQ.rubric,
      maxMarks: introQ.maxMarks,
      transcript:
        "Hello, my name is Arun. I am a computer science graduate skilled in core Java and SQL. I built a library management project in Java and my career goal is to work as a Java backend engineer.",
    });
    assert.ok(introEval.awardedMarks >= 7.5, `Expected strong Self-Intro score, got ${introEval.awardedMarks}`);
    assert.equal(introEval.incorrectStatements.length, 0);

    const jdkQ = QUESTIONS_10[1];
    const jdkEval = computeSemanticRubricEvaluation({
      question: jdkQ,
      rubric: jdkQ.rubric,
      maxMarks: jdkQ.maxMarks,
      transcript:
        "JVM executes Java bytecode to make Java platform independent. JRE contains the JVM along with runtime libraries, while JDK contains the JRE plus javac compiler and developer tools.",
    });
    assert.ok(jdkEval.awardedMarks >= 7.5, `Expected strong JDK/JRE/JVM score, got ${jdkEval.awardedMarks}`);
    assert.equal(jdkEval.missingConcepts.length, 0);
  });
});
