import Database from 'better-sqlite3';
import fs from 'fs';
import { DATABASE_PATH } from './config';

// Создаем папку если она не существует
const dbDir = process.cwd() + '/lib/database';
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

console.log('🔧 Database init: Using path:', DATABASE_PATH);

let db: Database.Database | null = null;

export const getDB = () => {
  if (db) {
    return db;
  }

  try {
    // ИСПОЛЬЗУЕМ ЕДИНЫЙ ПУТЬ ИЗ CONFIG
    db = new Database(DATABASE_PATH);
    
    // Включаем WAL mode для лучшей конкурентности
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    
    console.log('✅ Database connection established:', DATABASE_PATH);
    return db;
  } catch (error) {
    console.error('❌ Error opening database:', error);
    throw error;
  }
};

export const initDB = async (): Promise<boolean> => {
  try {
    console.log('🔧 Initializing database tables...');
    
    const db = getDB(); // Используем getDB вместо создания нового соединения
    
    // Создаем ВСЕ таблицы которые нужны
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        is_verified BOOLEAN DEFAULT FALSE,
        is_locked BOOLEAN DEFAULT FALSE,
        lock_until DATETIME,
        failed_attempts INTEGER DEFAULT 0,
        last_login DATETIME
      )
    `);
    
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        target_score INTEGER DEFAULT 80,
        deadline DATE,
        preferred_intensity TEXT DEFAULT 'medium',
        grade INTEGER DEFAULT 11,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      )
    `);
    
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        subject_name TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        UNIQUE(user_id, subject_name)
      )
    `);
    
    db.exec(`
      CREATE TABLE IF NOT EXISTS verification_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        code TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        used BOOLEAN DEFAULT FALSE,
        attempts INTEGER DEFAULT 0
      )
    `);
    
    // Таблицы для безопасности
    db.exec(`
      CREATE TABLE IF NOT EXISTS rate_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT UNIQUE NOT NULL,
        requests INTEGER DEFAULT 1,
        first_request DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_request DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    db.exec(`
      CREATE TABLE IF NOT EXISTS verification_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        success BOOLEAN DEFAULT FALSE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    db.exec(`
      CREATE TABLE IF NOT EXISTS login_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        ip_address TEXT,
        user_agent TEXT,
        success BOOLEAN DEFAULT FALSE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    console.log('✅ All database tables created successfully');
    return true;
  } catch (error) {
    console.error('❌ Error creating tables:', error);
    throw error;
  }
};

export const closeDatabase = () => {
  if (db) {
    db.close();
    db = null;
    console.log('✅ Database connection closed');
  }
};