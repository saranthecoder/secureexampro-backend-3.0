const InterviewCategory = require("../../models/interview/InterviewCategory");

const DEFAULT_CATEGORIES = [
  { name: "Java Fundamentals", description: "JVM internals, primitives, control flow, strings, memory basics." },
  { name: "Object-Oriented Programming", description: "Classes, objects, encapsulation, inheritance, polymorphism, abstraction." },
  { name: "Java Collections", description: "List, Set, Map, Queue, Comparator, hashing, and time complexities." },
  { name: "Exception Handling", description: "Checked/unchecked exceptions, try-with-resources, custom exceptions." },
  { name: "Java 8+ & Multithreading", description: "Streams, Lambdas, Optional, Functional Interfaces, Threads, ExecutorService." },
  { name: "JDBC", description: "Connection lifecycle, PreparedStatement, transactions, result sets." },
  { name: "SQL and MySQL", description: "Joins, indexing, normalization, transactions, aggregations, queries." },
  { name: "HTML", description: "Semantic markup, accessibility, forms, SEO, DOM structure." },
  { name: "CSS", description: "Flexbox, Grid, specificity, responsive layout, cascade." },
  { name: "JavaScript", description: "Closures, event loop, promises, prototypes, ES6+, async/await." },
  { name: "ReactJS", description: "Components, hooks, state management, rendering lifecycle, performance." },
  { name: "Node.js & Express.js", description: "Event-driven non-blocking I/O, REST routing, middleware, JWT auth, streams." },
  { name: "MongoDB & Mongoose", description: "Document modeling, aggregation pipeline, indexing, schemas, lean queries." },
  { name: "Spring Boot", description: "DI/IoC, REST controllers, JPA, profiles, security, microservices." },
  { name: "Data Structures and Algorithms", description: "Arrays, trees, graphs, sorting, dynamic programming, complexity." },
  { name: "Problem Solving", description: "Analytical debugging, system tradeoffs, edge-case reasoning." },
  { name: "HR Interview", description: "Culture fit, career goals, adaptability, conflict resolution." },
  { name: "Communication Skills", description: "Clarity, articulation, structured storytelling, active listening." },
];

function toSlug(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

class InterviewCategoryRepository {
  async ensureDefaultCategories() {
    const ops = DEFAULT_CATEGORIES.map((cat) => {
      const slug = toSlug(cat.name);
      return {
        updateOne: {
          filter: { slug },
          update: {
            $setOnInsert: {
              name: cat.name,
              slug,
              description: cat.description,
              isDefault: true,
              createdBy: "system",
            },
          },
          upsert: true,
        },
      };
    });
    if (ops.length > 0) {
      await InterviewCategory.bulkWrite(ops, { ordered: false }).catch(() => {});
    }
  }

  async findAll() {
    await this.ensureDefaultCategories();
    return InterviewCategory.find({}).sort({ isDefault: -1, name: 1 }).lean();
  }

  async findByName(name) {
    const slug = toSlug(name);
    if (!slug) return null;
    return InterviewCategory.findOne({ slug }).lean();
  }

  async findById(categoryId) {
    return InterviewCategory.findById(categoryId).lean();
  }

  async createCategory({ name, description = "", createdBy = "admin", isDefault = false }) {
    const slug = toSlug(name);
    return InterviewCategory.create({
      name: String(name).trim(),
      slug,
      description: String(description || "").trim(),
      isDefault,
      createdBy: String(createdBy || "admin").toLowerCase().trim(),
    });
  }

  async deleteById(categoryId) {
    return InterviewCategory.findByIdAndDelete(categoryId).lean();
  }
}

module.exports = new InterviewCategoryRepository();
module.exports.DEFAULT_CATEGORIES = DEFAULT_CATEGORIES;
module.exports.toSlug = toSlug;
