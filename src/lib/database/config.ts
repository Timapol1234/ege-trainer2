import path from 'path';
import fs from 'fs';

// Единый путь к базе данных
export const DATABASE_PATH = path.join(process.cwd(), 'lib', 'database', 'app.db');

// Создаем директорию если не существует
const dbDir = path.dirname(DATABASE_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

console.log('🔧 Database config: Using path:', DATABASE_PATH);