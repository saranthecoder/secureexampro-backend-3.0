require("dotenv").config();
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const migration001 = require("./001_coding_module_indexes");
const migration002 = require("./002_coding_reporting_indexes");
const migration003 = require("./003_interview_module_indexes");
const migration004 = require("./004_interview_engine_indexes");

const MIGRATIONS = [migration001, migration002, migration003, migration004];

async function runMigrations(direction = "up") {
  await connectDB();
  const migrationsCol = mongoose.connection.db.collection("_migrations");

  if (direction === "down") {
    for (const m of [...MIGRATIONS].reverse()) {
      const applied = await migrationsCol.findOne({ id: m.id });
      if (applied) {
        await m.down();
        await migrationsCol.deleteOne({ id: m.id });
        console.log(`Rolled back migration: ${m.id}`);
      }
    }
  } else {
    for (const m of MIGRATIONS) {
      const applied = await migrationsCol.findOne({ id: m.id });
      if (!applied) {
        await m.up();
        await migrationsCol.insertOne({ id: m.id, description: m.description, appliedAt: new Date() });
        console.log(`Applied migration: ${m.id}`);
      } else {
        await m.up(); // ensure indexes stay synchronized idempotently
        console.log(`Verified migration: ${m.id}`);
      }
    }
  }

  await mongoose.disconnect();
}

if (require.main === module) {
  const dir = process.argv[2] === "down" ? "down" : "up";
  runMigrations(dir)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}

module.exports = { runMigrations };
