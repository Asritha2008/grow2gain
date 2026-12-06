/**
 * import_telangana_villages.js
 * Imports official LGD village and mandal data for Telangana into MySQL `telangana_villages` table.
 * Uses the exact 33 Telangana district spellings from the existing dropdown (`locations` table).
 * Re-runnable: drops/clears existing records and reloads.
 * 
 * Uses MySQL as the ONLY database.
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '..', 'GROW2GAIN_SIMPLE', '.env') });

const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = parseInt(process.env.DB_PORT || '3306', 10);
const DB_USER = process.env.DB_USER || 'root';
const DB_PASSWORD = process.env.DB_PASSWORD || '';
const DB_NAME = process.env.DB_NAME || 'crop_recommendation_db';

const JSON_DATA_PATH = path.join(__dirname, '..', 'ml', 'data', 'telangana_villages.json');

async function main() {
  console.log('======================================================================');
  console.log('IMPORT TELANGANA VILLAGES (LGD Export -> MySQL)');
  console.log('======================================================================');

  if (!fs.existsSync(JSON_DATA_PATH)) {
    console.error(`[Error] Data file not found: ${JSON_DATA_PATH}`);
    process.exit(1);
  }

  const rawData = fs.readFileSync(JSON_DATA_PATH, 'utf8');
  const records = JSON.parse(rawData);
  console.log(`Loaded ${records.length} village records from JSON.`);

  let connection;
  try {
    connection = await mysql.createConnection({
      host: DB_HOST,
      port: DB_PORT,
      user: DB_USER,
      password: DB_PASSWORD,
      database: DB_NAME
    });
    console.log(`Connected to MySQL (${DB_NAME}) on ${DB_HOST}:${DB_PORT}`);

    // 1. Create table if not exists
    const createTableSql = `
      CREATE TABLE IF NOT EXISTS telangana_villages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        district VARCHAR(100) NOT NULL,
        mandal VARCHAR(100) NOT NULL,
        village VARCHAR(150) NOT NULL,
        INDEX idx_telangana_district (district)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `;
    await connection.query(createTableSql);
    console.log('Table `telangana_villages` verified/created.');

    // 2. Clear existing records to ensure re-runnability
    await connection.query('DELETE FROM telangana_villages');
    console.log('Cleared existing rows from `telangana_villages`.');

    // 3. Batch insert
    const BATCH_SIZE = 1000;
    for (let i = 0; i < records.length; i += BATCH_SIZE) {
      const batch = records.slice(i, i + BATCH_SIZE);
      const values = batch.map(r => [r.district, r.mandal, r.village]);
      await connection.query(
        'INSERT INTO telangana_villages (district, mandal, village) VALUES ?',
        [values]
      );
    }
    console.log(`Successfully inserted ${records.length} records.`);

    // 4. Verification: Count per district and total
    const [districtCounts] = await connection.query(`
      SELECT district, COUNT(*) AS count
      FROM telangana_villages
      GROUP BY district
      ORDER BY district ASC
    `);

    console.log('\nRow Count Per District (33 Districts):');
    console.log('--------------------------------------------------');
    for (const row of districtCounts) {
      console.log(`  ${row.district.padEnd(25)} : ${row.count} villages`);
    }
    console.log('--------------------------------------------------');

    const [totalRow] = await connection.query('SELECT COUNT(*) AS total FROM telangana_villages');
    const totalCount = totalRow[0].total;
    console.log(`TOTAL IMPORTED VILLAGES: ${totalCount} (Expected: 11,195)`);

    if (totalCount === 11195 && districtCounts.length === 33) {
      console.log('\n>>> SUCCESS: All 11,195 villages imported across 33 districts! <<<');
    } else {
      console.warn(`\n[Warning] Row count mismatch. Expected 11195 rows and 33 districts, got ${totalCount} rows and ${districtCounts.length} districts.`);
    }

  } catch (err) {
    console.error('[Import Error]:', err.message);
    process.exit(1);
  } finally {
    if (connection) await connection.end();
  }
}

main();
