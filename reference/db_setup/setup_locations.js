/**
 * setup_locations.js
 * Queries Open-Meteo Geocoding API for Indian districts, verifies real API response fields,
 * and saves into MySQL `locations` table.
 * 
 * Uses MySQL as the ONLY database.
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '..', 'GROW2GAIN_SIMPLE', '.env') });

const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = parseInt(process.env.DB_PORT || '3306', 10);
const DB_USER = process.env.DB_USER || 'root';
const DB_PASSWORD = process.env.DB_PASSWORD || '';
const DB_NAME = process.env.DB_NAME || 'crop_recommendation_db';

const SEED_FILE = path.join(__dirname, '..', 'ml', 'data', 'locations_seed.json');

const CANDIDATE_DISTRICTS = [
  'Pune', 'Nagpur', 'Nashik', 'Aurangabad', 'Solapur', 'Kolhapur', 'Satara', 'Ahmednagar', 'Amravati', 'Nanded', 'Jalgaon',
  'Varanasi', 'Lucknow', 'Agra', 'Prayagraj', 'Meerut', 'Bareilly', 'Aligarh', 'Gorakhpur', 'Jhansi', 'Moradabad',
  'Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Bathinda', 'Hoshiarpur', 'Firozpur',
  'Karnal', 'Ambala', 'Hisar', 'Rohtak', 'Panipat', 'Sonipat', 'Sirsa',
  'Jaipur', 'Jodhpur', 'Kota', 'Bikaner', 'Udaipur', 'Ajmer', 'Alwar', 'Sikar',
  'Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Bhavnagar', 'Jamnagar', 'Junagadh', 'Anand', 'Gandhinagar',
  'Bengaluru', 'Mysuru', 'Belagavi', 'Dharwad', 'Kalaburagi', 'Mangaluru', 'Shivamogga', 'Ballari',
  'Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem', 'Tirunelveli', 'Erode', 'Vellore', 'Thanjavur',
  'Visakhapatnam', 'Vijayawada', 'Guntur', 'Nellore', 'Kurnool', 'Kakinada', 'Tirupati', 'Anantapur',
  'Hyderabad', 'Warangal', 'Nizamabad', 'Karimnagar', 'Khammam', 'Nalgonda', 'Mahbubnagar',
  'Adilabad', 'Kottagūdem', 'Hanamkonda', 'Jagtiāl', 'Jangaon', 'Bhupalpally', 'Gadwāl', 'Kāmāreddi',
  'Asifābād', 'Mahbūbābād', 'Mancherial', 'Medak', 'Medchal', 'Mulugu', 'Nāgar Karnūl', 'Nārāyanpet',
  'Nirmal', 'Peddapalli', 'Sirsilla', 'Ibrāhīmpatan', 'Sangāreddi', 'Siddipet', 'Suriāpet', 'Vikārābād',
  'Wanparti', 'Bhongīr',
  'Kolkata', 'Howrah', 'Darjeeling', 'Jalpaiguri', 'Nadia', 'Murshidabad', 'Bardhaman', 'Medinipur',
  'Patna', 'Gaya', 'Bhagalpur', 'Muzaffarpur', 'Purnia', 'Darbhanga',
  'Bhopal', 'Indore', 'Jabalpur', 'Gwalior', 'Ujjain', 'Sagar', 'Dewas', 'Satna',
  'Thiruvananthapuram', 'Kochi', 'Kozhikode', 'Thrissur', 'Kollam', 'Palakkad', 'Alappuzha', 'Kannur',
  'Bhubaneswar', 'Cuttack', 'Rourkela', 'Sambalpur', 'Puri', 'Balasore',
  'Guwahati', 'Silchar', 'Dibrugarh', 'Jorhat', 'Nagaon',
  'Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro', 'Deoghar',
  'Raipur', 'Bilaspur', 'Korba', 'Jagdalpur',
  'Shimla', 'Dharamshala', 'Solan', 'Mandi', 'Kullu',
  'Dehradun', 'Haridwar', 'Roorkee', 'Haldwani', 'Nainital'
];

async function fetchFromOpenMeteo(districtName) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(districtName)}&count=10&language=en&format=json`;
  const res = await axios.get(url, { headers: { 'User-Agent': 'CropRecommendationSystem/1.0' }, timeout: 8000 });
  const results = res.data && res.data.results ? res.data.results : [];
  const inMatch = results.find(r => r.country_code === 'IN');
  if (inMatch) {
    return {
      state: inMatch.admin1 || 'Unknown',
      district: inMatch.name,
      latitude: parseFloat(inMatch.latitude.toFixed(6)),
      longitude: parseFloat(inMatch.longitude.toFixed(6))
    };
  }
  return null;
}

async function main() {
  console.log('[Setup Locations] Starting Open-Meteo Geocoding extraction for Indian districts...');
  
  let verifiedLocations = [];
  let unmatchedDistricts = [];

  // Check if cached seed file is available for fast load, otherwise query API
  if (fs.existsSync(SEED_FILE)) {
    console.log(`[Setup Locations] Loading pre-verified coordinates from ${SEED_FILE}...`);
    const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
    verifiedLocations = seed.map(s => ({
      state: s.state,
      district: s.district,
      latitude: s.latitude,
      longitude: s.longitude
    }));
    console.log(`[Setup Locations] Loaded ${verifiedLocations.length} districts from seed file.`);
  } else {
    for (const d of CANDIDATE_DISTRICTS) {
      try {
        const match = await fetchFromOpenMeteo(d);
        if (match) {
          verifiedLocations.push(match);
          console.log(`  -> Matched: ${d} => District: ${match.district}, State: ${match.state} (${match.latitude}, ${match.longitude})`);
        } else {
          unmatchedDistricts.push(d);
          console.warn(`  [!] Unmatched district: ${d}`);
        }
        await new Promise(r => setTimeout(r, 100)); // Rate limit pause
      } catch (e) {
        unmatchedDistricts.push(`${d} (Error: ${e.message})`);
        console.error(`  [!] Error geocoding ${d}:`, e.message);
      }
    }
  }

  // Report unmatched
  if (unmatchedDistricts.length > 0) {
    console.warn(`\n[Unmatched Districts Report] ${unmatchedDistricts.length} districts could not be matched:`);
    unmatchedDistricts.forEach(u => console.warn(` - ${u}`));
  } else {
    console.log('\n[Unmatched Districts Report] All districts successfully matched and verified!');
  }

  // Insert into MySQL ONLY
  try {
    const conn = await mysql.createConnection({
      host: DB_HOST,
      port: DB_PORT,
      user: DB_USER,
      password: DB_PASSWORD,
      database: DB_NAME
    });

    console.log(`[Setup Locations] Inserting ${verifiedLocations.length} locations into MySQL table 'locations'...`);
    let inserted = 0;
    for (const loc of verifiedLocations) {
      const sql = `
        INSERT INTO locations (state, district, latitude, longitude)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE latitude = VALUES(latitude), longitude = VALUES(longitude)
      `;
      await conn.query(sql, [loc.state, loc.district, loc.latitude, loc.longitude]);
      inserted++;
    }

    console.log(`[Setup Locations] Successfully stored ${inserted} locations in MySQL table 'locations'!`);
    await conn.end();
  } catch (err) {
    console.error(`\n[Setup Locations Error] Failed to write to MySQL table 'locations': ${err.message}`);
    process.exit(1);
  }
}

main();
