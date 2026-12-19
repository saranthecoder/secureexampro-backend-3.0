require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");
const InterviewQuestion = require("../models/interview/InterviewQuestion");
const InterviewAnswerRubric = require("../models/interview/InterviewAnswerRubric");
const interviewCategoryRepo = require("../repositories/interview/interviewCategoryRepository");

const buildConcepts = (items) =>
  items.map(([concept, description, weight, required = true]) => ({
    concept,
    description,
    weight,
    required,
  }));

const q = ({
  title,
  prompt,
  category,
  difficulty = "Medium",
  groupTag,
  duration = 90,
  followUp = "",
  referenceAnswer,
  keywords = [],
  concepts = [],
  notes = "",
}) => ({
  title,
  questionDescription: prompt,
  category,
  difficulty,
  groupTag,
  maxMarks: 10,
  expectedAnswerDurationSeconds: duration,
  followUpQuestion: {
    enabled: Boolean(followUp),
    prompt: followUp,
    triggerCondition: "on_partial",
  },
  rubric: {
    referenceAnswer,
    expectedKeywords: keywords,
    keyConcepts: buildConcepts(concepts),
    semanticEvaluationNotes:
      notes ||
      "Evaluate conceptual understanding, technical accuracy, clarity, and practical examples semantically; accept equivalent valid explanations.",
  },
});

const FULL_STACK_QUESTIONS = [
  // ==================== CORE JAVA BASICS ====================
  q({
    title: "Stack vs Heap Memory & Garbage Collection in Java",
    prompt:
      "How does Java divide memory between Stack and Heap, and how does the Garbage Collector reclaim unused objects?",
    category: "Java Fundamentals",
    difficulty: "Medium",
    groupTag: "Core Java",
    followUp: "When can a Java application still experience an OutOfMemoryError even with Garbage Collection?",
    referenceAnswer:
      "Stack memory is thread-specific and stores method call frames, local primitives, and object references in LIFO order. Heap memory is shared across threads and stores all created object instances and arrays. The JVM Garbage Collector automatically identifies unreachable objects on the heap (using mark-and-sweep / generational collection across Young and Old generations) and frees their memory.",
    keywords: ["stack", "heap", "LIFO", "references", "objects", "garbage collection", "unreachable", "generations"],
    concepts: [
      ["Stack Memory Role", "Stores method frames, local variables, and references per thread in LIFO order", 3, true],
      ["Heap Memory Role", "Stores object instances and arrays shared across all threads", 4, true],
      ["Garbage Collection Mechanism", "Automatically frees heap objects that are no longer reachable from live references", 3, true],
    ],
  }),
  q({
    title: "String vs StringBuilder vs StringBuffer",
    prompt:
      "Compare String, StringBuilder, and StringBuffer in Java, and explain when you would choose each one.",
    category: "Java Fundamentals",
    difficulty: "Easy",
    groupTag: "Core Java",
    followUp: "Why is StringBuilder usually preferred over StringBuffer inside a single-threaded method?",
    referenceAnswer:
      "String is immutable, so every concatenation creates a new object in memory; it is ideal for fixed constants or keys. StringBuilder is mutable and not synchronized, giving the fastest performance for repeated string manipulation inside a single thread. StringBuffer is mutable and thread-safe because its methods are synchronized, useful when multiple threads share and modify a buffer.",
    keywords: ["String", "StringBuilder", "StringBuffer", "immutable", "mutable", "synchronized", "thread-safe"],
    concepts: [
      ["String Immutability", "String cannot change after creation; modifications allocate new objects", 3, true],
      ["StringBuilder Mutability & Speed", "Mutable and unsynchronized, optimal for single-threaded loops/concatenation", 4, true],
      ["StringBuffer Thread Safety", "Mutable and synchronized for safe concurrent modification", 3, false],
    ],
  }),
  q({
    title: "throw vs throws & Custom Exceptions in Java",
    prompt:
      "What is the difference between throw and throws in Java, and how do you create a custom exception?",
    category: "Exception Handling",
    difficulty: "Easy",
    groupTag: "Core Java",
    referenceAnswer:
      "The throw keyword explicitly throws a single exception instance inside a method or block, while throws declares potential exception types in a method signature so callers must handle or propagate them. Custom exceptions are created by extending Exception (for checked) or RuntimeException (for unchecked) with constructors passing a descriptive message to super(message).",
    keywords: ["throw", "throws", "method signature", "custom exception", "extends Exception", "RuntimeException"],
    concepts: [
      ["throw Usage", "Used inside method body to throw an explicit exception object", 3, true],
      ["throws Declaration", "Placed on method signature to warn callers about checked/propagated exceptions", 3, true],
      ["Custom Exception Class", "Extends Exception or RuntimeException and passes message via super()", 4, true],
    ],
  }),
  q({
    title: "Java 8 Lambda Expressions, Functional Interfaces & Stream API",
    prompt:
      "Explain Functional Interfaces, Lambda expressions, and how Java 8 Streams process collections cleanly.",
    category: "Java 8+ & Multithreading",
    difficulty: "Medium",
    groupTag: "Core Java 8+",
    followUp: "What is the difference between intermediate operations like filter/map and terminal operations like collect?",
    referenceAnswer:
      "A Functional Interface has exactly one abstract method (such as Predicate, Function, Consumer, marked optionally with @FunctionalInterface). Lambda expressions provide concise inline implementations of functional interfaces. The Stream API processes collections declaratively using lazy intermediate operations (filter, map, sorted) followed by a terminal operation (collect, reduce, forEach) without mutating the source collection.",
    keywords: ["functional interface", "lambda", "Stream API", "filter", "map", "collect", "lazy evaluation"],
    concepts: [
      ["Functional Interface & Lambda", "Single abstract method contract implemented concisely via lambda expressions", 4, true],
      ["Stream Pipeline Operations", "Distinguishes lazy intermediate operations (map/filter) from terminal operations (collect)", 4, true],
      ["Non-Mutating Declarative Style", "Processes data cleanly without modifying the original collection", 2, false],
    ],
  }),
  q({
    title: "Java 8 Optional Class & NullPointerException Prevention",
    prompt:
      "Why was Optional introduced in Java 8, and what are the best ways to handle missing values safely with it?",
    category: "Java 8+ & Multithreading",
    difficulty: "Easy",
    groupTag: "Core Java 8+",
    referenceAnswer:
      "Optional<T> is a container object that explicitly represents an optional return value (present or empty) to reduce NullPointerExceptions and clarify API contracts. Instead of calling .get() blindly, developers use orElse(), orElseGet(), orElseThrow(), map(), or ifPresent() to handle absent values safely.",
    keywords: ["Optional", "NullPointerException", "orElse", "orElseGet", "orElseThrow", "isPresent", "empty"],
    concepts: [
      ["Purpose of Optional", "Container signaling a possibly absent return value and preventing NPEs", 4, true],
      ["Safe Unwrapping Methods", "Using orElse, orElseGet, orElseThrow, map rather than unsafe get()", 4, true],
      ["Proper Usage Scope", "Primarily intended for method return types rather than entity fields or parameters", 2, false],
    ],
  }),
  q({
    title: "Thread Lifecycle, synchronized vs volatile & ExecutorService",
    prompt:
      "Explain Java thread states, the difference between synchronized and volatile, and why ExecutorService thread pools are preferred.",
    category: "Java 8+ & Multithreading",
    difficulty: "Hard",
    groupTag: "Core Java 8+",
    followUp: "Why does volatile not guarantee atomicity for operations like count++?",
    referenceAnswer:
      "Java threads transition across NEW, RUNNABLE, BLOCKED/WAITING/TIMED_WAITING, and TERMINATED states. volatile guarantees visibility of variable updates across threads from main memory but does not provide mutual exclusion or compound atomicity. synchronized enforces both visibility and mutual exclusion via monitor locks. ExecutorService reuses a bounded pool of worker threads, avoiding expensive thread creation overhead and preventing uncontrolled resource exhaustion.",
    keywords: ["thread lifecycle", "Runnable", "synchronized", "volatile", "visibility", "atomicity", "ExecutorService", "thread pool"],
    concepts: [
      ["Thread States & Creation", "Implementing Runnable/Callable and transitioning through Runnable, Blocked/Waiting, Terminated", 3, true],
      ["synchronized vs volatile", "volatile guarantees visibility only; synchronized ensures both locking/atomicity and visibility", 4, true],
      ["ExecutorService Pools", "Reuses threads efficiently instead of spawning unbounded new Thread instances", 3, true],
    ],
  }),

  // ==================== OOPS ====================
  q({
    title: "Abstract Class vs Interface in Java",
    prompt:
      "What are the key differences between an abstract class and an interface in Java, and when do you choose each?",
    category: "Object-Oriented Programming",
    difficulty: "Medium",
    groupTag: "OOPS",
    followUp: "How did default and static methods in Java 8 change interface capabilities?",
    referenceAnswer:
      "An abstract class can have state (instance fields), constructors, and both abstract and concrete methods, and a class can extend only one abstract class (is-a relationship with shared code). An interface defines a behavioral contract with abstract methods plus Java 8 default/static methods, has only public static final constants, no constructors, and a class can implement multiple interfaces.",
    keywords: ["abstract class", "interface", "constructors", "multiple inheritance", "default method", "fields", "contract"],
    concepts: [
      ["Constructors & Instance State", "Abstract classes can hold constructors and mutable fields; interfaces hold constants only", 4, true],
      ["Inheritance Constraints", "Single class inheritance vs implementing multiple interfaces", 3, true],
      ["Design Selection Criteria", "Shared base implementation vs capability/contract across unrelated classes", 3, true],
    ],
  }),
  q({
    title: "this vs super Keywords & Constructor Chaining",
    prompt:
      "Explain the roles of 'this' and 'super' in Java, including constructor chaining between parent and child classes.",
    category: "Object-Oriented Programming",
    difficulty: "Easy",
    groupTag: "OOPS",
    referenceAnswer:
      "'this' refers to the current object instance to resolve field shadowing, invoke current-class methods, or chain another constructor via this(). 'super' refers to the immediate parent class to access overridden methods, parent fields, or invoke a parent constructor via super(). Either this() or super() must be the first statement in a constructor.",
    keywords: ["this", "super", "constructor chaining", "this()", "super()", "parent class", "shadowing"],
    concepts: [
      ["this Keyword Uses", "Refers to current instance variables/methods and calls overloaded constructors via this()", 4, true],
      ["super Keyword Uses", "Accesses parent class members and calls parent constructor via super()", 4, true],
      ["First-Statement Rule", "super() or this() must appear on the first line of a constructor", 2, false],
    ],
  }),
  q({
    title: "Association vs Aggregation vs Composition in OOP",
    prompt:
      "Distinguish between Association, Aggregation, and Composition with real-world examples.",
    category: "Object-Oriented Programming",
    difficulty: "Medium",
    groupTag: "OOPS",
    referenceAnswer:
      "Association represents a general relationship between two independent classes (e.g., Teacher and Student). Aggregation is a weak HAS-A ownership where parts can survive independently of the container (e.g., Department and Professor). Composition is a strong HAS-A ownership where child objects depend strictly on the parent's lifecycle (e.g., House and Room or Order and OrderItems).",
    keywords: ["association", "aggregation", "composition", "has-a", "lifecycle", "ownership", "dependency"],
    concepts: [
      ["General Association", "Independent relationship between classes interacting together", 2, true],
      ["Aggregation (Weak Ownership)", "Container references child objects that can exist independently", 4, true],
      ["Composition (Strong Lifecycle Ownership)", "Contained objects are created/destroyed with the parent object", 4, true],
    ],
  }),
  q({
    title: "equals() and hashCode() Contract in Java",
    prompt:
      "Why must you override both equals() and hashCode() together in Java, and what happens in collections if you break this contract?",
    category: "Object-Oriented Programming",
    difficulty: "Medium",
    groupTag: "OOPS",
    referenceAnswer:
      "The contract states that if two objects are equal according to equals(), they must return the exact same integer from hashCode() (though equal hashCodes do not strictly imply equals()). Hash-based collections like HashMap and HashSet first locate the bucket via hashCode() and then compare keys using equals(). If you override equals() without hashCode(), equal keys fall into different buckets, breaking lookups and allowing duplicate keys.",
    keywords: ["equals", "hashCode", "contract", "HashMap", "HashSet", "bucket", "collision", "duplicate"],
    concepts: [
      ["Core Contract Rule", "Equal objects under equals() must produce identical hashCode() values", 4, true],
      ["Impact on HashMap / HashSet", "Buckets are selected by hashCode() before equals() comparison; breaking it causes lookup failures or duplicates", 4, true],
      ["Reverse Case Clarification", "Same hashCode does not strictly require objects to be equal (collision)", 2, false],
    ],
  }),

  // ==================== JAVA COLLECTIONS ====================
  q({
    title: "Internal Working of HashMap in Java 8+",
    prompt:
      "Explain how HashMap works internally in Java: hashing, buckets, collisions, load factor, and Java 8 treeification.",
    category: "Java Collections",
    difficulty: "Hard",
    groupTag: "Collections",
    followUp: "What happens when the number of entries exceeds capacity * loadFactor?",
    referenceAnswer:
      "HashMap stores key-value pairs in an array of buckets (default capacity 16, load factor 0.75). When put(key, value) runs, hashCode() is hashed to pick a bucket index. On hash collisions, entries form a linked list checked with equals(); in Java 8+, if a bucket exceeds 8 nodes (TREEIFY_THRESHOLD) and capacity >= 64, it converts to a balanced Red-Black Tree to keep lookup O(log n). When size exceeds threshold, HashMap resizes (doubles capacity) and rehashes entries.",
    keywords: ["HashMap", "bucket", "hashCode", "equals", "collision", "linked list", "Red-Black Tree", "load factor", "rehashing"],
    concepts: [
      ["Hashing & Bucket Indexing", "Uses key hashCode() and index calculation into an internal Node array", 3, true],
      ["Collision Resolution & Java 8 Treeification", "Handles collisions with LinkedList and converts buckets >= 8 nodes to balanced Red-Black Tree", 4, true],
      ["Load Factor & Resizing", "Default 0.75 load factor triggers doubling and rehashing when capacity threshold is crossed", 3, true],
    ],
  }),
  q({
    title: "Comparable vs Comparator Interfaces in Java",
    prompt:
      "How do Comparable and Comparator differ when sorting custom Java objects, and when should you use each?",
    category: "Java Collections",
    difficulty: "Easy",
    groupTag: "Collections",
    referenceAnswer:
      "Comparable (java.lang) defines a class's single natural ordering inside the class itself via compareTo(T o). Comparator (java.util) defines external custom comparison strategies via compare(T o1, T o2) without modifying the class, allowing multiple sort criteria such as sorting Employees by salary, name, or joining date.",
    keywords: ["Comparable", "Comparator", "compareTo", "compare", "natural ordering", "multiple sorting"],
    concepts: [
      ["Comparable Natural Ordering", "Implemented inside the entity class using compareTo() for single default sort order", 4, true],
      ["Comparator Custom Ordering", "Separate strategy/lambda using compare() supporting multiple sort rules without changing class", 4, true],
      ["Packages / Practical Selection", "Modifying own class vs third-party classes or multiple sort criteria", 2, false],
    ],
  }),
  q({
    title: "Fail-Fast vs Fail-Safe Iterators & ConcurrentHashMap",
    prompt:
      "Explain the difference between Fail-Fast and Fail-Safe iterators in Java Collections and how ConcurrentHashMap supports safe concurrency.",
    category: "Java Collections",
    difficulty: "Medium",
    groupTag: "Collections",
    referenceAnswer:
      "Fail-Fast iterators (like those on ArrayList or HashMap) throw ConcurrentModificationException immediately if the underlying collection structure is modified outside the iterator during traversal (tracked via modCount). Fail-Safe iterators (like CopyOnWriteArrayList or ConcurrentHashMap) work on a snapshot or weakly consistent view without throwing ConcurrentModificationException. ConcurrentHashMap achieves high thread-safe concurrency via CAS and bucket/bin-level locking instead of locking the whole map.",
    keywords: ["fail-fast", "fail-safe", "ConcurrentModificationException", "ConcurrentHashMap", "CopyOnWriteArrayList", "iterator"],
    concepts: [
      ["Fail-Fast Behavior", "Detects structural modification via modCount and throws ConcurrentModificationException", 4, true],
      ["Fail-Safe / Weakly Consistent Behavior", "Avoids exception during concurrent updates using copy/snapshot or concurrent buckets", 3, true],
      ["ConcurrentHashMap Mechanism", "Uses fine-grained node/bucket locking and CAS rather than synchronizing the whole map", 3, true],
    ],
  }),
  q({
    title: "HashSet vs LinkedHashSet vs TreeSet & PriorityQueue",
    prompt:
      "Compare HashSet, LinkedHashSet, and TreeSet in Java, and explain what ordering a PriorityQueue guarantees.",
    category: "Java Collections",
    difficulty: "Easy",
    groupTag: "Collections",
    referenceAnswer:
      "All Set implementations disallow duplicates. HashSet offers O(1) average operations with no ordering (backed by HashMap). LinkedHashSet maintains insertion order using a doubly linked list alongside hashing. TreeSet stores elements sorted in natural or Comparator order using a Red-Black Tree in O(log n). PriorityQueue orders elements dynamically as a min-heap (or custom Comparator heap) so poll() always retrieves the highest-priority element in O(log n).",
    keywords: ["HashSet", "LinkedHashSet", "TreeSet", "PriorityQueue", "insertion order", "sorted", "duplicates", "heap"],
    concepts: [
      ["No-Duplicate Set Contract & HashSet", "Unique elements with HashSet giving O(1) unordered lookup", 3, true],
      ["LinkedHashSet vs TreeSet", "Insertion-ordered doubly linked hash table vs sorted Red-Black Tree", 4, true],
      ["PriorityQueue Ordering", "Min-heap structure returning smallest/highest-priority element on poll/peek", 3, true],
    ],
  }),

  // ==================== JDBC ====================
  q({
    title: "JDBC Architecture & Core Connection Steps",
    prompt:
      "Explain JDBC architecture and walk through the standard steps required to connect a Java application to a relational database and execute a query.",
    category: "JDBC",
    difficulty: "Easy",
    groupTag: "JDBC",
    referenceAnswer:
      "JDBC provides a standard API (DriverManager/DataSource, Connection, Statement/PreparedStatement, ResultSet) plus vendor-specific Type-4 thin drivers to communicate with SQL databases. Standard steps: load/register the driver, open a Connection using URL/credentials, create a Statement or PreparedStatement, executeQuery/executeUpdate, process the ResultSet, and close resources cleanly via try-with-resources.",
    keywords: ["JDBC", "DriverManager", "Connection", "PreparedStatement", "ResultSet", "try-with-resources", "Type 4 driver"],
    concepts: [
      ["Core JDBC Interfaces", "DriverManager/DataSource, Connection, Statement/PreparedStatement, ResultSet", 4, true],
      ["Connection & Query Lifecycle", "Open connection, prepare & execute SQL, iterate ResultSet rows", 4, true],
      ["Resource Cleanup", "Closing ResultSet, Statement, Connection safely via try-with-resources", 2, true],
    ],
  }),
  q({
    title: "Statement vs PreparedStatement vs CallableStatement",
    prompt:
      "Compare Statement, PreparedStatement, and CallableStatement in JDBC, and explain how PreparedStatement prevents SQL Injection.",
    category: "JDBC",
    difficulty: "Medium",
    groupTag: "JDBC",
    followUp: "Why can PreparedStatement also perform better on repeated queries?",
    referenceAnswer:
      "Statement executes static SQL strings directly each time and is vulnerable to SQL injection when concatenating user input. PreparedStatement precompiles parameterized SQL with '?' placeholders, treating bound values strictly as data rather than executable SQL syntax, preventing SQL injection and caching execution plans. CallableStatement is used specifically to execute stored procedures in the database.",
    keywords: ["Statement", "PreparedStatement", "CallableStatement", "SQL injection", "precompiled", "stored procedure", "placeholders"],
    concepts: [
      ["PreparedStatement & SQL Injection Prevention", "Uses ? placeholders and parameter binding so user input cannot alter SQL syntax", 4, true],
      ["Precompilation & Caching Benefit", "SQL plan is precompiled once and reused cleanly", 3, true],
      ["Statement vs CallableStatement Roles", "Static ad-hoc queries vs calling database stored procedures", 3, false],
    ],
  }),
  q({
    title: "JDBC Transactions & Connection Pooling (HikariCP)",
    prompt:
      "How do you manage atomic database transactions manually in JDBC, and why should production apps use a connection pool like HikariCP?",
    category: "JDBC",
    difficulty: "Medium",
    groupTag: "JDBC",
    referenceAnswer:
      "By default JDBC connections run in auto-commit mode. To group multiple SQL operations into an atomic transaction, call connection.setAutoCommit(false), execute statements, call connection.commit() on success, or connection.rollback() inside a catch block on failure. Opening raw TCP connections per request is slow, so a connection pool like HikariCP maintains reusable pre-opened connections for low latency and bounded DB load.",
    keywords: ["setAutoCommit", "commit", "rollback", "transaction", "connection pooling", "HikariCP", "DataSource"],
    concepts: [
      ["Manual Transaction Control", "Disable autoCommit, commit on full success, rollback on exception", 5, true],
      ["Connection Pool Purpose", "Reuses open connections instead of paying TCP/auth handshake cost per request", 4, true],
      ["Resource Bounds", "Controls maximum concurrent connections via DataSource pool limits", 1, false],
    ],
  }),

  // ==================== SQL AND MYSQL ====================
  q({
    title: "SQL Joins: INNER, LEFT, RIGHT, FULL & Self Join",
    prompt:
      "Explain the differences between INNER JOIN, LEFT JOIN, RIGHT JOIN, FULL OUTER JOIN, and a Self Join with a quick example.",
    category: "SQL and MySQL",
    difficulty: "Easy",
    groupTag: "SQL",
    referenceAnswer:
      "INNER JOIN returns only rows matching in both tables. LEFT JOIN returns all rows from the left table plus matching right rows (NULL when no match). RIGHT JOIN keeps all rows from the right table. FULL OUTER JOIN combines both unmatched sides (emulated in MySQL via LEFT JOIN UNION RIGHT JOIN). A Self Join joins a table to itself, such as matching an employee's manager_id to another employee's id.",
    keywords: ["INNER JOIN", "LEFT JOIN", "RIGHT JOIN", "FULL JOIN", "SELF JOIN", "NULL", "matching rows"],
    concepts: [
      ["INNER vs OUTER Joins", "Intersection of matches vs preserving unmatched rows with NULLs from left/right/both", 5, true],
      ["Self Join Use Case", "Joining a table to itself via aliases (e.g., employee-manager hierarchy)", 3, true],
      ["MySQL Note / Practical Clarity", "Clear relational examples and handling NULL unmatched rows", 2, false],
    ],
  }),
  q({
    title: "WHERE vs HAVING Clauses & GROUP BY Aggregations",
    prompt:
      "What is the difference between WHERE and HAVING in SQL, and in what order are they evaluated with GROUP BY?",
    category: "SQL and MySQL",
    difficulty: "Easy",
    groupTag: "SQL",
    referenceAnswer:
      "WHERE filters individual table rows before grouping happens and cannot reference aggregate functions like SUM() or COUNT(). GROUP BY then groups the surviving rows into buckets, aggregate functions compute per-group metrics, and HAVING filters those aggregated groups afterward (for example, HAVING COUNT(*) > 5).",
    keywords: ["WHERE", "HAVING", "GROUP BY", "aggregate", "COUNT", "SUM", "row filtering", "group filtering"],
    concepts: [
      ["WHERE Pre-Grouping Row Filter", "Filters individual rows before GROUP BY; cannot use aggregates", 4, true],
      ["HAVING Post-Grouping Filter", "Filters aggregated groups after GROUP BY using functions like COUNT/SUM", 4, true],
      ["Execution Order", "FROM -> WHERE -> GROUP BY -> HAVING -> SELECT -> ORDER BY", 2, false],
    ],
  }),
  q({
    title: "Database Normalization (1NF, 2NF, 3NF) & Indexing Trade-offs",
    prompt:
      "Explain First, Second, and Third Normal Forms (1NF, 2NF, 3NF) and how database indexes speed up reads at the cost of writes.",
    category: "SQL and MySQL",
    difficulty: "Medium",
    groupTag: "SQL",
    followUp: "When might a developer intentionally denormalize a table or avoid over-indexing?",
    referenceAnswer:
      "1NF enforces atomic column values with no repeating groups. 2NF requires 1NF and eliminates partial dependencies on a composite key. 3NF requires 2NF and eliminates transitive dependencies among non-key columns, reducing redundancy and update anomalies. Indexes (usually B-Tree structures) make SELECT/WHERE/JOIN lookups much faster by avoiding full table scans, but slow down INSERT/UPDATE/DELETE operations and consume extra disk/memory.",
    keywords: ["normalization", "1NF", "2NF", "3NF", "redundancy", "index", "B-Tree", "full table scan", "write overhead"],
    concepts: [
      ["1NF, 2NF, 3NF Rules", "Atomic values, no partial composite key dependencies, no transitive dependencies", 5, true],
      ["How Indexes Accelerate Reads", "B-Tree/sorted index structure avoids full table scans on WHERE/JOIN columns", 3, true],
      ["Write & Storage Trade-off", "Extra disk usage and slower INSERT/UPDATE/DELETE maintenance", 2, true],
    ],
  }),
  q({
    title: "ACID Properties & Transaction Isolation Levels in MySQL",
    prompt:
      "What are the ACID properties of a relational database transaction, and what concurrency anomalies do isolation levels prevent?",
    category: "SQL and MySQL",
    difficulty: "Hard",
    groupTag: "SQL",
    referenceAnswer:
      "Atomicity guarantees all-or-nothing execution; Consistency preserves database constraints/invariants; Isolation prevents concurrent transactions from interfering; Durability ensures committed data survives crashes via redo logs. Isolation levels (Read Uncommitted, Read Committed, Repeatable Read [MySQL default], Serializable) trade concurrency against anomalies like Dirty Reads, Non-Repeatable Reads, and Phantom Reads.",
    keywords: ["ACID", "Atomicity", "Consistency", "Isolation", "Durability", "dirty read", "phantom read", "Repeatable Read"],
    concepts: [
      ["All Four ACID Principles", "Accurate explanation of Atomicity, Consistency, Isolation, Durability", 5, true],
      ["Isolation Levels & Anomalies", "Read Committed / Repeatable Read / Serializable vs Dirty, Non-Repeatable, and Phantom reads", 4, true],
      ["Concurrency vs Consistency Trade-off", "Higher isolation increases locking/MVCC overhead", 1, false],
    ],
  }),

  // ==================== SPRING BOOT & JAVA FULL STACK ====================
  q({
    title: "Spring IoC Container & Dependency Injection Modes",
    prompt:
      "What are Inversion of Control (IoC) and Dependency Injection (DI) in Spring, and why is Constructor Injection preferred over Field Injection?",
    category: "Spring Boot",
    difficulty: "Medium",
    groupTag: "Spring Boot",
    referenceAnswer:
      "Inversion of Control delegates object creation, wiring, and bean lifecycle management to the Spring ApplicationContext container instead of classes instantiating dependencies with 'new'. Dependency Injection supports Constructor, Setter, and Field (@Autowired) injection. Constructor injection is preferred because dependencies can be marked final (immutable), mandatory requirements are clear at compile time, circular dependencies fail fast, and unit testing without Spring is straightforward.",
    keywords: ["IoC", "Dependency Injection", "ApplicationContext", "constructor injection", "Autowired", "immutable", "testing"],
    concepts: [
      ["IoC & Spring Bean Container", "ApplicationContext instantiates, wires, and manages bean lifecycles", 4, true],
      ["Constructor vs Field/Setter Injection", "Explains injection modes clearly", 3, true],
      ["Why Constructor Injection Wins", "Immutability (final fields), easy unit testing, guaranteed required dependencies", 3, true],
    ],
  }),
  q({
    title: "Spring Boot Auto-Configuration, Starters & Stereotype Annotations",
    prompt:
      "How does @SpringBootApplication simplify configuration, and what is the difference between @Component, @Service, and @Repository?",
    category: "Spring Boot",
    difficulty: "Easy",
    groupTag: "Spring Boot",
    referenceAnswer:
      "@SpringBootApplication combines @Configuration, @EnableAutoConfiguration, and @ComponentScan. Auto-configuration inspects classpath starters and automatically registers default beans (such as Tomcat, DispatcherServlet, DataSource) unless overridden. @Component is the generic Spring bean stereotype; @Service marks business logic classes; @Repository marks DAO/persistence classes and adds automatic SQL/JPA exception translation into Spring's DataAccessException.",
    keywords: ["SpringBootApplication", "EnableAutoConfiguration", "ComponentScan", "Component", "Service", "Repository", "exception translation"],
    concepts: [
      ["@SpringBootApplication Composition", "Combines @Configuration, @EnableAutoConfiguration, and @ComponentScan", 4, true],
      ["Auto-Configuration & Starters", "Configures sensible default beans automatically based on classpath dependencies", 3, true],
      ["Stereotype Distinctions", "Generic @Component vs business @Service vs persistence @Repository with exception translation", 3, true],
    ],
  }),
  q({
    title: "Spring Data JPA, Hibernate Fetch Types & N+1 Query Problem",
    prompt:
      "What is the N+1 query problem in Spring Data JPA / Hibernate, and how do LAZY vs EAGER fetching and JOIN FETCH solve it?",
    category: "Spring Boot",
    difficulty: "Hard",
    groupTag: "Spring Boot",
    referenceAnswer:
      "The N+1 query problem happens when 1 query loads N parent entities and Hibernate triggers N additional queries to fetch each parent's child collection individually (often with LAZY relationships accessed in a loop or over-eager joins). To avoid performance degradation, keep @OneToMany/@ManyToMany associations LAZY by default and use JPQL JOIN FETCH, @EntityGraph, or DTO projections when parent and child data are needed together.",
    keywords: ["JPA", "Hibernate", "N+1 problem", "LAZY", "EAGER", "JOIN FETCH", "EntityGraph", "performance"],
    concepts: [
      ["What Causes N+1 Queries", "1 query for N parent rows followed by N separate child queries", 4, true],
      ["LAZY vs EAGER Fetching", "LAZY loads on access while EAGER loads immediately", 3, true],
      ["Solutions (JOIN FETCH / EntityGraph / DTO)", "Fetching needed associations in one optimized join query or projection", 3, true],
    ],
  }),
  q({
    title: "REST API Architecture & Global Exception Handling in Spring Boot",
    prompt:
      "How do @RestController, HTTP status codes, and @RestControllerAdvice work together to build clean REST APIs in Spring Boot?",
    category: "Spring Boot",
    difficulty: "Medium",
    groupTag: "Spring Boot",
    referenceAnswer:
      "@RestController combines @Controller and @ResponseBody so handler methods serialize return objects directly to JSON/XML instead of resolving HTML view names. Proper REST endpoints use semantic HTTP verbs (GET/POST/PUT/PATCH/DELETE) and status codes via ResponseEntity (200/201/400/401/404). @RestControllerAdvice combined with @ExceptionHandler centralizes error handling across all controllers to return uniform JSON error payloads.",
    keywords: ["RestController", "ResponseBody", "ResponseEntity", "RestControllerAdvice", "ExceptionHandler", "HTTP status codes", "JSON"],
    concepts: [
      ["@RestController = @Controller + @ResponseBody", "Serializes DTOs straight to HTTP JSON responses", 3, true],
      ["REST Verbs & ResponseEntity Status Codes", "Proper use of GET/POST/PUT/DELETE and 2xx/4xx/5xx responses", 3, true],
      ["Centralized @RestControllerAdvice", "Catches exceptions globally via @ExceptionHandler for consistent error JSON", 4, true],
    ],
  }),
  q({
    title: "Spring Security & Stateless JWT Authentication Flow",
    prompt:
      "Explain how stateless JWT authentication works in a Spring Boot + React full-stack application using Spring Security filter chains.",
    category: "Spring Boot",
    difficulty: "Hard",
    groupTag: "Java Full Stack",
    followUp: "Why do we configure SessionCreationPolicy.STATELESS when using JWT?",
    referenceAnswer:
      "When a user logs in, AuthenticationManager verifies hashed credentials via UserDetailsService and PasswordEncoder (BCrypt), and the server signs a JWT containing subject/roles and expiry. On subsequent API requests, the frontend sends Authorization: Bearer <token>. A custom OncePerRequestFilter runs before UsernamePasswordAuthenticationFilter, validates the JWT signature/expiry, populates SecurityContextHolder, and Spring Security enforces role checks under SessionCreationPolicy.STATELESS.",
    keywords: ["Spring Security", "JWT", "OncePerRequestFilter", "SecurityContextHolder", "STATELESS", "BCrypt", "RBAC"],
    concepts: [
      ["Login & Token Signing", "Authenticates credentials with PasswordEncoder and issues signed JWT with claims", 3, true],
      ["Filter Chain Verification", "Custom filter validates Bearer token per request and sets SecurityContextHolder", 4, true],
      ["Stateless Session Policy & RBAC", "No HTTP session stored on server; roles guard endpoints", 3, true],
    ],
  }),
  q({
    title: "Java Full Stack End-to-End Request Lifecycle",
    prompt:
      "Walk through what happens end-to-end when a user submits a form in a React frontend connected to a Spring Boot REST API and MySQL database.",
    category: "Problem Solving",
    difficulty: "Medium",
    groupTag: "Java Full Stack",
    referenceAnswer:
      "React validates inputs locally and sends an asynchronous JSON HTTP POST request with a JWT header (and passes CORS preflight checks). Spring Boot's DispatcherServlet routes the request through Security filters to a @RestController, where @Valid checks DTO constraints. The @Service layer runs transactional business logic (@Transactional), calls a Spring Data JPA @Repository, Hibernate generates parameterized SQL executed over a HikariCP connection in MySQL, and a ResponseEntity JSON response updates React UI state.",
    keywords: ["React", "CORS", "DispatcherServlet", "RestController", "Service", "Transactional", "Repository", "MySQL"],
    concepts: [
      ["Frontend & HTTP Transport", "Client validation, fetch/Axios JSON payload, CORS and auth headers", 3, true],
      ["Controller -> Service -> Repository Layering", "Routing, DTO validation, transactional business logic, and JPA persistence", 4, true],
      ["Database Execution & UI State Update", "Parameterized SQL execution and rendering API response/errors", 3, true],
    ],
  }),

  // ==================== DSA ====================
  q({
    title: "Time & Space Complexity (Big-O) with Examples",
    prompt:
      "What is Big-O notation, and why do we analyze both time and space complexity? Give examples of O(1), O(log n), O(n), and O(n^2).",
    category: "Data Structures and Algorithms",
    difficulty: "Easy",
    groupTag: "DSA",
    referenceAnswer:
      "Big-O notation describes the worst-case upper bound growth rate of an algorithm's runtime or auxiliary memory as input size n grows toward infinity, ignoring constants. Examples: O(1) array index/HashMap lookup, O(log n) binary search halving the search space, O(n) single linear traversal, and O(n^2) nested loops comparing all pairs. Evaluating space complexity ensures solutions also fit memory limits.",
    keywords: ["Big-O", "time complexity", "space complexity", "O(1)", "O(log n)", "O(n)", "O(n^2)", "worst case"],
    concepts: [
      ["Growth Rate Concept", "Measures worst-case scaling with input size n ignoring constant factors", 3, true],
      ["Standard Complexity Examples", "Accurate examples for O(1), O(log n), O(n), and O(n^2)", 4, true],
      ["Time-Space Trade-off", "Recognizing extra memory used (e.g., HashMap/recursion stack) vs runtime speedup", 3, true],
    ],
  }),
  q({
    title: "Stack vs Queue & Implementing a Queue Using Two Stacks",
    prompt:
      "Compare Stack and Queue data structures, and explain how you can implement a FIFO Queue using two Stacks efficiently.",
    category: "Data Structures and Algorithms",
    difficulty: "Medium",
    groupTag: "DSA",
    referenceAnswer:
      "A Stack follows LIFO (Last-In-First-Out: push/pop/peek at top), used in recursion, undo history, and bracket matching. A Queue follows FIFO (First-In-First-Out: enqueue at rear, dequeue at front), used in BFS and task scheduling. With two stacks (inStack and outStack), enqueue pushes onto inStack in O(1); dequeue pops from outStack, and only if outStack is empty transfers all elements from inStack to outStack once, giving O(1) amortized time.",
    keywords: ["Stack", "Queue", "LIFO", "FIFO", "two stacks", "amortized O(1)", "BFS"],
    concepts: [
      ["Stack (LIFO) vs Queue (FIFO)", "Clear definition and real-world algorithmic use cases for both", 4, true],
      ["Two-Stack Queue Design", "Push to input stack, pop from output stack after lazy transfer when output is empty", 4, true],
      ["Amortized Complexity", "Each element moves at most once between stacks giving amortized O(1)", 2, false],
    ],
  }),
  q({
    title: "Binary Search Prerequisites & Rotated Sorted Array Approach",
    prompt:
      "What condition must hold for standard Binary Search, and how do you adapt it to search in a rotated sorted array in O(log n)?",
    category: "Data Structures and Algorithms",
    difficulty: "Medium",
    groupTag: "DSA",
    referenceAnswer:
      "Standard Binary Search requires monotonic/sorted order (or a monotonic predicate on an answer space) so checking mid eliminates half the search range in O(log n). In a rotated sorted array without duplicates, at every mid index at least one half (left..mid or mid..right) remains strictly sorted. We check which half is sorted and determine whether target lies within that sorted range to discard half the array.",
    keywords: ["binary search", "sorted", "O(log n)", "mid", "rotated sorted array", "sorted half"],
    concepts: [
      ["Sorted / Monotonic Requirement", "Halves search space only when ordering lets one side be discarded", 4, true],
      ["Rotated Array Observation", "At least one side around mid is always cleanly sorted", 4, true],
      ["O(log n) Boundary Logic", "Checking target range in sorted half to narrow low/high pointers", 2, true],
    ],
  }),
  q({
    title: "Tree Traversals (BFS vs DFS) & Binary Search Tree Properties",
    prompt:
      "Explain BFS level-order traversal versus DFS (Preorder, Inorder, Postorder) on binary trees, and what special property BST Inorder traversal gives.",
    category: "Data Structures and Algorithms",
    difficulty: "Medium",
    groupTag: "DSA",
    referenceAnswer:
      "DFS explores depth-first using recursion/Stack in three orders: Preorder (Root-Left-Right), Inorder (Left-Root-Right), and Postorder (Left-Right-Root). BFS explores level by level using a Queue. In a Binary Search Tree (left subtree < root < right subtree), an Inorder traversal visits all nodes in strictly sorted ascending order.",
    keywords: ["BFS", "DFS", "Queue", "Recursion", "Preorder", "Inorder", "Postorder", "BST", "sorted"],
    concepts: [
      ["DFS Traversals (Pre/In/Post)", "Explains root-left-right variations using recursion or explicit stack", 4, true],
      ["BFS Level Order", "Uses a Queue to visit nodes level by level", 3, true],
      ["BST Inorder Property", "Inorder traversal of a valid BST yields elements in ascending sorted order", 3, true],
    ],
  }),
  q({
    title: "Sliding Window & Two Pointers Algorithmic Patterns",
    prompt:
      "When do you apply Two Pointers or Sliding Window over brute force nested loops, and give one example problem for each?",
    category: "Data Structures and Algorithms",
    difficulty: "Medium",
    groupTag: "DSA",
    referenceAnswer:
      "Two Pointers uses two indices moving inward or monotonically across a sorted array/string (such as Two Sum on sorted array, container with most water, or palindrome check) to turn O(n^2) into O(n). Sliding Window maintains a contiguous subarray/substring window [left..right] expanding right and shrinking left when a constraint is broken (such as longest substring without repeating characters or max sum subarray of size k) in O(n) time.",
    keywords: ["two pointers", "sliding window", "O(n)", "contiguous subarray", "sorted array", "longest substring"],
    concepts: [
      ["Two Pointers Pattern & Example", "Sorted/symmetric two-index movement reducing O(n^2) pairs to O(n)", 4, true],
      ["Sliding Window Pattern & Example", "Dynamic or fixed contiguous window expanding/shrinking in O(n)", 4, true],
      ["Optimization Reasoning", "Avoids redundant recomputation from brute-force nested loops", 2, false],
    ],
  }),
  q({
    title: "Dynamic Programming: Memoization vs Tabulation & Graphs (BFS/Dijkstra)",
    prompt:
      "What two properties identify a Dynamic Programming problem, how do Memoization and Tabulation differ, and when do you use BFS vs Dijkstra on graphs?",
    category: "Data Structures and Algorithms",
    difficulty: "Hard",
    groupTag: "DSA",
    referenceAnswer:
      "Dynamic Programming applies when a problem has Overlapping Subproblems and Optimal Substructure. Memoization is top-down recursion with a cache; Tabulation is bottom-up iteration filling a DP table (avoiding recursion stack overflow). For shortest paths in graphs, BFS finds the shortest path in unweighted graphs in O(V+E), whereas Dijkstra uses a priority queue to find shortest paths in weighted graphs with non-negative edge weights.",
    keywords: ["dynamic programming", "overlapping subproblems", "optimal substructure", "memoization", "tabulation", "BFS", "Dijkstra"],
    concepts: [
      ["DP Criteria (Overlapping + Substructure)", "Identifies repeated subproblems and optimal substructure", 4, true],
      ["Top-Down Memoization vs Bottom-Up Tabulation", "Recursive caching vs iterative table filling", 3, true],
      ["Unweighted BFS vs Weighted Dijkstra", "Queue-based unweighted shortest path vs min-heap weighted shortest path", 3, true],
    ],
  }),

  // ==================== MERN STACK ====================
  q({
    title: "Semantic HTML5, Accessibility (ARIA) & Forms",
    prompt:
      "Why is Semantic HTML5 important for accessibility and SEO, and how do ARIA attributes and proper form labels improve UX?",
    category: "HTML",
    difficulty: "Easy",
    groupTag: "MERN Frontend",
    referenceAnswer:
      "Semantic HTML5 tags like <header>, <nav>, <main>, <article>, <section>, and <footer> give meaningful structure instead of generic <div> blocks, helping search engines index content accurately and screen readers navigate landmarks. Pairing <label for='id'> with inputs, keyboard focusability, alt text on images, and ARIA attributes (like aria-label, aria-expanded) ensures assistive technologies work properly.",
    keywords: ["semantic HTML", "main", "article", "nav", "accessibility", "ARIA", "screen reader", "SEO", "label"],
    concepts: [
      ["Semantic Landmark Elements", "Uses meaningful tags (header, nav, main, article, footer) instead of div soup", 4, true],
      ["Accessibility & Screen Readers", "Supports keyboard users, screen reader landmarks, alt text, labels, and ARIA roles", 4, true],
      ["SEO Benefit", "Clear content hierarchy helps crawlers understand primary page sections", 2, false],
    ],
  }),
  q({
    title: "CSS Box Model, Specificity, Flexbox vs CSS Grid",
    prompt:
      "Explain the CSS Box Model (including box-sizing), CSS specificity rules, and when to choose Flexbox versus CSS Grid.",
    category: "CSS",
    difficulty: "Easy",
    groupTag: "MERN Frontend",
    referenceAnswer:
      "Every element follows the Box Model: content, padding, border, and margin. Setting box-sizing: border-box includes padding and border inside the declared width/height so layouts stay predictable. Specificity determines rule priority (Inline > ID > Class/Attribute/Pseudo-class > Element). Flexbox excels at one-dimensional row or column alignment, while CSS Grid handles two-dimensional rows and columns simultaneously.",
    keywords: ["box model", "border-box", "padding", "margin", "specificity", "Flexbox", "CSS Grid", "1D", "2D"],
    concepts: [
      ["Box Model & border-box", "Content, padding, border, margin and why border-box simplifies sizing", 4, true],
      ["Flexbox (1D) vs CSS Grid (2D)", "Axis-based 1D flow vs 2D grid tracks", 4, true],
      ["CSS Specificity Hierarchy", "Inline > ID > Class > Tag precedence resolution", 2, true],
    ],
  }),
  q({
    title: "JavaScript Event Loop, Microtask vs Macrotask Queue",
    prompt:
      "How does single-threaded JavaScript handle asynchronous code using the Call Stack, Event Loop, Callback Queue, and Microtask Queue?",
    category: "JavaScript",
    difficulty: "Hard",
    groupTag: "MERN Frontend",
    followUp: "Between Promise.then() and setTimeout(..., 0), which callback runs first and why?",
    referenceAnswer:
      "JavaScript executes synchronous frames on a single Call Stack. Async APIs (timers, network fetch) are handled by browser/Node APIs, and their callbacks enter queues once ready. The Event Loop waits until the Call Stack is empty, then drains the entire Microtask Queue (Promise.then/catch/finally, queueMicrotask) BEFORE picking the next task from the Macrotask/Callback Queue (setTimeout, DOM events).",
    keywords: ["event loop", "call stack", "microtask queue", "macrotask", "Promise", "setTimeout", "single threaded"],
    concepts: [
      ["Single Call Stack & Async Delegation", "Sync frames run on Call Stack while async waits run outside in runtime APIs", 3, true],
      ["Microtask Priority Over Macrotasks", "Promise callbacks in Microtask Queue run completely before next setTimeout/macrotask", 5, true],
      ["Event Loop Coordination", "Event Loop pushes queued callbacks onto Call Stack only when stack is empty", 2, true],
    ],
  }),
  q({
    title: "JavaScript Closures, Hoisting, let/const & Promises vs async/await",
    prompt:
      "Explain Closures in JavaScript, how let/const differ from var (Temporal Dead Zone), and how async/await builds on Promises.",
    category: "JavaScript",
    difficulty: "Medium",
    groupTag: "MERN Frontend",
    referenceAnswer:
      "A closure is formed when an inner function remembers and accesses variables from its outer lexical scope even after the outer function returns (used for private state, factories, and debouncing). var is function-scoped and hoisted initialized as undefined, whereas let and const are block-scoped and stay uninitialized in the Temporal Dead Zone until declaration. async/await is syntactic sugar over Promises that lets async code read synchronously with try/catch error handling.",
    keywords: ["closure", "lexical scope", "hoisting", "Temporal Dead Zone", "let", "const", "var", "async/await", "Promises"],
    concepts: [
      ["Closures & Lexical Scope", "Inner function retains access to outer scope after outer execution ends", 4, true],
      ["var vs let/const & TDZ", "Function vs block scoping and Temporal Dead Zone behavior before initialization", 3, true],
      ["Promises & async/await", "Cleaner promise chaining and try/catch error handling (plus Promise.all)", 3, true],
    ],
  }),
  q({
    title: "React Virtual DOM, Reconciliation & List Keys",
    prompt:
      "How do React's Virtual DOM and Reconciliation diffing work, and why should array indexes be avoided as React list keys when order changes?",
    category: "ReactJS",
    difficulty: "Medium",
    groupTag: "MERN React",
    referenceAnswer:
      "React keeps a lightweight in-memory tree representation (Virtual DOM / Fiber tree). When state or props update, React compares the previous and next trees (Reconciliation) and applies only minimal batched updates to the real browser DOM. Stable unique keys help React match existing items across renders; using array indices breaks component state/focus and causes wrong updates when items are inserted, deleted, or reordered.",
    keywords: ["Virtual DOM", "reconciliation", "diffing", "key prop", "array index", "re-render", "DOM"],
    concepts: [
      ["Virtual DOM & Minimal Real DOM Updates", "Compares UI snapshots in memory before patching changed DOM nodes", 4, true],
      ["Purpose of Stable Keys", "Uniquely identifies list elements across renders so React preserves component state", 4, true],
      ["Why Index Keys Fail on Mutations", "Reordering/deleting shifts indices and attaches wrong state/UI", 2, true],
    ],
  }),
  q({
    title: "React Hooks: useState, useEffect, useMemo, useCallback & State Management",
    prompt:
      "Explain React Hooks usage (useEffect dependencies & cleanup, useMemo vs useCallback) and when to use Context API vs Redux Toolkit.",
    category: "ReactJS",
    difficulty: "Medium",
    groupTag: "MERN React",
    followUp: "What happens if you omit a cleanup function inside useEffect when registering an interval or WebSocket listener?",
    referenceAnswer:
      "useState manages local state; useEffect synchronizes side effects with dependencies and returns a cleanup function to clear timers/subscriptions and prevent memory leaks. useMemo memoizes an expensive computed value, whereas useCallback memoizes a function reference passed to memoized children. Context API avoids prop drilling for moderate/theme/auth state, while Redux Toolkit scales better for complex global state, predictable slices, devtools, and frequent partial subscriptions.",
    keywords: ["useState", "useEffect", "cleanup", "dependency array", "useMemo", "useCallback", "Context API", "Redux Toolkit"],
    concepts: [
      ["useEffect Dependencies & Cleanup", "Dependency array controls runs; return function cleans up listeners/timers", 4, true],
      ["useMemo vs useCallback", "Memoizing computed values vs memoizing function references", 3, true],
      ["Context API vs Redux", "Simple prop-drilling/global settings vs complex multi-slice state and optimized selectors", 3, true],
    ],
  }),
  q({
    title: "Node.js Non-Blocking Event-Driven Architecture & Express Middleware",
    prompt:
      "How does Node.js handle thousands of concurrent requests on a single JS thread, and how do Express middleware and error handlers work?",
    category: "Node.js & Express.js",
    difficulty: "Medium",
    groupTag: "MERN Backend",
    followUp: "Why are CPU-heavy synchronous computations dangerous in a Node.js Express server?",
    referenceAnswer:
      "Node.js uses the V8 engine with a single-threaded Event Loop and libuv's async non-blocking I/O (plus libuv worker threads for filesystem/crypto ops). Because I/O waits do not block the main thread, Node handles high concurrency efficiently—though CPU-intensive loops will block all users. Express middleware functions execute sequentially on (req, res, next) for auth, logging, and parsing; a 4-argument (err, req, res, next) middleware handles errors centrally.",
    keywords: ["Node.js", "event loop", "non-blocking I/O", "libuv", "Express", "middleware", "next", "error handler"],
    concepts: [
      ["Event-Driven Non-Blocking I/O", "Single main JS loop delegates I/O via libuv without blocking other requests", 4, true],
      ["CPU-Bound Blocking Caveat", "Heavy synchronous CPU work stalls the event loop", 2, false],
      ["Express Middleware & Error Pipeline", "Sequential (req, res, next) pipeline and 4-arg centralized error handler", 4, true],
    ],
  }),
  q({
    title: "Express REST Authentication: JWT, Password Hashing & Security Best Practices",
    prompt:
      "How do you design secure user authentication in Node.js/Express using bcrypt and JWT, and protect routes with role-based access control?",
    category: "Node.js & Express.js",
    difficulty: "Medium",
    groupTag: "MERN Backend",
    referenceAnswer:
      "Passwords are never stored in plain text—salted and hashed with bcrypt/argon2 before saving in MongoDB. On login, bcrypt.compare validates credentials, and Express signs a short-lived JWT (and optionally an HttpOnly refresh token). Auth middleware verifies jwt.verify(token, secret), attaches req.user, and RBAC middleware checks req.user.role before allowing protected controller actions, alongside CORS, Helmet, and rate limiting.",
    keywords: ["bcrypt", "salt", "hash", "JWT", "middleware", "RBAC", "HttpOnly cookie", "CORS"],
    concepts: [
      ["Salted Password Hashing (bcrypt)", "Never store plaintext passwords; verify safely on login", 3, true],
      ["JWT Verification Middleware", "Verifies Bearer/cookie JWT signature & expiry and binds req.user", 4, true],
      ["RBAC & Web Hardening", "Role authorization middleware plus CORS/Helmet/rate-limit hygiene", 3, true],
    ],
  }),
  q({
    title: "MongoDB Schema Design: Embedding vs Referencing & ObjectId",
    prompt:
      "In MongoDB and Mongoose, when should you embed subdocuments versus referencing another collection using ObjectId?",
    category: "MongoDB & Mongoose",
    difficulty: "Medium",
    groupTag: "MERN Database",
    referenceAnswer:
      "Embed subdocuments when data has tight one-to-one or small bounded one-to-few containment and is almost always read/updated together (single atomic read/write, fewer joins, e.g., user addresses or quiz options). Use ObjectId references when arrays grow unboundedly (16MB BSON doc limit), entities are shared across many parents, or referenced records change independently (e.g., users, courses, large submission logs).",
    keywords: ["MongoDB", "Mongoose", "embedding", "referencing", "ObjectId", "16MB limit", "one-to-many", "populate"],
    concepts: [
      ["When to Embed", "Bounded child data read/updated together for fast single-document queries", 4, true],
      ["When to Reference (ObjectId)", "Unbounded arrays, shared many-to-many relations, avoiding 16MB doc bloat", 4, true],
      ["Mongoose populate / Lookup Note", "Fetching referenced docs cleanly without excessive N+1 queries", 2, false],
    ],
  }),
  q({
    title: "MongoDB Aggregation Pipeline, Indexing & Mongoose Optimization",
    prompt:
      "Explain how the MongoDB Aggregation Pipeline works ($match, $group, $lookup, $project) and how indexes + Mongoose .lean() improve API speed.",
    category: "MongoDB & Mongoose",
    difficulty: "Hard",
    groupTag: "MERN Database",
    referenceAnswer:
      "MongoDB Aggregation processes documents through ordered stages: filtering early with $match (to utilize indexes), joining collections with $lookup, aggregating metrics with $group, sorting with $sort, and shaping fields via $project. Adding single/compound indexes on frequent filter/sort keys avoids COLLSCANs. In Mongoose read endpoints, calling .lean() skips heavy Mongoose Document hydration and returns plain JS objects much faster.",
    keywords: ["aggregation pipeline", "$match", "$group", "$lookup", "compound index", "COLLSCAN", "lean()", "Mongoose"],
    concepts: [
      ["Key Aggregation Stages", "Filtering early with $match, grouping with $group, joining via $lookup, shaping output", 5, true],
      ["Indexing & Early $match Strategy", "Indexes speed queries and early $match shrinks pipeline input set", 3, true],
      ["Mongoose .lean() Optimization", "Skips Mongoose document wrapping for faster read-only queries", 2, false],
    ],
  }),

  // ==================== HR INTERVIEW & COMMUNICATION ====================
  q({
    title: "Why Should We Hire You? Strengths & Growth Areas",
    prompt:
      "Why should we hire you for a software engineering role, what is your biggest technical strength, and one area you are actively improving?",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Align your core strengths (such as solid Java/MERN full-stack fundamentals, fast debugging, and ownership of end-to-end features) directly with the team's needs. Share a concrete example proving your strength, and name a genuine growth area (like scaling distributed caching or deeper system design) along with actionable steps you are already taking to improve.",
    keywords: ["strength", "weakness", "improve", "value", "skills", "ownership", "example", "team"],
    concepts: [
      ["Role Fit & Value Proposition", "Connects relevant technical skills and attitude directly to engineering work", 4, true],
      ["Concrete Strength with Evidence", "Backs up claimed strength using a project, bug fix, or delivery example", 3, true],
      ["Self-Aware Constructive Weakness", "Honest improvement area paired with concrete steps being taken", 3, true],
    ],
    notes: "Evaluate clarity, confidence, honesty, and relevance without penalizing accent.",
  }),
  q({
    title: "Most Challenging Project & Resolving a Difficult Bug",
    prompt:
      "Tell me about the most challenging technical project you built and how you diagnosed and resolved a tough bug or architectural bottleneck.",
    category: "HR Interview",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 90,
    followUp: "If you rebuilt that project today, what one architectural change would you make?",
    referenceAnswer:
      "Use the STAR structure: describe the project's purpose and tech stack, explain the specific bottleneck or bug (e.g., slow API query, race condition, state sync issue), detail the systematic debugging steps (logs, profiler, reproducing locally, root cause analysis), describe the fix implemented, and quantify the resulting improvement or lesson learned.",
    keywords: ["project", "challenge", "debugging", "root cause", "architecture", "fix", "performance", "learned"],
    concepts: [
      ["Clear Project Context & Role", "Explains project goal, stack used, and candidate's personal contribution", 3, true],
      ["Systematic Root-Cause Debugging", "Reproducing issue, inspecting logs/network/DB, isolating exact cause", 4, true],
      ["Solution & Impact / Reflection", "Clean fix applied and measurable outcome or engineering takeaway", 3, true],
    ],
  }),
  q({
    title: "Teamwork, Conflict Resolution & Handling Feedback",
    prompt:
      "Describe a situation where you disagreed with a teammate on an implementation approach or received critical code-review feedback. How did you handle it?",
    category: "Communication Skills",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Explain that disagreements are best handled objectively rather than personally: listen actively to understand the teammate's reasoning, compare tradeoffs (maintainability, performance, timeline) with data or prototypes, stay open to better ideas during code reviews, and commit constructively once the team aligns on a decision.",
    keywords: ["teamwork", "conflict", "listen", "feedback", "code review", "tradeoffs", "collaborate", "respect"],
    concepts: [
      ["Active Listening & Respect", "Maintains professionalism and seeks to understand teammate's viewpoint", 4, true],
      ["Objective Technical Comparison", "Evaluates pros/cons or benchmarks rather than arguing ego", 3, true],
      ["Constructive Alignment", "Accepts valid feedback gracefully and supports shared team goals", 3, true],
    ],
  }),
  q({
    title: "Handling Tight Deadlines, Pressure & Priority Conflicts",
    prompt:
      "When you have multiple urgent tasks or a tight deadline approaching, how do you prioritize work without compromising code quality?",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Start by clarifying business impact and deadlines with stakeholders, breaking large features into critical-path MVP deliverables versus nice-to-haves, tackling blockers/dependencies early, communicating risks proactively before a deadline slips, and preserving essential tests/validation rather than pushing broken code.",
    keywords: ["deadline", "prioritize", "MVP", "communicate", "pressure", "testing", "blockers", "quality"],
    concepts: [
      ["Task Triage & Impact Prioritization", "Separates critical-path blockers from lower-priority polish", 4, true],
      ["Proactive Communication", "Flags scope tradeoffs or risks early to teammates/leads", 3, true],
      ["Quality Safeguards", "Maintains clean error handling and core verification even under time pressure", 3, false],
    ],
  }),
  q({
    title: "Career Goals (3-5 Years), Adaptability & Explaining Tech Clearly",
    prompt:
      "Where do you see yourself growing over the next 3 to 5 years, and how do you stay adaptable when learning a brand-new technology or explaining complex tech to non-technical teammates?",
    category: "Communication Skills",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Express structured ambition—deepening full-stack engineering depth, owning end-to-end scalable systems, mentoring juniors, and growing into a senior engineer/architect role. For new stacks, emphasize building small proof-of-concepts alongside official docs. When communicating with non-technical stakeholders, focus on user impact, business outcomes, timelines, and clear analogies rather than low-level jargon.",
    keywords: ["career goals", "3-5 years", "learn", "adaptability", "non-technical", "impact", "mentoring", "documentation"],
    concepts: [
      ["Realistic 3-5 Year Growth Vision", "Clear progression in technical ownership, architecture, and team contribution", 4, true],
      ["Structured Learning Approach", "Reading docs, building small prototypes, debugging hands-on", 3, true],
      ["Audience-Aware Communication", "Translating technical complexity into business value without heavy jargon", 3, true],
    ],
  }),
  q({
    title: "Tell Me About a Failure, Mistake, or Missed Target",
    prompt:
      "Describe a real mistake, failure, or missed commitment in a project or coursework. What went wrong, how did you take accountability, and what changed afterward?",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 90,
    followUp: "What specific habit or safeguard did you adopt afterward so that the same mistake would not happen again?",
    referenceAnswer:
      "Give an honest example without blaming others—for instance, underestimating integration testing time or pushing an unverified schema change. Explain how you owned the mistake immediately, notified teammates/leads, fixed the immediate issue calmly, and built a concrete safeguard such as writing pre-commit checks, breaking estimates into smaller milestones, or adding automated regression tests.",
    keywords: ["mistake", "failure", "accountability", "ownership", "learned", "fix", "safeguard", "improve"],
    concepts: [
      ["Honest Ownership Without Blame", "Accepts responsibility directly rather than shifting blame to teammates or external factors", 4, true],
      ["Recovery & Root Cause Analysis", "Explains clearly why the miss happened and how it was remediated", 3, true],
      ["Concrete Preventive Habit", "Shares a specific workflow change, checklist, or habit built from the lesson", 3, true],
    ],
  }),
  q({
    title: "Ownership & Taking Initiative Beyond Your Assigned Task",
    prompt:
      "Tell me about a time you noticed a gap or problem outside your assigned responsibility and stepped up proactively to fix or improve it.",
    category: "HR Interview",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 90,
    followUp: "How did you measure or verify that your initiative actually helped your team?",
    referenceAnswer:
      "Describe a concrete situation such as automating a repetitive setup step, writing shared API error-handling helpers, documenting confusing onboarding instructions, or fixing an edge-case validation bug before demo day. Highlight why you stepped up without being asked, how you collaborated with teammates before merging, and the measurable time or reliability improvement it delivered.",
    keywords: ["initiative", "ownership", "proactive", "improved", "team", "automation", "impact", "beyond"],
    concepts: [
      ["Proactive Problem Spotting", "Identifies a genuine bottleneck or gap without waiting for instructions", 4, true],
      ["Constructive Execution", "Implements cleanly while coordinating with teammates", 3, true],
      ["Tangible Team Impact", "Articulates time saved, bugs prevented, or developer experience improved", 3, true],
    ],
  }),
  q({
    title: "Handling Unclear or Changing Requirements Mid-Project",
    prompt:
      "Imagine your project lead or client changes key requirements halfway through development while the deadline stays fixed. How do you respond?",
    category: "HR Interview",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 90,
    followUp: "How do you avoid wasting days building the wrong thing when requirements are vague at the start?",
    referenceAnswer:
      "Stay calm and solution-focused: clarify exact acceptance criteria in writing, assess the engineering impact on current work and deadline, propose scope trade-offs (splitting must-have features vs Phase-2 enhancements), break reusable components apart to minimize rework, and align early via quick wireframes or API contracts before coding.",
    keywords: ["requirements", "change", "clarify", "scope", "tradeoffs", "rework", "agile", "communicate"],
    concepts: [
      ["Structured Clarification & Alignment", "Asks focused questions and confirms expectations before coding", 4, true],
      ["Scope & Impact Negotiation", "Communicates schedule/quality trade-offs transparently and proposes MVP options", 3, true],
      ["Modular Execution to Reduce Rework", "Adapts cleanly using modular interfaces and incremental milestones", 3, false],
    ],
  }),
  q({
    title: "Learning a New Technology Stack Under a Short Deadline",
    prompt:
      "Tell me about a time you had to learn an unfamiliar language, framework, or tool quickly to deliver a task. What was your learning strategy?",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    followUp: "How did you gain confidence that your solution followed best practices and had no hidden pitfalls?",
    referenceAnswer:
      "Focus on pragmatic fast learning: start with official quickstart docs and core mental models rather than long passive tutorials, build a tiny working spike/prototype within hours, verify edge cases against documentation or senior code reviews, and apply clean error handling and tests before integrating into the main project.",
    keywords: ["learn fast", "documentation", "prototype", "unfamiliar", "strategy", "practice", "review", "deadline"],
    concepts: [
      ["Actionable Fast-Learning Plan", "Combines official docs, core concepts, and a quick hands-on spike", 4, true],
      ["Focused Scope Execution", "Learns what is needed to deliver reliably instead of getting lost in trivia", 3, true],
      ["Quality & Pitfall Verification", "Validates edge cases via testing, docs, or mentor/peer feedback", 3, false],
    ],
  }),
  q({
    title: "Dealing With an Uncooperative or Struggling Teammate",
    prompt:
      "In a group project, if a teammate is falling behind or missing check-ins right before submission, how do you handle the situation?",
    category: "HR Interview",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 90,
    followUp: "At what point would you escalate to a mentor or lead, and how would you frame it?",
    referenceAnswer:
      "Start with empathy via a private one-on-one check-in rather than public blame—uncover whether they are blocked technically, overloaded, or confused about expectations. Pair briefly or break their module into concrete subtasks with clear checkpoints. If critical blockers remain close to deadline, escalate factually to the mentor with risk impact and mitigation options so team delivery stays protected.",
    keywords: ["teammate", "empathy", "one-on-one", "unblock", "pair", "checkpoints", "escalate", "delivery"],
    concepts: [
      ["Private, Empathetic First Check-In", "Seeks root blocker respectfully instead of blaming publicly", 4, true],
      ["Supportive Task Breakdown & Unblocking", "Offers pairing, clear subtasks, and intermediate checkpoints", 3, true],
      ["Timely Factual Escalation", "Raises deadline risks objectively to mentor/lead only after direct support", 3, true],
    ],
  }),
  q({
    title: "Why This Company, Role Motivation & Long-Term Commitment",
    prompt:
      "What motivates you to join an entry-level software engineering role like ours, what do you look for in a team culture, and how do you decide to grow long-term with a company?",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Show genuine curiosity about engineering craftsmanship, real production impact, mentorship, and structured problem solving. Highlight alignment between personal values (ownership, continuous learning, collaborative code reviews) and long-term growth opportunities inside the organization—earning deeper technical scope rather than hopping roles prematurely.",
    keywords: ["motivation", "culture", "growth", "long-term", "mentorship", "impact", "commitment", "engineering"],
    concepts: [
      ["Authentic Role & Engineering Motivation", "Connects passion for building reliable software with real-world problem solving", 4, true],
      ["Alignment With Collaborative Culture", "Values mentorship, feedback, accountability, and continuous learning", 3, true],
      ["Grounded Long-Term Commitment", "Sees clear growth path by earning responsibility and mastering engineering depth", 3, false],
    ],
  }),
  q({
    title: "Relocation Flexibility, Shifts, On-Site Readiness & Training Commitment",
    prompt:
      "How do you approach relocating to a new city, working in structured on-site teams, adapting across project shifts, and completing intensive onboarding training?",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 60,
    referenceAnswer:
      "Demonstrate practical readiness and positive attitude: willingness to relocate where the engineering team operates, enthusiasm for collaborative in-person onboarding/training programs, adaptability when occasional release support or project schedules require flexibility, and realistic planning around personal organization.",
    keywords: ["relocation", "on-site", "onboarding", "training", "flexible", "adaptable", "team", "commitment"],
    concepts: [
      ["Clear Willingness & Practical Readiness", "Positive openness to relocation, on-site collaboration, and onboarding rigor", 4, true],
      ["Adaptability to Project Needs", "Professional mindset toward occasional release windows or shift rotations", 3, true],
      ["Sincere & Structured Communication", "Answers directly and confidently without hesitation or ambiguity", 3, false],
    ],
  }),
  q({
    title: "Ethical Dilemma, Code Integrity & Doing the Right Thing Under Pressure",
    prompt:
      "Suppose a deadline is tight and someone suggests bypassing security checks, copying unverified code without understanding it, or hiding a known defect during a demo. How would you respond?",
    category: "HR Interview",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 90,
    referenceAnswer:
      "Take a clear ethical stance: never ship known security flaws, falsify test outcomes, or demo deceptive behavior. Explain calmly why shortcuts create bigger production or trust damage, propose safe honest alternatives (flagging known limitations transparently, scoping the demo to verified flows, or fixing critical checks before release), and stand firm on engineering integrity.",
    keywords: ["ethics", "integrity", "security", "honesty", "transparent", "shortcut", "trust", "quality"],
    concepts: [
      ["Uncompromising Integrity", "Refuses to falsify results, bypass security, or mislead stakeholders", 4, true],
      ["Constructive Transparent Alternative", "Proposes honest scoping or safe mitigation under deadline pressure", 3, true],
      ["Awareness of Trust & Risk", "Explains long-term harm to users, team credibility, and system safety", 3, false],
    ],
  }),
  q({
    title: "Managing Stress, Rejections & Staying Consistent",
    prompt:
      "Preparing for technical placements and tough sprints can be stressful when rejections or bugs pile up. How do you stay composed, learn from setbacks, and maintain consistency?",
    category: "HR Interview",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Explain healthy coping and structured reflection: treat rejections or bugs as diagnostic data rather than personal failure, break preparation into daily manageable blocks, journal weak topics to revisit systematically, rest well to keep problem-solving sharp, and lean on peer study or mock practice for steady momentum.",
    keywords: ["stress", "rejection", "resilience", "consistency", "reflection", "routine", "composed", "feedback"],
    concepts: [
      ["Emotional Resilience & Composure", "Handles pressure and rejection constructively without burning out", 4, true],
      ["Diagnostic Improvement Loop", "Turns interview setbacks or tough bugs into focused practice items", 3, true],
      ["Sustainable Daily Routine", "Balances focused deep work with rest and steady habits", 3, false],
    ],
  }),
  q({
    title: "Proudest Technical Achievement & End-to-End Ownership",
    prompt:
      "Walk me through the project or accomplishment you are most proud of building from scratch. Why does it stand out to you, and what key design decision did you make?",
    category: "HR Interview",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 90,
    followUp: "If 10x more users started using that project tomorrow, what part would you scale or harden first?",
    referenceAnswer:
      "Choose a meaningful project showing end-to-end ownership: state the real user problem solved, explain the architecture and your personal implementation decisions (database modeling, auth/security, performance optimization), describe testing/deployment, and highlight why the outcome matters and what you would scale next.",
    keywords: ["proud", "architecture", "ownership", "design decision", "end-to-end", "user", "impact", "scale"],
    concepts: [
      ["End-to-End Ownership Story", "Clearly frames problem, personal engineering role, and deployed outcome", 4, true],
      ["Thoughtful Design Rationale", "Explains why a specific tech, schema, or tradeoff decision was chosen", 3, true],
      ["Growth & Scalability Awareness", "Identifies realistic next bottlenecks or improvements", 3, false],
    ],
  }),
  q({
    title: "Explaining a Technical Architecture Tradeoff to a Non-Technical Client",
    prompt:
      "How would you explain to a non-technical business client why a feature needs two extra days for database indexing, validation, and testing instead of shipping immediately?",
    category: "Communication Skills",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 90,
    followUp: "If the client still pushes back and insists on launching earlier, how would you respond?",
    referenceAnswer:
      "Translate technical risk into concrete business impact without jargon: use clear analogies (like checking brakes before opening a highway), quantify user impact (preventing slow checkout pages or lost customer records during peak traffic), give transparent milestone dates, and offer a phased option if partial verified functionality can safely go live sooner.",
    keywords: ["client", "non-technical", "analogy", "business impact", "risk", "reliability", "tradeoff", "timeline"],
    concepts: [
      ["Jargon-Free Clarity & Analogies", "Avoids low-level buzzwords and explains plainly for business audiences", 4, true],
      ["Connects Engineering to Business Risk", "Frames testing/indexing in terms of user trust, uptime, and data safety", 3, true],
      ["Constructive Phased Options", "Offers transparent timelines and safe phased alternatives rather than just saying no", 3, true],
    ],
  }),
  q({
    title: "Active Listening & Clarifying Ambiguous Instructions",
    prompt:
      "Imagine your manager gives a quick verbal briefing with several assumptions and missing edge cases. How do you confirm full understanding before starting implementation?",
    category: "Communication Skills",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Practice structured active listening: take brief notes during the briefing, paraphrase key goals and edge cases back in your own words to verify alignment, ask targeted high-leverage questions about edge cases and priorities, and follow up with a concise written summary of agreed scope and timeline.",
    keywords: ["active listening", "paraphrase", "clarify", "notes", "summary", "edge cases", "alignment", "questions"],
    concepts: [
      ["Paraphrasing & Verification", "Repeats back goals and assumptions in own words to eliminate misunderstandings", 4, true],
      ["Targeted Clarifying Questions", "Asks focused questions about edge cases, data rules, and acceptance criteria", 3, true],
      ["Concise Written Recap", "Sends brief written bullet points confirming scope before heavy execution", 3, false],
    ],
  }),
  q({
    title: "Delivering Constructive Peer Feedback Respectfully",
    prompt:
      "Suppose you notice repeated naming issues, missing error handling, or inefficient loops in a teammate's pull request. How do you deliver feedback so it feels helpful rather than critical?",
    category: "Communication Skills",
    difficulty: "Medium",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Focus feedback strictly on the code and shared quality rather than the person: start by acknowledging what works well, frame suggestions objectively with 'why' and concrete examples or alternatives, avoid harsh/sarcastic tone, distinguish blocking bugs from optional style preferences, and pair briefly when discussion runs long.",
    keywords: ["feedback", "code review", "respectful", "objective", "suggest", "why", "collaborate", "constructively"],
    concepts: [
      ["Focus on Code, Not Person", "Uses respectful, neutral language centered on maintainability and correctness", 4, true],
      ["Actionable Examples & Rationale", "Explains why the change helps and gives a clear suggested fix", 3, true],
      ["Balanced Tone & Prioritization", "Separates critical fixes from minor nitpicks and acknowledges strengths", 3, false],
    ],
  }),
  q({
    title: "Handling Unexpected Client or Manager Criticism Calmly",
    prompt:
      "During a live project review, a senior reviewer strongly criticizes your UI layout or API response structure in front of the group. How do you react in that moment and afterward?",
    category: "Communication Skills",
    difficulty: "Easy",
    groupTag: "HR",
    duration: 75,
    referenceAnswer:
      "Stay composed and non-defensive in front of the group: listen without interrupting, thank them for surfacing the concern, ask one clarifying question to capture the exact expectation, briefly share context only if relevant without arguing, document action items, and follow up promptly with an improved iteration.",
    keywords: ["criticism", "calm", "non-defensive", "listen", "clarify", "action items", "follow up", "professional"],
    concepts: [
      ["Composure & Non-Defensive Listening", "Stays calm, respectful, and avoids arguing emotionally during review", 4, true],
      ["Clarifying Exact Expectations", "Turns broad criticism into specific, actionable requirements", 3, true],
      ["Prompt Follow-Up Execution", "Incorporates agreed changes quickly and closes the feedback loop", 3, false],
    ],
  }),
];

async function seedFullStackInterviewBank({ keepConnectionOpen = false } = {}) {
  if (!keepConnectionOpen) {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is required.");
    }
    await mongoose.connect(process.env.MONGO_URI);
  }

  await interviewCategoryRepo.ensureDefaultCategories();

  const adminUser =
    (await User.findOne({ email: "coreadmin@secureexam.com" }).lean()) ||
    (await User.findOne({ role: "admin" }).lean());
  const creatorEmail = (adminUser?.email || "coreadmin@secureexam.com").toLowerCase().trim();
  const creatorId = adminUser?._id || null;

  let upsertedQuestions = 0;
  const categoryCounts = {};

  for (const item of FULL_STACK_QUESTIONS) {
    categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;

    const qDoc = await InterviewQuestion.findOneAndUpdate(
      { title: item.title },
      {
        $set: {
          title: item.title,
          questionDescription: item.questionDescription,
          category: item.category,
          difficulty: item.difficulty,
          groupTag: item.groupTag,
          expectedAnswerDurationSeconds: item.expectedAnswerDurationSeconds,
          followUpQuestion: item.followUpQuestion,
          isArchived: false,
          createdBy: creatorEmail,
          createdById: creatorId,
        },
        $setOnInsert: {
          maxMarks: item.maxMarks,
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
            conceptualCorrectness: { weight: 30, guidance: "Core understanding of the fundamental principle." },
            technicalAccuracy: { weight: 30, guidance: "Accurate terminology, behavior, and technical details." },
            explanationClarity: { weight: 20, guidance: "Structured, coherent verbal explanation." },
            completeness: { weight: 20, guidance: "Covers expected concepts, edge cases, or practical examples." },
          },
          evaluationMode: "semantic_rubric",
          semanticEvaluationNotes: item.rubric.semanticEvaluationNotes,
          rubricVersion: 2,
          updatedBy: creatorEmail,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    upsertedQuestions += 1;
  }

  const totalQuestionsInDb = await InterviewQuestion.countDocuments({ isArchived: false });
  const result = {
    seeded: true,
    addedOrUpdatedQuestions: upsertedQuestions,
    totalActiveQuestionsInBank: totalQuestionsInDb,
    categoryCounts,
  };

  console.log(JSON.stringify(result, null, 2));

  if (!keepConnectionOpen) {
    await mongoose.disconnect();
  }
  return result;
}

if (require.main === module) {
  seedFullStackInterviewBank().catch((err) => {
    console.error("Failed to seed Full Stack AI Interview Question Bank:", err);
    process.exit(1);
  });
}

module.exports = { seedFullStackInterviewBank, FULL_STACK_QUESTIONS };
