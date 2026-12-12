require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");
const InterviewCategory = require("../models/interview/InterviewCategory");
const InterviewQuestion = require("../models/interview/InterviewQuestion");
const InterviewAnswerRubric = require("../models/interview/InterviewAnswerRubric");
const InterviewTemplate = require("../models/interview/InterviewTemplate");
const interviewCategoryRepo = require("../repositories/interview/interviewCategoryRepository");

const QUESTIONS_10 = [
  {
    title: "Self Introduction & Technical Background",
    questionDescription:
      "Please introduce yourself, covering your educational background, your core Java and technical skills, a project you worked on, and your career goal.",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: {
      enabled: false,
      prompt: "",
      triggerCondition: "on_partial",
    },
    rubric: {
      referenceAnswer:
        "I am a computer science graduate skilled in core Java, Object-Oriented Programming, and SQL. During my coursework I built a backend project in Java, learned debugging and teamwork, and my goal is to contribute as a Java software engineer.",
      expectedKeywords: [
        "name",
        "graduate",
        "degree",
        "java",
        "skills",
        "project",
        "experience",
        "goal",
      ],
      keyConcepts: [
        {
          concept: "Educational Background & Identity",
          description: "Candidate introduces name, degree, college or academic background",
          weight: 3,
          required: true,
        },
        {
          concept: "Core Technical Skills & Project",
          description: "Mentions Java programming skills and a practical project or hands-on work",
          weight: 4,
          required: true,
        },
        {
          concept: "Career Goal & Communication Clarity",
          description: "States role interest or career objective clearly",
          weight: 3,
          required: false,
        },
      ],
      semanticEvaluationNotes:
        "Evaluate natural self-introduction clarity, mention of educational/technical background, Java/project experience, and career objective without penalizing accent or personal details.",
    },
  },
  {
    title: "JDK vs JRE vs JVM & Platform Independence",
    questionDescription:
      "Explain the roles of JDK, JRE, and JVM in Java, and describe why Java is considered platform-independent.",
    category: "Java Fundamentals",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: {
      enabled: true,
      prompt: "How does Java bytecode enable Write Once Run Anywhere across operating systems?",
      triggerCondition: "on_partial",
    },
    rubric: {
      referenceAnswer:
        "JVM (Java Virtual Machine) executes compiled Java bytecode. JRE (Java Runtime Environment) contains the JVM plus core runtime libraries needed to run Java applications. JDK (Java Development Kit) includes the JRE along with compiler (javac) and debugging tools. Because javac compiles source code into platform-neutral bytecode executed by OS-specific JVMs, Java achieves platform independence.",
      expectedKeywords: ["JDK", "JRE", "JVM", "bytecode", "javac", "compiler", "platform independent"],
      keyConcepts: [
        {
          concept: "JVM executes bytecode",
          description: "Java Virtual Machine runs bytecode and abstracts underlying OS hardware",
          weight: 3,
          required: true,
        },
        {
          concept: "JRE contains JVM and runtime libraries",
          description: "Java Runtime Environment bundles JVM with standard class libraries",
          weight: 3,
          required: true,
        },
        {
          concept: "JDK includes JRE and compiler tools",
          description: "Java Development Kit provides javac compiler, debugger, and JRE",
          weight: 4,
          required: true,
        },
      ],
    },
  },
  {
    title: "Primitive Data Types & Wrapper Classes",
    questionDescription:
      "What is the difference between primitive data types and non-primitive reference types in Java? Give examples and explain autoboxing.",
    category: "Java Fundamentals",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: { enabled: false, prompt: "", triggerCondition: "on_partial" },
    rubric: {
      referenceAnswer:
        "Primitive types like int, double, boolean, and char store raw values directly in memory and cannot be null. Non-primitive reference types like String, arrays, and Integer wrapper classes store object references on the heap and support methods. Autoboxing automatically converts a primitive to its wrapper object such as int to Integer, while unboxing reverses it.",
      expectedKeywords: ["primitive", "int", "boolean", "String", "reference", "wrapper", "autoboxing", "null"],
      keyConcepts: [
        {
          concept: "Primitive types store raw values",
          description: "Examples like int, double, char, boolean store values directly without methods",
          weight: 4,
          required: true,
        },
        {
          concept: "Non-primitive reference types and objects",
          description: "Classes, Strings, Arrays store references and can be null",
          weight: 3,
          required: true,
        },
        {
          concept: "Wrapper classes and autoboxing",
          description: "Automatic conversion between primitives like int and wrapper classes like Integer",
          weight: 3,
          required: false,
        },
      ],
    },
  },
  {
    title: "== Operator vs .equals() & String Immutability",
    questionDescription:
      "Explain the difference between the == operator and the .equals() method in Java, especially for Strings, and why String is immutable.",
    category: "Java Fundamentals",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: { enabled: false, prompt: "", triggerCondition: "on_partial" },
    rubric: {
      referenceAnswer:
        "In Java, == compares object memory references for reference types (and values for primitives), whereas .equals() compares the actual content/characters of two objects when overridden as in String. Strings are immutable for String Pool caching, security, and thread safety, so modifying a String creates a new object rather than changing the existing one.",
      expectedKeywords: ["==", "equals", "reference", "content", "String", "immutable", "String Pool"],
      keyConcepts: [
        {
          concept: "== compares memory references",
          description: "Reference equality checks whether two variables point to the same object address",
          weight: 3,
          required: true,
        },
        {
          concept: ".equals() compares object content",
          description: "Value comparison compares actual characters or state inside String objects",
          weight: 4,
          required: true,
        },
        {
          concept: "String immutability and String Pool",
          description: "Strings cannot be mutated once created, enabling safe String Pool sharing and thread safety",
          weight: 3,
          required: false,
        },
      ],
    },
  },
  {
    title: "static and final Keywords in Java",
    questionDescription:
      "What are the uses of the static and final keywords in Java? Explain how they apply to variables and methods.",
    category: "Java Fundamentals",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: { enabled: false, prompt: "", triggerCondition: "on_partial" },
    rubric: {
      referenceAnswer:
        "The static keyword belongs to the class rather than any individual object instance, so static variables share a single memory copy across all objects and static methods can be called using the class name without creating an object. The final keyword restricts modification: a final variable acts as a constant that cannot be reassigned, a final method cannot be overridden, and a final class cannot be inherited.",
      expectedKeywords: ["static", "final", "class", "shared", "constant", "override", "inherit"],
      keyConcepts: [
        {
          concept: "static belongs to the class and is shared",
          description: "Single copy shared across instances; accessible via class name without an object",
          weight: 4,
          required: true,
        },
        {
          concept: "final variable prevents reassignment",
          description: "Makes a variable constant once initialized",
          weight: 3,
          required: true,
        },
        {
          concept: "final methods and classes restrict inheritance/overriding",
          description: "final method cannot be overridden; final class cannot be subclassed",
          weight: 3,
          required: false,
        },
      ],
    },
  },
  {
    title: "Constructors vs Methods in Java",
    questionDescription:
      "What is a constructor in Java, how does it differ from a regular method, and what is constructor overloading?",
    category: "Object-Oriented Programming",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: { enabled: false, prompt: "", triggerCondition: "on_partial" },
    rubric: {
      referenceAnswer:
        "A constructor is a special block used to initialize a newly created object when the new keyword is called. Unlike regular methods, a constructor has the exact same name as the class and has no return type (not even void). Constructor overloading allows defining multiple constructors with different parameter lists to initialize objects in different ways.",
      expectedKeywords: ["constructor", "initialize", "new", "same name", "no return type", "overloading"],
      keyConcepts: [
        {
          concept: "Object initialization purpose",
          description: "Constructor runs automatically with new to initialize fields",
          weight: 4,
          required: true,
        },
        {
          concept: "Same class name and no return type",
          description: "Differs from methods because constructors share the class name and specify no return type",
          weight: 3,
          required: true,
        },
        {
          concept: "Constructor overloading",
          description: "Multiple constructors with different parameters in the same class",
          weight: 3,
          required: false,
        },
      ],
    },
  },
  {
    title: "Encapsulation & Inheritance Fundamentals",
    questionDescription:
      "Explain Encapsulation and Inheritance in Java with simple real-world or code examples.",
    category: "Object-Oriented Programming",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: { enabled: false, prompt: "", triggerCondition: "on_partial" },
    rubric: {
      referenceAnswer:
        "Encapsulation bundles data and methods inside a class and protects sensitive fields using private access modifiers with controlled getters and setters. Inheritance allows a child subclass to acquire properties and behaviors of a parent superclass using the extends keyword, promoting code reuse and hierarchical design.",
      expectedKeywords: ["encapsulation", "private", "getter", "setter", "inheritance", "extends", "reuse"],
      keyConcepts: [
        {
          concept: "Encapsulation hides data with private fields and getters/setters",
          description: "Protects internal state via access modifiers and public methods",
          weight: 4,
          required: true,
        },
        {
          concept: "Inheritance reuses code via extends",
          description: "Subclass inherits fields and methods from superclass using extends",
          weight: 4,
          required: true,
        },
        {
          concept: "Practical class example",
          description: "Simple example such as BankAccount private balance or Animal-Dog inheritance",
          weight: 2,
          required: false,
        },
      ],
    },
  },
  {
    title: "Polymorphism: Overloading vs Overriding",
    questionDescription:
      "Explain Polymorphism in Java, highlighting the difference between compile-time method overloading and runtime method overriding.",
    category: "Object-Oriented Programming",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: {
      enabled: true,
      prompt: "Give a short example of overloading and overriding in Java.",
      triggerCondition: "on_partial",
    },
    rubric: {
      referenceAnswer:
        "Polymorphism means one interface taking many forms. Compile-time polymorphism uses method overloading in the same class with the same method name and different parameter lists. Runtime polymorphism uses method overriding where a subclass provides its own implementation of a parent method with the same signature.",
      expectedKeywords: ["polymorphism", "many forms", "overloading", "overriding", "compile time", "runtime"],
      keyConcepts: [
        {
          concept: "Polymorphism means many forms",
          description: "Ability of a method or object reference to take multiple behaviors",
          weight: 3,
          required: true,
        },
        {
          concept: "Compile-time method overloading",
          description: "Same method name with different parameters resolved at compile time",
          weight: 4,
          required: true,
        },
        {
          concept: "Runtime method overriding",
          description: "Subclass redefines parent method with same signature resolved at runtime",
          weight: 3,
          required: true,
        },
      ],
    },
  },
  {
    title: "ArrayList vs LinkedList & HashMap Basics",
    questionDescription:
      "Compare ArrayList and LinkedList in Java, and explain why we use a HashMap.",
    category: "Java Collections",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: { enabled: false, prompt: "", triggerCondition: "on_partial" },
    rubric: {
      referenceAnswer:
        "ArrayList uses a dynamic array internally so random index access via get(i) is fast O(1), whereas insertions or deletions in the middle require shifting elements. LinkedList uses a doubly-linked list which makes middle insertions and deletions faster without shifting, while random index lookup is O(n). HashMap stores key-value pairs using hashing for average O(1) lookup by key.",
      expectedKeywords: ["ArrayList", "LinkedList", "HashMap", "array", "key", "value", "hashing"],
      keyConcepts: [
        {
          concept: "ArrayList dynamic array fast index lookup",
          description: "Backed by resizable array giving O(1) random access by index",
          weight: 4,
          required: true,
        },
        {
          concept: "LinkedList doubly-linked node insertion",
          description: "Stores nodes with pointers for O(1) insert/remove at known ends or middle",
          weight: 3,
          required: true,
        },
        {
          concept: "HashMap key-value O(1) hashing storage",
          description: "Stores unique keys mapped to values with fast lookup using hashCode and equals",
          weight: 3,
          required: false,
        },
      ],
    },
  },
  {
    title: "Exception Handling: Checked vs Unchecked & try-catch-finally",
    questionDescription:
      "What is the difference between checked and unchecked exceptions in Java, and what is the purpose of the finally block?",
    category: "Exception Handling",
    difficulty: "Easy",
    groupTag: "Basic Java",
    maxMarks: 10,
    expectedAnswerDurationSeconds: 120,
    followUpQuestion: { enabled: false, prompt: "", triggerCondition: "on_partial" },
    rubric: {
      referenceAnswer:
        "Checked exceptions such as IOException are verified by the compiler at compile time and must be handled with try-catch or declared using throws. Unchecked exceptions extend RuntimeException such as NullPointerException and occur at runtime without compile-time enforcement. The finally block always executes after try-catch to close resources cleanly (or try-with-resources handles AutoCloseable resources automatically).",
      expectedKeywords: ["checked", "unchecked", "compile time", "RuntimeException", "try", "catch", "finally"],
      keyConcepts: [
        {
          concept: "Checked exceptions verified at compile time",
          description: "Enforced by javac; e.g. IOException must be caught or declared with throws",
          weight: 4,
          required: true,
        },
        {
          concept: "Unchecked RuntimeException occurs at runtime",
          description: "Subclasses of RuntimeException such as NullPointerException or ArithmeticException",
          weight: 3,
          required: true,
        },
        {
          concept: "finally block guarantees cleanup execution",
          description: "Executes regardless of exception to close files/connections (or try-with-resources)",
          weight: 3,
          required: false,
        },
      ],
    },
  },
];

async function seedJava100Interview() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required.");
  }

  await mongoose.connect(process.env.MONGO_URI);
  await interviewCategoryRepo.ensureDefaultCategories();

  const adminUser =
    (await User.findOne({ role: "admin" }).lean()) ||
    (await User.findOne({ email: "coreadmin@secureexam.com" }).lean());
  const creatorEmail = (adminUser?.email || "coreadmin@secureexam.com").toLowerCase().trim();
  const creatorId = adminUser?._id || null;

  const sequenceItems = [];

  for (let i = 0; i < QUESTIONS_10.length; i += 1) {
    const item = QUESTIONS_10[i];
    await InterviewCategory.findOneAndUpdate(
      { name: item.category },
      {
        $setOnInsert: {
          name: item.category,
          description: `${item.category} technical interview category`,
          isDefault: true,
          createdBy: creatorEmail,
        },
      },
      { upsert: true, new: true }
    );

    const qDoc = await InterviewQuestion.findOneAndUpdate(
      { title: item.title },
      {
        $set: {
          title: item.title,
          questionDescription: item.questionDescription,
          category: item.category,
          difficulty: item.difficulty,
          groupTag: item.groupTag,
          maxMarks: item.maxMarks,
          expectedAnswerDurationSeconds: item.expectedAnswerDurationSeconds,
          followUpQuestion: item.followUpQuestion,
          isArchived: false,
          createdBy: creatorEmail,
          createdById: creatorId,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    await InterviewAnswerRubric.findOneAndUpdate(
      { questionId: qDoc._id },
      {
        $set: {
          questionId: qDoc._id,
          referenceAnswer: item.rubric.referenceAnswer,
          expectedKeywords: item.rubric.expectedKeywords,
          keyConcepts: item.rubric.keyConcepts,
          evaluationCriteria: {
            conceptualCorrectness: { weight: 30, guidance: "Core understanding of the concept." },
            technicalAccuracy: { weight: 30, guidance: "Correct technical terminology and behavior." },
            explanationClarity: { weight: 20, guidance: "Structured, understandable explanation." },
            completeness: { weight: 20, guidance: "Covers key parts and examples." },
          },
          evaluationMode: "semantic_rubric",
          semanticEvaluationNotes:
            item.rubric.semanticEvaluationNotes ||
            "Evaluate conceptual understanding, accuracy, clarity, and completeness semantically; accept valid paraphrased explanations.",
          rubricVersion: 2,
          updatedBy: creatorEmail,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    sequenceItems.push({
      questionId: qDoc._id,
      order: i + 1,
      groupName: item.groupTag,
      enableFollowUp: Boolean(item.followUpQuestion?.enabled),
      marksOverride: item.maxMarks,
    });
  }

  const totalMarks = sequenceItems.reduce((sum, s) => sum + Number(s.marksOverride || 10), 0);

  const template = await InterviewTemplate.findOneAndUpdate(
    { interviewCode: "JAVAHR01" },
    {
      $set: {
        title: "Basic Java & Self-Introduction Interview (100 Marks)",
        interviewCode: "JAVAHR01",
        description:
          "Structured 10-question assessment (1 Self Introduction + 9 Core Basic Java questions), evaluated semantically out of 100 marks.",
        category: "Java Fundamentals",
        totalDurationMinutes: 30,
        numberOfQuestions: sequenceItems.length,
        difficultyLevel: "Easy",
        allowedLanguage: "English",
        allowedLanguages: ["English"],
        totalMarks,
        passingMarks: 50,
        sequenceMode: "fixed",
        questionSequence: sequenceItems,
        allowFollowUpQuestions: true,
        allowQuestionSkip: false,
        maxAnswerDurationSeconds: 120,
        silenceTimeoutSeconds: 10,
        instructions:
          "Welcome! This interview contains 10 questions (1 Self Introduction + 9 Basic Java Fundamentals) totaling 100 marks. Listen carefully to Saru, speak clearly in English, and review your transcript before submitting each answer.",
        allowedAttempts: 3,
        isEnabled: true,
        allowCodeJoin: true,
        status: "published",
        createdBy: creatorEmail,
        createdById: creatorId,
      },
    },
    { upsert: true, new: true, runValidators: true }
  );

  console.log(
    JSON.stringify({
      seeded: true,
      interviewCode: template.interviewCode,
      title: template.title,
      questionCount: template.questionSequence.length,
      totalMarks: template.totalMarks,
      passingMarks: template.passingMarks,
    })
  );

  await mongoose.disconnect();
}

if (require.main === module) {
  seedJava100Interview().catch((err) => {
    console.error("Failed to seed Java 100-mark interview:", err);
    process.exit(1);
  });
}

module.exports = { seedJava100Interview, QUESTIONS_10 };
