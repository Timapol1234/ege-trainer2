import Database from 'better-sqlite3';
import path from 'path';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import crypto from 'crypto';
import { DATABASE_PATH } from '../database/config';

const dbPath = DATABASE_PATH;
const dbDir = path.dirname(dbPath);

// Создаем папку если она не существует
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

console.log('🔧 AuthService: Using database:', dbPath);

// Глобальный экземпляр базы данных
let db: Database.Database | null = null;
let isInitialized = false;
// Конфигурация безопасности
const SECURITY_CONFIG = {
  bcryptRounds: 12,
  codeExpirationMinutes: 30,
  maxAttempts: 5,
  lockoutTime: 1 * 60 * 1000, // 1 минута блокировки для кодов
  codeLength: 6,
  minPasswordLength: 8,
  
  // ИЗМЕНИТЕ ЭТИ НАСТРОЙКИ:
  rateLimitWindow: 2 * 60 * 1000, // 2 минуты вместо 15
  maxRequestsPerWindow: 3 // 3 запроса вместо 10
};

// Безопасное удаление файлов WAL
const safeUnlink = (filePath: string) => {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log(`Removed: ${filePath}`);
    }
  } catch (error: any) {
    if (error.code === 'EBUSY') {
      console.log(`File busy, skipping: ${filePath}`);
    } else {
      console.error(`Error removing ${filePath}:`, error.message);
    }
  }
};

// Очистка WAL файлов при инициализации
const cleanupWalFiles = () => {
  const walPath = dbPath + '-wal';
  const shmPath = dbPath + '-shm';
  const journalPath = dbPath + '-journal';
  
  safeUnlink(walPath);
  safeUnlink(shmPath);
  safeUnlink(journalPath);
};

// Валидация email
export const validateEmail = (email: string): boolean => {
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  return emailRegex.test(email) && email.length <= 254;
};

// Валидация пароля
export const validatePassword = (password: string): { valid: boolean; errors: string[] } => {
  const errors: string[] = [];
  
  if (password.length < SECURITY_CONFIG.minPasswordLength) {
    errors.push(`Пароль должен быть не менее ${SECURITY_CONFIG.minPasswordLength} символов`);
  }
  if (!/(?=.*[a-z])/.test(password)) {
    errors.push('Пароль должен содержать хотя бы одну строчную букву');
  }
  if (!/(?=.*[A-Z])/.test(password)) {
    errors.push('Пароль должен содержать хотя бы одну заглавную букву');
  }
  if (!/(?=.*\d)/.test(password)) {
    errors.push('Пароль должен содержать хотя бы одну цифру');
  }
  
  return { valid: errors.length === 0, errors };
};

// Генерация безопасного случайного кода
export const generateSecureCode = (): string => {
  return crypto.randomInt(100000, 999999).toString();
};

// Хеширование с солью
const hashPassword = (password: string): string => {
  return bcrypt.hashSync(password, SECURITY_CONFIG.bcryptRounds);
};

const initializeDatabase = () => {
  if (db) {
    return db;
  }

  try {
    console.log('Initializing database connection...');
    
    // Очищаем WAL файлы перед созданием соединения
    cleanupWalFiles();
    
    db = new Database(dbPath);
    
    // Включаем WAL mode и настройки безопасности
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 30000');
    db.pragma('foreign_keys = ON');
    db.pragma('synchronous = NORMAL');
    
    console.log('Database connection established successfully');
    return db;
  } catch (error) {
    console.error('Error opening database:', error);
    
    // Пытаемся восстановить соединение
    if (db) {
      try {
        db.close();
      } catch (e) {
        console.error('Error closing damaged connection:', e);
      }
      db = null;
    }
    
    throw error;
  }
};

const getDB = () => {
  if (!db) {
    return initializeDatabase();
  }
  return db;
};

// Инициализация базы данных
export const initDB = async (): Promise<boolean> => {
  if (isInitialized) {
    return true;
  }

  try {
    const db = getDB();
    
    // Создаем ВСЕ таблицы в правильном порядке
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
    
    // ТАБЛИЦА ДЛЯ RATE LIMITS (ОБЯЗАТЕЛЬНО!)
    db.exec(`
      CREATE TABLE IF NOT EXISTS rate_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT UNIQUE NOT NULL,
        requests INTEGER DEFAULT 1,
        first_request DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_request DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    // Таблица для отслеживания попыток верификации кода
    db.exec(`
      CREATE TABLE IF NOT EXISTS verification_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        success BOOLEAN DEFAULT FALSE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    isInitialized = true;
    console.log('All database tables created successfully');
    return true;
  } catch (error) {
    console.error('Error creating tables:', error);
    isInitialized = false;
    
    // При ошибке закрываем соединение
    closeDatabase();
    throw error;
  }
};

// Rate limiting
// Rate limiting
export const checkRateLimit = async (key: string): Promise<{ 
  allowed: boolean; 
  remaining: number;
  retryAfter?: number; // Добавляем время ожидания в секундах
}> => {
  try {
    await initDB();
    const db = getDB();
    
    const now = new Date();
    const windowStart = new Date(now.getTime() - SECURITY_CONFIG.rateLimitWindow);
    
    // Удаляем старые записи
    const deleteStmt = db.prepare('DELETE FROM rate_limits WHERE first_request < ?');
    deleteStmt.run(windowStart.toISOString());
    
    // Получаем текущее количество запросов
    const getStmt = db.prepare('SELECT requests, first_request FROM rate_limits WHERE key = ?');
    const existing = getStmt.get(key) as { requests: number; first_request: string } | undefined;
    
    let requests: number;
    
    if (existing) {
      // Обновляем существующую запись
      const updateStmt = db.prepare('UPDATE rate_limits SET requests = requests + 1, last_request = ? WHERE key = ?');
      updateStmt.run(now.toISOString(), key);
      requests = existing.requests + 1;
    } else {
      // Создаем новую запись
      const insertStmt = db.prepare('INSERT INTO rate_limits (key, requests, first_request, last_request) VALUES (?, 1, ?, ?)');
      insertStmt.run(key, now.toISOString(), now.toISOString());
      requests = 1;
    }
    
    const remaining = Math.max(0, SECURITY_CONFIG.maxRequestsPerWindow - requests);
    const allowed = remaining > 0;
    
    // Если лимит превышен, вычисляем время ожидания
    let retryAfter: number | undefined;
    if (!allowed && existing) {
      const firstRequest = new Date(existing.first_request);
      const nextAvailable = new Date(firstRequest.getTime() + SECURITY_CONFIG.rateLimitWindow);
      retryAfter = Math.ceil((nextAvailable.getTime() - now.getTime()) / 1000);
    }
    
    return {
      allowed,
      remaining,
      retryAfter
    };
  } catch (error) {
    console.error('Rate limit check error:', error);
    // При ошибке разрешаем запрос
    return { 
      allowed: true, 
      remaining: SECURITY_CONFIG.maxRequestsPerWindow 
    };
  }
};

// Проверка существования пользователя
// Проверка существования пользователя с дополнительными проверками
// Проверка существования пользователя с дополнительными проверками
export const checkUserExists = async (email: string): Promise<{ 
  exists: boolean; 
  id?: number;
  isVerified?: boolean;
  hasPassword?: boolean;
}> => {
  try {
    await initDB();
    const db = getDB();
    const stmt = db.prepare('SELECT id, is_verified, password_hash FROM users WHERE email = ?');
    const row = stmt.get(email) as { id: number; is_verified: boolean; password_hash: string } | undefined;
    
    if (!row) {
      return { exists: false };
    }
    
    return {
      exists: true,
      id: row.id,
      isVerified: !!row.is_verified,
      hasPassword: !!row.password_hash
    };
  } catch (error) {
    console.error('Error checking user existence:', error);
    return { exists: false };
  }
};
export const checkVerifyCodeRateLimit = async (email: string): Promise<{ 
  allowed: boolean; 
  remaining: number;
  retryAfter?: number;
}> => {
  try {
    await initDB();
    const db = getDB();
    
    const now = new Date();
    const windowStart = new Date(now.getTime() - (2 * 60 * 1000)); // 2 минуты
    
    // Удаляем старые записи
    const deleteStmt = db.prepare('DELETE FROM rate_limits WHERE first_request < ?');
    deleteStmt.run(windowStart.toISOString());
    
    const key = `verify_code_${email}`;
    
    // Получаем текущее количество запросов
    const getStmt = db.prepare('SELECT requests, first_request FROM rate_limits WHERE key = ?');
    const existing = getStmt.get(key) as { requests: number; first_request: string } | undefined;
    
    let requests: number;
    
    if (existing) {
      // Обновляем существующую запись
      const updateStmt = db.prepare('UPDATE rate_limits SET requests = requests + 1, last_request = ? WHERE key = ?');
      updateStmt.run(now.toISOString(), key);
      requests = existing.requests + 1;
    } else {
      // Создаем новую запись
      const insertStmt = db.prepare('INSERT INTO rate_limits (key, requests, first_request, last_request) VALUES (?, 1, ?, ?)');
      insertStmt.run(key, now.toISOString(), now.toISOString());
      requests = 1;
    }
    
    const maxRequests = 3; // 3 попытки за 2 минуты
    const remaining = Math.max(0, maxRequests - requests);
    const allowed = remaining > 0;
    
    // Если лимит превышен, вычисляем время ожидания
    let retryAfter: number | undefined;
    if (!allowed && existing) {
      const firstRequest = new Date(existing.first_request);
      const nextAvailable = new Date(firstRequest.getTime() + (2 * 60 * 1000)); // +2 минуты
      retryAfter = Math.ceil((nextAvailable.getTime() - now.getTime()) / 1000);
    }
    
    return {
      allowed,
      remaining,
      retryAfter
    };
  } catch (error) {
    console.error('Verify code rate limit check error:', error);
    return { 
      allowed: true, 
      remaining: 3 
    };
  }
};
// Установка пароля для пользователя
export const setUserPassword = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
  try {
    await initDB();
    
    // Валидация пароля
    const validation = validatePassword(password);
    if (!validation.valid) {
      return { success: false, error: validation.errors.join(', ') };
    }
    
    const db = getDB();
    const passwordHash = hashPassword(password);
    
    const stmt = db.prepare('UPDATE users SET password_hash = ? WHERE email = ?');
    const result = stmt.run(passwordHash, email);
    
    return { success: result.changes > 0 };
  } catch (error) {
    console.error('Error setting password:', error);
    return { success: false, error: 'Internal server error' };
  }
};
export const checkVerificationCodeExists = async (email: string): Promise<boolean> => {
  try {
    await initDB();
    const db = getDB();
    
    // Удаляем просроченные коды
    db.prepare('DELETE FROM verification_codes WHERE expires_at < datetime("now")').run();
    
    const stmt = db.prepare(`
      SELECT id FROM verification_codes 
      WHERE email = ? AND used = FALSE AND expires_at > datetime("now")
    `);
    
    const row = stmt.get(email);
    return !!row;
  } catch (error) {
    console.error('Error checking verification code existence:', error);
    return false;
  }
};
// Комплексная проверка перед созданием пользователя
// Комплексная проверка перед созданием пользователя
export const canCreateUser = async (email: string): Promise<{
  canCreate: boolean;
  reason?: string;
  existingUser?: { id: number; isVerified: boolean; hasPassword: boolean };
}> => {
  try {
    const userCheck = await checkUserExists(email);
    
    if (userCheck.exists && userCheck.id) {
      return {
        canCreate: false,
        reason: userCheck.hasPassword 
          ? 'Аккаунт с таким email уже существует и имеет пароль' 
          : 'Аккаунт с таким email уже существует',
        existingUser: {
          id: userCheck.id,
          isVerified: userCheck.isVerified || false,
          hasPassword: userCheck.hasPassword || false
        }
      };
    }
    
    // Дополнительные проверки можно добавить здесь
    // Например, проверка на заблокированные email и т.д.
    
    return { canCreate: true };
  } catch (error) {
    console.error('Error in canCreateUser check:', error);
    return { 
      canCreate: false, 
      reason: 'Ошибка проверки возможности создания пользователя' 
    };
  }
};
// Создание нового пользователя с улучшенными проверками
export const createUser = async (email: string): Promise<{ 
  success: boolean; 
  userId?: number; 
  error?: string;
}> => {
  try {
    await initDB();
    
    if (!validateEmail(email)) {
      return { 
        success: false, 
        error: 'Неверный формат email адреса' 
      };
    }
    
    // Проверяем, можно ли создать пользователя
    const creationCheck = await canCreateUser(email);
    if (!creationCheck.canCreate) {
      return { 
        success: false, 
        error: creationCheck.reason || 'Невозможно создать пользователя' 
      };
    }
    
    const db = getDB();
    
    // Используем транзакцию для безопасности
    const result = db.transaction(() => {
      const stmt = db.prepare('INSERT INTO users (email, is_verified) VALUES (?, ?)');
      const insertResult = stmt.run(email, true); // Помечаем как верифицированного при создании через код
      
      return {
        success: true,
        userId: Number(insertResult.lastInsertRowid)
      };
    })();
    
    console.log(`✅ Пользователь создан: ${email}, ID: ${result.userId}`);
    return result;
    
  } catch (error: any) {
    console.error('❌ Ошибка создания пользователя:', error);
    
    // Обработка конкретных ошибок SQLite
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return { 
        success: false, 
        error: 'Пользователь с таким email уже существует' 
      };
    }
    
    return { 
      success: false, 
      error: 'Внутренняя ошибка при создании пользователя' 
    };
  }
};

// Получение ID пользователя по email
export const getUserIdByEmail = async (email: string): Promise<number | null> => {
  try {
    await initDB();
    const db = getDB();
    const stmt = db.prepare('SELECT id FROM users WHERE email = ?');
    const row = stmt.get(email) as { id: number } | undefined;
    
    return row ? row.id : null;
  } catch (error) {
    console.error('Error getting user ID:', error);
    return null;
  }
};

// Проверка пароля
export const verifyPassword = async (email: string, password: string): Promise<boolean> => {
  try {
    await initDB();
    const db = getDB();
    
    const stmt = db.prepare('SELECT password_hash FROM users WHERE email = ?');
    const row = stmt.get(email) as { password_hash: string } | undefined;
    
    if (!row || !row.password_hash) {
      return false;
    }
    
    return bcrypt.compareSync(password, row.password_hash);
  } catch (error) {
    console.error('Error verifying password:', error);
    return false;
  }
};

// Сохранение кода подтверждения
export const saveVerificationCode = async (email: string, code: string): Promise<boolean> => {
  try {
    await initDB();
    
    if (!validateEmail(email)) {
      throw new Error('Invalid email format');
    }
    
    const db = getDB();
    const expiresAt = new Date(Date.now() + SECURITY_CONFIG.codeExpirationMinutes * 60 * 1000);
    
    // Удаляем старые коды для этого email
    db.prepare('DELETE FROM verification_codes WHERE email = ? AND expires_at < datetime("now")').run(email);
    
    const stmt = db.prepare(`
      INSERT INTO verification_codes (email, code, expires_at) 
      VALUES (?, ?, ?)
    `);
    stmt.run(email, code, expiresAt.toISOString());
    
    console.log(`Verification code saved for: ${email}`);
    return true;
  } catch (error) {
    console.error('Error saving verification code:', error);
    return false;
  }
};

// Проверка кода подтверждения с учетом попыток
export const verifyCode = async (email: string, code: string): Promise<{ valid: boolean; remainingAttempts?: number }> => {
  try {
    await initDB();
    const db = getDB();
    
    // Удаляем просроченные коды
    db.prepare('DELETE FROM verification_codes WHERE expires_at < datetime("now")').run();
    
    // Проверяем количество попыток за последнюю минуту
    const attemptsStmt = db.prepare(`
      SELECT COUNT(*) as attempt_count FROM verification_attempts 
      WHERE email = ? AND created_at > datetime('now', '-1 minute')
    `);
    
    const attemptsResult = attemptsStmt.get(email) as { attempt_count: number } | undefined;
    const recentAttempts = attemptsResult?.attempt_count || 0;
    
    // Если превышено количество попыток
    if (recentAttempts >= SECURITY_CONFIG.maxAttempts) {
      return { valid: false, remainingAttempts: 0 };
    }
    
    const remainingAttempts = Math.max(0, SECURITY_CONFIG.maxAttempts - recentAttempts - 1);
    
    // Проверяем код
    const stmt = db.prepare(`
      SELECT id FROM verification_codes 
      WHERE email = ? AND code = ? AND used = FALSE AND expires_at > datetime("now")
    `);
    
    const row = stmt.get(email, code) as { id: number } | undefined;
    
    // Записываем попытку
    const attemptStmt = db.prepare('INSERT INTO verification_attempts (email, success) VALUES (?, ?)');
    attemptStmt.run(email, !!row);
    
    if (row) {
      // Помечаем код как использованный
      db.prepare('UPDATE verification_codes SET used = TRUE WHERE id = ?').run(row.id);
      return { valid: true, remainingAttempts };
    }
    
    return { valid: false, remainingAttempts };
  } catch (error) {
    console.error('Error verifying code:', error);
    return { valid: false, remainingAttempts: SECURITY_CONFIG.maxAttempts };
  }
};

// Получение количества оставшихся попыток
// Получение количества оставшихся попыток
export const getRemainingAttempts = async (email: string): Promise<{
  remaining: number;
  retryAfter?: number;
}> => {
  try {
    await initDB();
    const db = getDB();
    
    // Получаем количество попыток за последнюю минуту
    const stmt = db.prepare(`
      SELECT COUNT(*) as attempt_count, 
             MIN(created_at) as first_attempt 
      FROM verification_attempts 
      WHERE email = ? AND created_at > datetime('now', '-1 minute')
    `);
    
    const result = stmt.get(email) as { attempt_count: number; first_attempt: string } | undefined;
    const attempts = result?.attempt_count || 0;
    
    const remaining = Math.max(0, SECURITY_CONFIG.maxAttempts - attempts);
    
    // Если попытки исчерпаны, вычисляем время до сброса
    let retryAfter: number | undefined;
    if (remaining <= 0 && result?.first_attempt) {
      const firstAttempt = new Date(result.first_attempt);
      const resetTime = new Date(firstAttempt.getTime() + 60000); // +1 минута
      retryAfter = Math.ceil((resetTime.getTime() - Date.now()) / 1000);
    }
    
    return {
      remaining,
      retryAfter
    };
  } catch (error) {
    console.error('Error getting remaining attempts:', error);
    return {
      remaining: SECURITY_CONFIG.maxAttempts
    };
  }
};

// Функция для закрытия БД
export const closeDatabase = () => {
  if (db) {
    try {
      db.close();
      console.log('Database connection closed');
      
      // Даем время системе освободить файлы
      setTimeout(() => {
        cleanupWalFiles();
      }, 1000);
      
    } catch (error) {
      console.error('Error closing database:', error);
    }
    db = null;
    isInitialized = false;
  }
};